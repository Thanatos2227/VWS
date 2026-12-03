import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver } from '../../db/types';
import type { BusinessBrandingData, InvoiceLineItem, InvoiceRecord, PaymentMode, TankCleaningDetail } from '../../types/database';
import {
  buildInvoiceLineItemsFromTanks,
  buildStableInvoiceIdFromSiteId,
  validateInvoiceFinancials
} from '../../utils/invoiceMath';
import type { InvoiceRepository } from '../interfaces';
import { SqliteBrandingRepository } from './sqliteBrandingRepository';

interface InvoiceRow {
  invoice_id: string;
  invoice_number: string;
  site_id: string;
  customer_id: string | null;
  site_year: number;
  invoice_date: string;
  invoice_date_time_iso: string;
  customer_name: string;
  customer_location: string;
  customer_contact: string;
  payment_mode: PaymentMode;
  items_json: string;
  subtotal_paise: number;
  discount_paise: number;
  total_paise: number;
  paid_paise: number;
  due_paise: number;
  branding_snapshot_json: string;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

function mapInvoiceRow(row: InvoiceRow): InvoiceRecord {
  return {
    invoiceId: row.invoice_id,
    invoiceNumber: row.invoice_number,
    customerId: row.customer_id ?? undefined,
    stableSiteId: row.site_id,
    siteId: row.site_id,
    siteYear: row.site_year,
    invoiceDate: row.invoice_date,
    invoiceDateTimeIso: row.invoice_date_time_iso,
    customerName: row.customer_name,
    customerLocation: row.customer_location,
    customerContact: row.customer_contact,
    paymentMode: row.payment_mode,
    items: JSON.parse(row.items_json) as InvoiceLineItem[],
    subtotalPaise: row.subtotal_paise,
    discountPaise: row.discount_paise,
    totalPaise: row.total_paise,
    paidPaise: row.paid_paise,
    duePaise: row.due_paise,
    brandingSnapshot: JSON.parse(row.branding_snapshot_json) as BusinessBrandingData,
    isDeleted: row.is_deleted === 1,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    createdBy: 'local_owner'
  };
}

export class SqliteInvoiceRepository implements InvoiceRepository {
  private readonly getDriverFn: () => SqliteDriver;
  private readonly brandingRepo: SqliteBrandingRepository;

  constructor(driverOverride?: SqliteDriver) {
    this.getDriverFn = driverOverride ? () => driverOverride : getActiveSqliteDriver;
    this.brandingRepo = new SqliteBrandingRepository(driverOverride);
  }

