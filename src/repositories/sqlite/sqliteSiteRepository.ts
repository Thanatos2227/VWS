import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver, type SqliteTransactionContext } from '../../db/types';
import { calculateTankCapacityLitres } from '../../utils/tank';
import { addDaysIsoTimestamp } from '../../utils/kolkataDate';
import type { PaymentMode, RecordStatus, SiteRecord, TankCleaningDetail } from '../../types/database';
import type { CreateSiteCorrectionInput, CreateSiteInput, SiteRepository } from '../interfaces';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SAFE_PAISE = 10_000_000_000;

interface SiteJoinRow {
  site_id: string;
  sequence_number: number;
  customer_id: string | null;
  original_service_date: string;
  latest_version_id: string | null;
  is_deleted: number;
  deleted_at: string | null;
  expires_for_purge_at: string | null;
  version_id: string;
  version: number;
  previous_version_id: string | null;
  work_date: string;
  calendar_year: number;
  customer_name: string;
  location: string;
  contact_number: string;
  google_location: string | null;
  bill_number: string;
  payment_mode: PaymentMode;
  total_tanks: number;
  tanks_json: string;
  bill_value_paise: number;
  discount_paise: number;
  final_value_paise: number;
  status: RecordStatus;
  is_latest_valid_version: number;
  correction_reason: string | null;
  created_at: string;
  updated_at: string;
}

function createId(prefix: string): string {
  const rand =
    typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function formatOfflineCustomerId(seq: number): string {
  return `VWS-CUS-${String(Math.max(1, Math.floor(seq))).padStart(6, '0')}`;
}

function mapJoinRowToSiteRecord(row: SiteJoinRow): SiteRecord {
  const tanks = JSON.parse(row.tanks_json) as TankCleaningDetail[];
  return {
    id: row.site_id,
    sequenceNumber: row.sequence_number,
    siteNumber: row.sequence_number,
    year: row.calendar_year,
    calendarYear: row.calendar_year,
    customerId: row.customer_id ?? undefined,
    workDate: row.work_date,
    originalServiceDate: row.original_service_date,
    customerName: row.customer_name,
    location: row.location,
    contactNumber: row.contact_number,
    googleLocation: row.google_location,
    billNumber: row.bill_number,
    paymentMode: row.payment_mode,
    totalTanks: row.total_tanks,
    tanks,
    billValuePaise: row.bill_value_paise,
    discountPaise: row.discount_paise,
    finalValuePaise: row.final_value_paise,
    version: row.version,
    originalRecordId: row.site_id,
    previousRecordId: row.previous_version_id,
    status: row.status,
    isLatestValidVersion: row.is_latest_valid_version === 1,
    correctedAt: row.version > 1 ? new Date(row.created_at) : null,
    correctionReason: row.correction_reason,
    isDeleted: row.is_deleted === 1,
    deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
    deletedBy: row.is_deleted === 1 ? 'local_owner' : null,
    expiresForPurgeAt: row.expires_for_purge_at ? new Date(row.expires_for_purge_at) : null,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    createdBy: 'local_owner'
  };
}

function validateSiteInput(input: CreateSiteInput): {
  workDate: string;
  calendarYear: number;
  customerName: string;
  location: string;
  contactNumber: string;
  googleLocation: string | null;
  billNumber: string;
  paymentMode: PaymentMode;
  billValuePaise: number;
  discountPaise: number;
  finalValuePaise: number;
  tanks: TankCleaningDetail[];
} {
  const workDate = String(input.workDate || '').trim();
  if (!ISO_DATE_REGEX.test(workDate)) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Valid workDate (YYYY-MM-DD) is required.');
  }
  const calendarYear = parseInt(workDate.slice(0, 4), 10);
  if (!Number.isFinite(calendarYear) || calendarYear < 2000 || calendarYear > 2100) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'workDate calendar year must be between 2000 and 2100.');
  }

  const customerName = String(input.customerName || '').trim();
  const location = String(input.location || '').trim();
  const contactNumber = String(input.contactNumber || '').trim();
  const billNumber = String(input.billNumber || '').trim();
  if (customerName.length < 2 || location.length < 2 || !contactNumber || !billNumber) {
    throw new SqliteDatabaseError(
      'SQLITE_VALIDATION_FAILED',
      'Customer name (>= 2 chars), location (>= 2 chars), contact number, and physical bill number are required.'
    );
  }
  if (input.paymentMode !== 'Cash' && input.paymentMode !== 'Online') {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Payment mode must be Cash or Online.');
  }

  const billValuePaise = Number(input.billValuePaise);
  const discountPaise = Number(input.discountPaise || 0);
  if (
    !Number.isSafeInteger(billValuePaise) ||
    !Number.isSafeInteger(discountPaise) ||
    billValuePaise <= 0 ||
    billValuePaise > MAX_SAFE_PAISE ||
    discountPaise < 0 ||
    discountPaise > billValuePaise
  ) {
    throw new SqliteDatabaseError(
      'SQLITE_VALIDATION_FAILED',
      'Invalid integer paise bill/discount values (billValuePaise > 0 and 0 <= discountPaise <= billValuePaise).'
    );
  }
  const finalValuePaise = billValuePaise - discountPaise;

  if (!Array.isArray(input.tanks) || input.tanks.length === 0 || input.tanks.length > 50) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'At least 1 tank (up to 50) is required.');
  }

  const tanks: TankCleaningDetail[] = input.tanks.map((t, idx) => {
    const length = Number(t?.length);
    const breadth = Number(t?.breadth);
    const height = Number(t?.height);
    if (
      (t?.tankType !== 'OHT' && t?.tankType !== 'UG') ||
      !Number.isFinite(length) ||
      length <= 0 ||
      !Number.isFinite(breadth) ||
      breadth <= 0 ||
      !Number.isFinite(height) ||
      height <= 0
    ) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Tank #${idx + 1} must use OHT or UG type and positive dimensions in feet.`
      );
    }
    return {
      tankIndex: idx + 1,
      tankType: t.tankType,
      length,
      breadth,
      height,
      capacityLitres: calculateTankCapacityLitres({ length, breadth, height })
    };
  });

  return {
    workDate,
    calendarYear,
    customerName,
    location,
    contactNumber,
    googleLocation: input.googleLocation?.trim() || null,
    billNumber,
    paymentMode: input.paymentMode,
    billValuePaise,
    discountPaise,
    finalValuePaise,
    tanks
  };
}

