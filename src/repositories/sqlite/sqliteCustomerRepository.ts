import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver, type SqliteTransactionContext } from '../../db/types';
import type { CustomerPrefix, CustomerRecord } from '../../types/database';
import {
  formatCustomerDisplayName,
  normalizeCustomerPrefix,
  stripLeadingCustomerPrefix
} from '../../utils/customerPrefix';
import type { CustomerRepository } from '../interfaces';
import { formatOfflineCustomerId } from './sqliteSiteRepository';

interface CustomerRow {
  customer_id: string;
  sequence_number: number;
  customer_prefix?: string | null;
  customer_name: string;
  primary_location: string;
  contact_number: string;
  normalized_phone: string;
  normalized_name: string;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

function mapCustomerRow(row: CustomerRow): CustomerRecord {
  return {
    customerId: row.customer_id,
    sequenceNumber: row.sequence_number,
    customerPrefix: normalizeCustomerPrefix(row.customer_prefix),
    customerName: row.customer_name,
    primaryLocation: row.primary_location,
    contactNumber: row.contact_number,
    normalizedPhone: row.normalized_phone,
    normalizedName: row.normalized_name,
    isDeleted: row.is_deleted === 1,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    createdBy: 'local_owner'
  };
}

function validateCustomerInput(input: {
  customerPrefix?: CustomerPrefix;
  customerName: string;
  primaryLocation: string;
  contactNumber: string;
}): {
  customerPrefix: CustomerPrefix;
  customerName: string;
  primaryLocation: string;
  contactNumber: string;
  normalizedPhone: string;
  normalizedName: string;
} {
  const customerPrefix = normalizeCustomerPrefix(input.customerPrefix);
  const rawName = String(input.customerName || '').trim();
  const customerName = customerPrefix ? stripLeadingCustomerPrefix(rawName, customerPrefix) : rawName;
  const primaryLocation = String(input.primaryLocation || '').trim();
  const contactNumber = String(input.contactNumber || '').trim();
  const normalizedPhone = contactNumber.replace(/\D+/g, '');
  const normalizedName = customerName.toLowerCase().replace(/\s+/g, ' ');

  if (customerName.length < 2) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Customer name must be at least 2 characters.');
  }
  if (primaryLocation.length < 2) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Primary location must be at least 2 characters.');
  }
  if (normalizedPhone.length < 6) {
    throw new SqliteDatabaseError(
      'SQLITE_VALIDATION_FAILED',
      'Contact number must contain at least 6 numeric digits.'
    );
  }

  return { customerPrefix, customerName, primaryLocation, contactNumber, normalizedPhone, normalizedName };
}

async function assertNoDuplicateCustomer(
  tx: SqliteTransactionContext,
  normalizedPhone: string,
  normalizedName: string,
  excludeCustomerId?: string
): Promise<void> {
  const existingRows = await tx.query<CustomerRow>(
    'SELECT * FROM customers WHERE is_deleted = 0;'
  );
  const tail10 = normalizedPhone.length >= 10 ? normalizedPhone.slice(-10) : normalizedPhone;

  for (const row of existingRows) {
    if (excludeCustomerId && row.customer_id === excludeCustomerId) continue;
    const rowTail10 = row.normalized_phone.length >= 10 ? row.normalized_phone.slice(-10) : row.normalized_phone;
    const phoneConflict =
      normalizedPhone.length >= 7 &&
      row.normalized_phone.length >= 7 &&
      (row.normalized_phone === normalizedPhone || tail10 === rowTail10);
    const exactBothConflict =
      row.normalized_name === normalizedName && row.normalized_phone === normalizedPhone;

    if (phoneConflict || exactBothConflict) {
      throw new SqliteDatabaseError(
        'SQLITE_CONSTRAINT',
        `Duplicate customer prevented: "${row.customer_name}" (${row.customer_id}) already uses phone ${row.contact_number}.`
      );
    }
  }
}

export class SqliteCustomerRepository implements CustomerRepository {
  private readonly getDriverFn: () => SqliteDriver;

  constructor(driverOverride?: SqliteDriver) {
    this.getDriverFn = driverOverride ? () => driverOverride : getActiveSqliteDriver;
  }