  async createInvoiceForSite(siteId: string): Promise<InvoiceRecord> {
    const driver = this.getDriverFn();
    const branding = await this.brandingRepo.getBranding();
    const nowIso = new Date().toISOString();

    return driver.transaction(async (tx) => {
      const siteRows = await tx.query<{
        site_id: string;
        customer_id: string | null;
        latest_version_id: string;
        is_deleted: number;
        calendar_year: number;
        work_date: string;
        customer_name: string;
        location: string;
        contact_number: string;
        bill_number: string;
        payment_mode: PaymentMode;
        tanks_json: string;
        bill_value_paise: number;
        discount_paise: number;
        final_value_paise: number;
        status: string;
        is_latest_valid_version: number;
      }>(
        `SELECT s.site_id, s.customer_id, s.latest_version_id, s.is_deleted,
                v.calendar_year, v.work_date, v.customer_name, v.location, v.contact_number,
                v.bill_number, v.payment_mode, v.tanks_json, v.bill_value_paise, v.discount_paise,
                v.final_value_paise, v.status, v.is_latest_valid_version
         FROM sites s
         INNER JOIN site_versions v ON v.version_id = s.latest_version_id
         WHERE s.site_id = ?;`,
        [siteId]
      );

      if (siteRows.length === 0) {
        throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Site "${siteId}" does not exist.`);
      }
      const site = siteRows[0];
      if (site.is_deleted === 1 || site.is_latest_valid_version !== 1 || site.status !== 'ACTIVE') {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          'Invoices can only be generated for active, non-deleted site records.'
        );
      }

      let tanks: TankCleaningDetail[] = [];
      try {
        const parsed = JSON.parse(site.tanks_json);
        tanks = Array.isArray(parsed) ? (parsed as TankCleaningDetail[]) : [];
      } catch {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          'Site tank details are malformed and cannot be billed.'
        );
      }

      let validated;
      try {
        validated = validateInvoiceFinancials({
          billNumber: site.bill_number,
          subtotalPaise: Number(site.bill_value_paise),
          discountPaise: Number(site.discount_paise),
          totalPaise: Number(site.final_value_paise),
          tanksCount: tanks.length
        });
      } catch (validationErr: unknown) {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          validationErr instanceof Error ? validationErr.message : 'Invalid invoice financial values.'
        );
      }

      const {
        billNumber: invoiceNumber,
        normalizedBillNumber: normalizedNumber,
        subtotalPaise,
        discountPaise,
        totalPaise
      } = validated;
      const invoiceId = buildStableInvoiceIdFromSiteId(site.site_id);

      const existingSiteInv = await tx.query<{ invoice_id: string; invoice_number: string }>(
        'SELECT invoice_id, invoice_number FROM invoices WHERE site_id = ?;',
        [site.site_id]
      );
      if (existingSiteInv.length > 0) {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          `Duplicate invoice prevented: site already has generated invoice #${existingSiteInv[0].invoice_number}.`
        );
      }

      const existingLock = await tx.query<{ invoice_number: string; site_id: string }>(
        'SELECT invoice_number, site_id FROM invoice_number_locks WHERE invoice_number_normalized = ?;',
        [normalizedNumber]
      );
      if (existingLock.length > 0) {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          `Duplicate invoice number prevented: bill number #${invoiceNumber} is already used by another invoice.`
        );
      }

      const items: InvoiceLineItem[] = buildInvoiceLineItemsFromTanks(tanks, subtotalPaise);

      const brandingSnapshot: BusinessBrandingData = {
        businessName: branding.businessName,
        brandTagline: branding.brandTagline,
        franchiseLabel: branding.franchiseLabel,
        serviceAreas: branding.serviceAreas,
        phoneNumber: branding.phoneNumber,
        servicesList: [...branding.servicesList],
        thankYouMessage: branding.thankYouMessage,
        authorizedSignatoryLabel: branding.authorizedSignatoryLabel,
        logoDataUrl: branding.logoDataUrl,
        signatureDataUrl: branding.signatureDataUrl
      };

      await tx.run(
        `INSERT INTO invoices (
          invoice_id, invoice_number, site_id, site_version_id, customer_id,
          site_year, invoice_date, invoice_date_time_iso, customer_name, customer_location,
          customer_contact, payment_mode, items_json, subtotal_paise, discount_paise,
          total_paise, paid_paise, due_paise, branding_snapshot_json, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?);`,
        [
          invoiceId,
          invoiceNumber,
          site.site_id,
          site.latest_version_id,
          site.customer_id,
          site.calendar_year,
          site.work_date,
          nowIso,
          site.customer_name,
          site.location,
          site.contact_number,
          site.payment_mode,
          JSON.stringify(items),
          subtotalPaise,
          discountPaise,
          totalPaise,
          totalPaise,
          JSON.stringify(brandingSnapshot),
          nowIso,
          nowIso
        ]
      );

      await tx.run(
        `INSERT INTO invoice_number_locks (
          lock_id, invoice_number_normalized, invoice_number, invoice_id, site_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?);`,
        [`lock_${site.site_id}`, normalizedNumber, invoiceNumber, invoiceId, site.site_id, nowIso]
      );

      const rows = await tx.query<InvoiceRow>('SELECT * FROM invoices WHERE invoice_id = ?;', [invoiceId]);
      return mapInvoiceRow(rows[0]);
    });
  }

  async getInvoiceBySiteId(siteId: string): Promise<InvoiceRecord | null> {
    const driver = this.getDriverFn();
    const rows = await driver.query<InvoiceRow>(
      'SELECT * FROM invoices WHERE site_id = ? AND is_deleted = 0;',
      [siteId]
    );
    return rows.length > 0 ? mapInvoiceRow(rows[0]) : null;
  }

  async listInvoices(): Promise<InvoiceRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<InvoiceRow>(
      'SELECT * FROM invoices WHERE is_deleted = 0 ORDER BY invoice_date DESC, created_at DESC;'
    );
    return rows.map(mapInvoiceRow);
  }
}