async function allocateCounterNext(tx: SqliteTransactionContext, counterName: string, nowIso: string): Promise<number> {
  const rows = await tx.query<{ current_value: number }>(
    'SELECT current_value FROM app_counters WHERE counter_name = ?;',
    [counterName]
  );
  if (rows.length === 0) {
    await tx.run(
      'INSERT INTO app_counters (counter_name, current_value, updated_at) VALUES (?, ?, ?);',
      [counterName, 1, nowIso]
    );
    return 1;
  }
  const nextVal = Number(rows[0].current_value) + 1;
  await tx.run('UPDATE app_counters SET current_value = ?, updated_at = ? WHERE counter_name = ?;', [
    nextVal,
    nowIso,
    counterName
  ]);
  return nextVal;
}

const SITE_SELECT_JOIN = `
  SELECT
    s.site_id,
    s.sequence_number,
    s.customer_id,
    s.original_service_date,
    s.latest_version_id,
    s.is_deleted,
    s.deleted_at,
    s.expires_for_purge_at,
    v.version_id,
    v.version,
    v.previous_version_id,
    v.work_date,
    v.calendar_year,
    v.customer_name,
    v.location,
    v.contact_number,
    v.google_location,
    v.bill_number,
    v.payment_mode,
    v.total_tanks,
    v.tanks_json,
    v.bill_value_paise,
    v.discount_paise,
    v.final_value_paise,
    v.status,
    v.is_latest_valid_version,
    v.correction_reason,
    v.created_at,
    v.updated_at
  FROM sites s
  INNER JOIN site_versions v ON v.version_id = s.latest_version_id
`;

export class SqliteSiteRepository implements SiteRepository {
  private readonly getDriverFn: () => SqliteDriver;

  constructor(driverOverride?: SqliteDriver) {
    this.getDriverFn = driverOverride ? () => driverOverride : getActiveSqliteDriver;
  }