  async createCustomer(input: {
    customerPrefix?: CustomerPrefix;
    customerName: string;
    primaryLocation: string;
    contactNumber: string;
  }): Promise<CustomerRecord> {
    const driver = this.getDriverFn();
    const clean = validateCustomerInput(input);
    const nowIso = new Date().toISOString();

    return driver.transaction(async (tx) => {
      await assertNoDuplicateCustomer(tx, clean.normalizedPhone, clean.normalizedName);

      const counterRows = await tx.query<{ current_value: number }>(
        `SELECT current_value FROM app_counters WHERE counter_name = 'customers_seq';`
      );
      const nextSeq = counterRows.length > 0 ? Number(counterRows[0].current_value) + 1 : 1;
      if (counterRows.length === 0) {
        await tx.run(
          `INSERT INTO app_counters (counter_name, current_value, updated_at) VALUES ('customers_seq', ?, ?);`,
          [nextSeq, nowIso]
        );
      } else {
        await tx.run(
          `UPDATE app_counters SET current_value = ?, updated_at = ? WHERE counter_name = 'customers_seq';`,
          [nextSeq, nowIso]
        );
      }

      const customerId = formatOfflineCustomerId(nextSeq);
      await tx.run(
        `INSERT INTO customers (
          customer_id, sequence_number, customer_prefix, customer_name, primary_location, contact_number,
          normalized_phone, normalized_name, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
        [
          customerId,
          nextSeq,
          clean.customerPrefix,
          clean.customerName,
          clean.primaryLocation,
          clean.contactNumber,
          clean.normalizedPhone,
          clean.normalizedName,
          nowIso,
          nowIso
        ]
      );

      const rows = await tx.query<CustomerRow>('SELECT * FROM customers WHERE customer_id = ?;', [customerId]);
      return mapCustomerRow(rows[0]);
    });
  }

  async updateCustomer(input: {
    customerId: string;
    customerPrefix?: CustomerPrefix;
    customerName: string;
    primaryLocation: string;
    contactNumber: string;
  }): Promise<CustomerRecord> {
    const driver = this.getDriverFn();
    const customerId = String(input.customerId || '').trim();
    if (!customerId) {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'customerId is required.');
    }
    const clean = validateCustomerInput(input);
    const nowIso = new Date().toISOString();

    return driver.transaction(async (tx) => {
      const existing = await tx.query<CustomerRow>(
        'SELECT * FROM customers WHERE customer_id = ? AND is_deleted = 0;',
        [customerId]
      );
      if (existing.length === 0) {
        throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Customer "${customerId}" does not exist.`);
      }

      await assertNoDuplicateCustomer(tx, clean.normalizedPhone, clean.normalizedName, customerId);

      await tx.run(
        `UPDATE customers SET
          customer_prefix = ?, customer_name = ?, primary_location = ?, contact_number = ?,
          normalized_phone = ?, normalized_name = ?, updated_at = ?
         WHERE customer_id = ?;`,
        [
          clean.customerPrefix,
          clean.customerName,
          clean.primaryLocation,
          clean.contactNumber,
          clean.normalizedPhone,
          clean.normalizedName,
          nowIso,
          customerId
        ]
      );

      const rows = await tx.query<CustomerRow>('SELECT * FROM customers WHERE customer_id = ?;', [customerId]);
      return mapCustomerRow(rows[0]);
    });
  }

  async getCustomerById(customerId: string): Promise<CustomerRecord | null> {
    const driver = this.getDriverFn();
    const rows = await driver.query<CustomerRow>(
      'SELECT * FROM customers WHERE customer_id = ? AND is_deleted = 0;',
      [customerId]
    );
    return rows.length > 0 ? mapCustomerRow(rows[0]) : null;
  }

  async listCustomers(): Promise<CustomerRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<CustomerRow>(
      'SELECT * FROM customers WHERE is_deleted = 0 ORDER BY sequence_number DESC;'
    );
    return rows.map(mapCustomerRow);
  }

  async searchCustomers(searchText: string): Promise<CustomerRecord[]> {
    const q = searchText.trim().toLowerCase();
    const all = await this.listCustomers();
    if (!q) return all;
    return all.filter(
      (c) =>
        c.customerId.toLowerCase().includes(q) ||
        formatCustomerDisplayName(c.customerName, c.customerPrefix).toLowerCase().includes(q) ||
        c.customerName.toLowerCase().includes(q) ||
        c.primaryLocation.toLowerCase().includes(q) ||
        c.contactNumber.toLowerCase().includes(q)
    );
  }
}