  async createSite(input: CreateSiteInput): Promise<SiteRecord> {
    const driver = this.getDriverFn();
    const validated = validateSiteInput(input);
    const nowIso = new Date().toISOString();
    const siteId = createId('site');
    const versionId = createId('sver');

    return driver.transaction(async (tx) => {
      const siteSeq = await allocateCounterNext(tx, 'sites_seq', nowIso);

      let resolvedCustomerId = input.customerId?.trim() || '';
      if (resolvedCustomerId) {
        const existingCust = await tx.query<{ customer_id: string }>(
          'SELECT customer_id FROM customers WHERE customer_id = ? AND is_deleted = 0;',
          [resolvedCustomerId]
        );
        if (existingCust.length === 0) {
          throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Customer "${resolvedCustomerId}" does not exist.`);
        }
      } else {
        const custSeq = await allocateCounterNext(tx, 'customers_seq', nowIso);
        resolvedCustomerId = formatOfflineCustomerId(custSeq);
        const normalizedPhone = validated.contactNumber.replace(/\D+/g, '');
        const normalizedName = validated.customerName.trim().toLowerCase().replace(/\s+/g, ' ');
        await tx.run(
          `INSERT INTO customers (
            customer_id, sequence_number, customer_name, primary_location, contact_number,
            normalized_phone, normalized_name, is_deleted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
          [
            resolvedCustomerId,
            custSeq,
            validated.customerName,
            validated.location,
            validated.contactNumber,
            normalizedPhone,
            normalizedName,
            nowIso,
            nowIso
          ]
        );
      }

      await tx.run(
        `INSERT INTO sites (
          site_id, sequence_number, customer_id, original_service_date,
          latest_version_id, latest_version_number, is_deleted, deleted_at, expires_for_purge_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, 0, NULL, NULL, ?, ?);`,
        [siteId, siteSeq, resolvedCustomerId, validated.workDate, versionId, nowIso, nowIso]
      );

      await tx.run(
        `INSERT INTO site_versions (
          version_id, site_id, version, previous_version_id, work_date, calendar_year,
          customer_name, location, contact_number, google_location, bill_number, payment_mode,
          total_tanks, tanks_json, bill_value_paise, discount_paise, final_value_paise,
          status, is_latest_valid_version, correction_reason, created_at, updated_at
        ) VALUES (?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, NULL, ?, ?);`,
        [
          versionId,
          siteId,
          validated.workDate,
          validated.calendarYear,
          validated.customerName,
          validated.location,
          validated.contactNumber,
          validated.googleLocation,
          validated.billNumber,
          validated.paymentMode,
          validated.tanks.length,
          JSON.stringify(validated.tanks),
          validated.billValuePaise,
          validated.discountPaise,
          validated.finalValuePaise,
          nowIso,
          nowIso
        ]
      );

      const rows = await tx.query<SiteJoinRow>(`${SITE_SELECT_JOIN} WHERE s.site_id = ?;`, [siteId]);
      return mapJoinRowToSiteRecord(rows[0]);
    });
  }

  async createSiteCorrection(input: CreateSiteCorrectionInput): Promise<SiteRecord> {
    const driver = this.getDriverFn();
    const validated = validateSiteInput(input);
    const nowIso = new Date().toISOString();
    const nextVersionId = createId('sver');

    return driver.transaction(async (tx) => {
      const prevRows = await tx.query<{
        version_id: string;
        site_id: string;
        version: number;
        status: RecordStatus;
        is_latest_valid_version: number;
        is_deleted: number;
      }>(
        `SELECT v.version_id, v.site_id, v.version, v.status, v.is_latest_valid_version, s.is_deleted
         FROM site_versions v
         INNER JOIN sites s ON s.site_id = v.site_id
         WHERE v.version_id = ? OR (v.site_id = ? AND v.version = ?);`,
        [input.previousVersionId, input.previousVersionId, input.expectedPreviousVersion]
      );

      if (prevRows.length === 0) {
        throw new SqliteDatabaseError('SQLITE_NOT_FOUND', 'Predecessor site version not found.');
      }
      const prev = prevRows[0];
      if (prev.version !== input.expectedPreviousVersion || prev.is_latest_valid_version !== 1 || prev.status !== 'ACTIVE') {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          `Stale or superseded version: expected v${input.expectedPreviousVersion}, found v${prev.version} (${prev.status}).`
        );
      }
      if (prev.is_deleted === 1) {
        throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Cannot correct a soft-deleted site in Recycle Bin.');
      }

      const nextVersion = prev.version + 1;

      await tx.run(
        `UPDATE site_versions
         SET status = 'SUPERSEDED', is_latest_valid_version = 0, updated_at = ?
         WHERE version_id = ?;`,
        [nowIso, prev.version_id]
      );

      await tx.run(
        `INSERT INTO site_versions (
          version_id, site_id, version, previous_version_id, work_date, calendar_year,
          customer_name, location, contact_number, google_location, bill_number, payment_mode,
          total_tanks, tanks_json, bill_value_paise, discount_paise, final_value_paise,
          status, is_latest_valid_version, correction_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, ?, ?, ?);`,
        [
          nextVersionId,
          prev.site_id,
          nextVersion,
          prev.version_id,
          validated.workDate,
          validated.calendarYear,
          validated.customerName,
          validated.location,
          validated.contactNumber,
          validated.googleLocation,
          validated.billNumber,
          validated.paymentMode,
          validated.tanks.length,
          JSON.stringify(validated.tanks),
          validated.billValuePaise,
          validated.discountPaise,
          validated.finalValuePaise,
          input.correctionReason?.trim() || null,
          nowIso,
          nowIso
        ]
      );

      await tx.run(
        `UPDATE sites
         SET latest_version_id = ?, latest_version_number = ?, updated_at = ?
         WHERE site_id = ?;`,
        [nextVersionId, nextVersion, nowIso, prev.site_id]
      );

      const rows = await tx.query<SiteJoinRow>(`${SITE_SELECT_JOIN} WHERE s.site_id = ?;`, [prev.site_id]);
      return mapJoinRowToSiteRecord(rows[0]);
    });
  }

  async softDeleteSite(siteId: string): Promise<void> {
    const driver = this.getDriverFn();
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresIso = addDaysIsoTimestamp(now, 30);

    await driver.transaction(async (tx) => {
      const rows = await tx.query<SiteJoinRow>(`${SITE_SELECT_JOIN} WHERE s.site_id = ?;`, [siteId]);
      if (rows.length === 0) {
        throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Site "${siteId}" does not exist.`);
      }
      if (rows[0].is_deleted === 1) {
        throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Site is already in Recycle Bin.');
      }

      await tx.run(
        `UPDATE sites SET is_deleted = 1, deleted_at = ?, expires_for_purge_at = ?, updated_at = ? WHERE site_id = ?;`,
        [nowIso, expiresIso, nowIso, siteId]
      );

      await tx.run(
        `INSERT INTO deleted_records (
          delete_id, entity_type, entity_id, deleted_at, expires_for_purge_at, snapshot_json
        ) VALUES (?, 'SITE', ?, ?, ?, ?);`,
        [createId('del'), siteId, nowIso, expiresIso, JSON.stringify(rows[0])]
      );
    });
  }

  async restoreSite(siteId: string): Promise<void> {
    const driver = this.getDriverFn();
    const nowIso = new Date().toISOString();

    await driver.transaction(async (tx) => {
      const rows = await tx.query<{ is_deleted: number; expires_for_purge_at: string | null }>(
        'SELECT is_deleted, expires_for_purge_at FROM sites WHERE site_id = ?;',
        [siteId]
      );
      if (rows.length === 0) {
        throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Site "${siteId}" does not exist.`);
      }
      if (rows[0].is_deleted !== 1) {
        throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Site is not in Recycle Bin.');
      }
      if (rows[0].expires_for_purge_at && Date.parse(rows[0].expires_for_purge_at) <= Date.now()) {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          'Cannot restore site record past the 30-day Recycle Bin retention window.'
        );
      }

      await tx.run(
        'UPDATE sites SET is_deleted = 0, deleted_at = NULL, expires_for_purge_at = NULL, updated_at = ? WHERE site_id = ?;',
        [nowIso, siteId]
      );
      await tx.run(
        `UPDATE deleted_records SET restored_at = ? WHERE entity_type = 'SITE' AND entity_id = ? AND restored_at IS NULL;`,
        [nowIso, siteId]
      );
    });
  }

  async listActiveSitesByYear(calendarYear: number): Promise<SiteRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<SiteJoinRow>(
      `${SITE_SELECT_JOIN}
       WHERE s.is_deleted = 0 AND v.is_latest_valid_version = 1 AND v.calendar_year = ?
       ORDER BY v.work_date DESC, s.sequence_number DESC;`,
      [calendarYear]
    );
    return rows.map(mapJoinRowToSiteRecord);
  }

  async listAllActiveSites(): Promise<SiteRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<SiteJoinRow>(
      `${SITE_SELECT_JOIN}
       WHERE s.is_deleted = 0 AND v.is_latest_valid_version = 1
       ORDER BY v.work_date DESC, s.sequence_number DESC;`
    );
    return rows.map(mapJoinRowToSiteRecord);
  }

  async listRecycleBinSites(): Promise<SiteRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<SiteJoinRow>(
      `${SITE_SELECT_JOIN}
       WHERE s.is_deleted = 1 AND v.is_latest_valid_version = 1
       ORDER BY s.deleted_at DESC;`
    );
    return rows.map(mapJoinRowToSiteRecord);
  }

  async getSiteVersionHistory(siteId: string): Promise<SiteRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<SiteJoinRow>(
      `SELECT
         s.site_id, s.sequence_number, s.customer_id, s.original_service_date, s.latest_version_id,
         s.is_deleted, s.deleted_at, s.expires_for_purge_at,
         v.version_id, v.version, v.previous_version_id, v.work_date, v.calendar_year,
         v.customer_name, v.location, v.contact_number, v.google_location, v.bill_number, v.payment_mode,
         v.total_tanks, v.tanks_json, v.bill_value_paise, v.discount_paise, v.final_value_paise,
         v.status, v.is_latest_valid_version, v.correction_reason, v.created_at, v.updated_at
       FROM sites s
       INNER JOIN site_versions v ON v.site_id = s.site_id
       WHERE s.site_id = ?
       ORDER BY v.version ASC;`,
      [siteId]
    );
    return rows.map(mapJoinRowToSiteRecord);
  }
}
