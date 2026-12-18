import { isValidCollectionPaymentMode, isValidPaymentMode } from '../../constants/app';
import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver, type SqliteTransactionContext } from '../../db/types';
import { calculateTankCapacityLitres } from '../../utils/tank';
import { addDaysIsoTimestamp } from '../../utils/kolkataDate';
import type {
  CustomerPrefix,
  ExtraChargeSpec,
  NextDueCycleType,
  PaymentMode,
  RecordStatus,
  SiteRecord,
  TankCleaningDetail,
  TankMeasurementMode
} from '../../types/database';
import { normalizeCustomerPrefix, stripLeadingCustomerPrefix } from '../../utils/customerPrefix';
import {
  buildInvoiceLineItemsFromTanks,
  calculateSiteBillingTotals,
  computeTankRowAmountPaise,
  normalizeInvoiceBillNumber
} from '../../utils/invoiceMath';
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
  customer_prefix?: string | null;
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
  extra_charges_json?: string | null;
  extra_charges_paise?: number | null;
  final_value_paise: number;
  initial_paid_paise?: number | null;
  next_due_cycle?: string | null;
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

export function normalizeNextDueCycle(raw: unknown): NextDueCycleType | null {
  if (raw === '6_MONTH' || raw === '1_YEAR') return raw;
  return null;
}

function mapJoinRowToSiteRecord(row: SiteJoinRow): SiteRecord {
  const tanks = JSON.parse(row.tanks_json) as TankCleaningDetail[];
  let extraCharges: ExtraChargeSpec[] = [];
  if (row.extra_charges_json) {
    try {
      const parsed = JSON.parse(row.extra_charges_json);
      if (Array.isArray(parsed)) extraCharges = parsed as ExtraChargeSpec[];
    } catch {
      extraCharges = [];
    }
  }
  const extraChargesPaise = Number(row.extra_charges_paise) || 0;
  return {
    id: row.site_id,
    sequenceNumber: row.sequence_number,
    siteNumber: row.sequence_number,
    year: row.calendar_year,
    calendarYear: row.calendar_year,
    customerId: row.customer_id ?? undefined,
    workDate: row.work_date,
    originalServiceDate: row.original_service_date,
    customerPrefix: normalizeCustomerPrefix(row.customer_prefix),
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
    extraCharges,
    extraChargesPaise,
    finalValuePaise: row.final_value_paise,
    initialPaidPaise:
      row.initial_paid_paise !== undefined && row.initial_paid_paise !== null
        ? Number(row.initial_paid_paise)
        : null,
    nextDueCycle: normalizeNextDueCycle(row.next_due_cycle),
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
  customerPrefix: CustomerPrefix;
  customerName: string;
  location: string;
  contactNumber: string;
  googleLocation: string | null;
  billNumber: string;
  paymentMode: PaymentMode;
  billValuePaise: number;
  discountPaise: number;
  extraCharges: ExtraChargeSpec[];
  extraChargesPaise: number;
  finalValuePaise: number;
  initialPaidPaise: number | null;
  nextDueCycle: NextDueCycleType | null;
  totalTanksCount: number;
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

  const customerPrefix = normalizeCustomerPrefix(input.customerPrefix);
  const rawCustomerName = String(input.customerName || '').trim();
  const customerName = customerPrefix ? stripLeadingCustomerPrefix(rawCustomerName, customerPrefix) : rawCustomerName;
  const location = String(input.location || '').trim();
  const contactNumber = String(input.contactNumber || '').trim();
  const billNumber = String(input.billNumber || '').trim();
  if (customerName.length < 2 || location.length < 2 || !contactNumber) {
    throw new SqliteDatabaseError(
      'SQLITE_VALIDATION_FAILED',
      'Customer name (>= 2 chars), location (>= 2 chars), and contact number are required.'
    );
  }
  if (!isValidPaymentMode(input.paymentMode)) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Payment mode must be GPay, Cash, or Transfer.');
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
  const totals = calculateSiteBillingTotals({
    billValuePaise,
    discountPaise,
    extraCharges: input.extraCharges
  });
  const extraCharges = totals.extraCharges;
  const extraChargesPaise = totals.extraChargesPaise;
  const finalValuePaise = totals.finalValuePaise;

  let initialPaidPaise: number | null = null;
  if (input.initialPaidPaise !== undefined && input.initialPaidPaise !== null) {
    const rawPaid = Number(input.initialPaidPaise);
    if (!Number.isSafeInteger(rawPaid) || rawPaid < 0 || rawPaid > finalValuePaise) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        'Initial paid amount must be between ₹0 and Final Payable.'
      );
    }
    initialPaidPaise = rawPaid;
  }

  if (!Array.isArray(input.tanks) || input.tanks.length === 0 || input.tanks.length > 50) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'At least 1 tank (up to 50) is required.');
  }

  const tanks: TankCleaningDetail[] = input.tanks.map((t, idx) => {
    const rawTankType = String(t?.tankType || '').trim();
    const tankType =
      rawTankType === 'OHT' || rawTankType === 'UG' || rawTankType === 'Sintex'
        ? rawTankType
        : '';
    if (!tankType) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Tank #${idx + 1} must use OHT, UG, or Sintex type.`
      );
    }

    const rawLength = t?.length ?? 0;
    const rawBreadth = t?.breadth ?? 0;
    const rawHeight = t?.height ?? 0;
    const length = Number.isFinite(Number(rawLength)) ? Number(rawLength) : 0;
    const breadth = Number.isFinite(Number(rawBreadth)) ? Number(rawBreadth) : 0;
    const height = Number.isFinite(Number(rawHeight)) ? Number(rawHeight) : 0;

    if (length < 0 || breadth < 0 || height < 0) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Tank #${idx + 1} dimensions cannot be negative.`
      );
    }

    const hasAnyDim = length > 0 || breadth > 0 || height > 0;
    const hasAllDims = length > 0 && breadth > 0 && height > 0;
    if (hasAnyDim && !hasAllDims) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Tank #${idx + 1} Length, Width, and Height must all be greater than 0, or leave dimensions empty for optional/Sintex tanks.`
      );
    }

    const measurementMode: TankMeasurementMode | null =
      t?.measurementMode === 'SINTEX' || t?.measurementMode === 'LWB'
        ? t.measurementMode
        : hasAllDims
          ? 'LWB'
          : tankType === 'Sintex'
            ? 'SINTEX'
            : null;

    const optionalCap = Number(t?.capacityLitres);
    const capacityLitres = hasAllDims
      ? calculateTankCapacityLitres({ length, breadth, height })
      : Number.isFinite(optionalCap) && optionalCap > 0
        ? Math.round(optionalCap)
        : 0;

    const hasQty = t?.qty !== undefined;
    const qty = hasQty ? Number(t.qty) : 1;
    if (!Number.isSafeInteger(qty) || qty < 1 || qty > 50) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Tank #${idx + 1} No. of Tanks must be a whole number between 1 and 50.`
      );
    }

    const hasRate = t?.ratePaise !== undefined;
    const ratePaise = hasRate ? Number(t.ratePaise) : undefined;
    if (
      ratePaise !== undefined &&
      (!Number.isSafeInteger(ratePaise) || ratePaise < 0 || ratePaise > MAX_SAFE_PAISE)
    ) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Tank #${idx + 1} Cost per tank must be a valid non-negative integer-paise amount.`
      );
    }

    const detail: TankCleaningDetail = {
      tankIndex: idx + 1,
      tankType,
      ...(measurementMode ? { measurementMode } : {}),
      length: hasAllDims ? length : 0,
      breadth: hasAllDims ? breadth : 0,
      height: hasAllDims ? height : 0,
      capacityLitres
    };
    if (hasQty || ratePaise !== undefined) {
      detail.qty = qty;
    }
    if (ratePaise !== undefined) {
      detail.ratePaise = ratePaise;
      detail.amountPaise = computeTankRowAmountPaise(ratePaise, qty);
    }
    return detail;
  });

  const totalTanksCount = tanks.reduce((sum, t) => sum + (t.qty || 1), 0);
  if (!Number.isSafeInteger(totalTanksCount) || totalTanksCount < 1 || totalTanksCount > 50) {
    throw new SqliteDatabaseError(
      'SQLITE_VALIDATION_FAILED',
      'Total tank quantity across all rows must be between 1 and 50.'
    );
  }

  let nextDueCycle: NextDueCycleType | null = null;
  if (input.nextDueCycle !== undefined && input.nextDueCycle !== null && String(input.nextDueCycle).trim() !== '') {
    const parsedCycle = normalizeNextDueCycle(input.nextDueCycle);
    if (!parsedCycle) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        'Next Service Due cycle must be 6_MONTH or 1_YEAR.'
      );
    }
    nextDueCycle = parsedCycle;
  }

  return {
    workDate,
    calendarYear,
    customerPrefix,
    customerName,
    location,
    contactNumber,
    googleLocation: input.googleLocation?.trim() || null,
    billNumber,
    paymentMode: input.paymentMode,
    billValuePaise,
    discountPaise,
    extraCharges,
    extraChargesPaise,
    finalValuePaise,
    initialPaidPaise,
    nextDueCycle,
    totalTanksCount,
    tanks
  };
}

export async function allocateCounterNext(tx: SqliteTransactionContext, counterName: string, nowIso: string): Promise<number> {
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
    v.customer_prefix,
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
    v.extra_charges_json,
    v.extra_charges_paise,
    v.final_value_paise,
    v.initial_paid_paise,
    v.next_due_cycle,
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
        const existingCust = await tx.query<{ customer_id: string; customer_prefix?: string | null }>(
          'SELECT customer_id, customer_prefix FROM customers WHERE customer_id = ? AND is_deleted = 0;',
          [resolvedCustomerId]
        );
        if (existingCust.length === 0) {
          throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Customer "${resolvedCustomerId}" does not exist.`);
        }
        if (
          validated.customerPrefix &&
          !normalizeCustomerPrefix(existingCust[0].customer_prefix)
        ) {
          await tx.run(
            'UPDATE customers SET customer_prefix = ?, updated_at = ? WHERE customer_id = ?;',
            [validated.customerPrefix, nowIso, resolvedCustomerId]
          );
        }
      } else {
        const custSeq = await allocateCounterNext(tx, 'customers_seq', nowIso);
        resolvedCustomerId = formatOfflineCustomerId(custSeq);
        const normalizedPhone = validated.contactNumber.replace(/\D+/g, '');
        const normalizedName = validated.customerName.trim().toLowerCase().replace(/\s+/g, ' ');
        await tx.run(
          `INSERT INTO customers (
            customer_id, sequence_number, customer_prefix, customer_name, primary_location, contact_number,
            normalized_phone, normalized_name, is_deleted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
          [
            resolvedCustomerId,
            custSeq,
            validated.customerPrefix,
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
          customer_prefix, customer_name, location, contact_number, google_location, bill_number, payment_mode,
          total_tanks, tanks_json, bill_value_paise, discount_paise, extra_charges_json, extra_charges_paise,
          final_value_paise, initial_paid_paise, next_due_cycle,
          status, is_latest_valid_version, correction_reason, created_at, updated_at
        ) VALUES (?, ?, 1, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, NULL, ?, ?);`,
        [
          versionId,
          siteId,
          validated.workDate,
          validated.calendarYear,
          validated.customerPrefix,
          validated.customerName,
          validated.location,
          validated.contactNumber,
          validated.googleLocation,
          validated.billNumber,
          validated.paymentMode,
          validated.totalTanksCount,
          JSON.stringify(validated.tanks),
          validated.billValuePaise,
          validated.discountPaise,
          JSON.stringify(validated.extraCharges),
          validated.extraChargesPaise,
          validated.finalValuePaise,
          validated.initialPaidPaise,
          validated.nextDueCycle,
          nowIso,
          nowIso
        ]
      );

      if (validated.initialPaidPaise !== null && validated.initialPaidPaise > 0) {
        await tx.run(
          `INSERT INTO site_pending_payments (
            payment_id, site_id, customer_id, payment_date, payment_mode,
            amount_paise, notes, idempotency_key, is_deleted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
          [
            `pay_site_init_${siteId}`,
            siteId,
            resolvedCustomerId,
            validated.workDate,
            validated.paymentMode,
            validated.initialPaidPaise,
            'Initial payment on Site Entry',
            `site_init_${siteId}`,
            nowIso,
            nowIso
          ]
        );
      }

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
        next_due_cycle: string | null;
        initial_paid_paise: number | null;
      }>(
        `SELECT v.version_id, v.site_id, v.version, v.status, v.is_latest_valid_version, s.is_deleted, v.next_due_cycle, v.initial_paid_paise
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
      const effectiveNextDueCycle =
        input.nextDueCycle !== undefined
          ? validated.nextDueCycle
          : normalizeNextDueCycle(prev.next_due_cycle);

      const preservedSitePaidPaise =
        validated.initialPaidPaise !== null
          ? validated.initialPaidPaise
          : prev.initial_paid_paise !== undefined && prev.initial_paid_paise !== null
            ? Math.min(validated.finalValuePaise, Math.max(0, Math.round(Number(prev.initial_paid_paise))))
            : null;

      await tx.run(
        `UPDATE site_versions
         SET status = 'SUPERSEDED', is_latest_valid_version = 0, updated_at = ?
         WHERE version_id = ?;`,
        [nowIso, prev.version_id]
      );

      await tx.run(
        `INSERT INTO site_versions (
          version_id, site_id, version, previous_version_id, work_date, calendar_year,
          customer_prefix, customer_name, location, contact_number, google_location, bill_number, payment_mode,
          total_tanks, tanks_json, bill_value_paise, discount_paise, extra_charges_json, extra_charges_paise,
          final_value_paise, initial_paid_paise, next_due_cycle,
          status, is_latest_valid_version, correction_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 1, ?, ?, ?);`,
        [
          nextVersionId,
          prev.site_id,
          nextVersion,
          prev.version_id,
          validated.workDate,
          validated.calendarYear,
          validated.customerPrefix,
          validated.customerName,
          validated.location,
          validated.contactNumber,
          validated.googleLocation,
          validated.billNumber,
          validated.paymentMode,
          validated.totalTanksCount,
          JSON.stringify(validated.tanks),
          validated.billValuePaise,
          validated.discountPaise,
          JSON.stringify(validated.extraCharges),
          validated.extraChargesPaise,
          validated.finalValuePaise,
          preservedSitePaidPaise,
          effectiveNextDueCycle,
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

      // Automatically capture updated customer master details in SQLite
      const siteCustomerRows = await tx.query<{ customer_id: string | null }>(
        'SELECT customer_id FROM sites WHERE site_id = ? LIMIT 1;',
        [prev.site_id]
      );
      const linkedCustomerId = siteCustomerRows[0]?.customer_id?.trim() || '';
      if (linkedCustomerId) {
        const normPhone = validated.contactNumber.replace(/\D+/g, '');
        const normName = validated.customerName.trim().toLowerCase().replace(/\s+/g, ' ');
        await tx.run(
          `UPDATE customers
           SET customer_prefix = ?, customer_name = ?, primary_location = ?,
               contact_number = ?, normalized_phone = ?, normalized_name = ?, updated_at = ?
           WHERE customer_id = ? AND is_deleted = 0;`,
          [
            validated.customerPrefix,
            validated.customerName,
            validated.location,
            validated.contactNumber,
            normPhone,
            normName,
            nowIso,
            linkedCustomerId
          ]
        );
      }

      // Billing Edit Synchronization: keep generated invoice + pending due balance authoritative in SQLite
      const activeInvoices = await tx.query<{
        invoice_id: string;
        invoice_number: string;
        payment_mode: PaymentMode;
        invoice_date: string;
        paid_paise: number;
        total_paise: number;
        created_at: string;
      }>(
        `SELECT invoice_id, invoice_number, payment_mode, invoice_date, paid_paise, total_paise, created_at
         FROM invoices
         WHERE site_id = ? AND is_deleted = 0
         LIMIT 1;`,
        [prev.site_id]
      );

      if (activeInvoices.length > 0) {
        const existingInv = activeInvoices[0];
        const nextInvNumber = validated.billNumber.trim() || existingInv.invoice_number;
        const nextNormInvNumber = normalizeInvoiceBillNumber(nextInvNumber);
        const prevNormInvNumber = normalizeInvoiceBillNumber(existingInv.invoice_number);

        if (nextNormInvNumber && nextNormInvNumber !== prevNormInvNumber) {
          const conflictingLocks = await tx.query<{ site_id: string }>(
            `SELECT site_id FROM invoice_number_locks WHERE invoice_number_normalized = ? LIMIT 1;`,
            [nextNormInvNumber]
          );
          if (conflictingLocks.length > 0 && conflictingLocks[0].site_id !== prev.site_id) {
            throw new SqliteDatabaseError(
              'SQLITE_CONSTRAINT',
              `Duplicate invoice number prevented: bill number #${nextInvNumber} is already used by another invoice.`
            );
          }
          await tx.run(
            `UPDATE invoice_number_locks
             SET invoice_number_normalized = ?, invoice_number = ?
             WHERE invoice_id = ?;`,
            [nextNormInvNumber, nextInvNumber, existingInv.invoice_id]
          );
        }

        const existingPayments = await tx.query<{ amount_paise: number }>(
          `SELECT amount_paise FROM invoice_payments WHERE invoice_id = ? AND is_deleted = 0;`,
          [existingInv.invoice_id]
        );

        let recordedPaidPaise = existingPayments.reduce(
          (sum, row) => sum + (Number(row.amount_paise) || 0),
          0
        );
        if (existingPayments.length === 0 && Number(existingInv.paid_paise) > 0) {
          recordedPaidPaise = Math.round(Number(existingInv.paid_paise));
          await tx.run(
            `INSERT INTO invoice_payments (
              payment_id, invoice_id, site_id, customer_id, payment_date, payment_mode,
              amount_paise, notes, idempotency_key, is_deleted, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
            [
              `pay_legacy_${existingInv.invoice_id}`,
              existingInv.invoice_id,
              prev.site_id,
              linkedCustomerId || null,
              existingInv.invoice_date,
              existingInv.payment_mode,
              recordedPaidPaise,
              'Prior recorded payment on Service Bill',
              `legacy_init_${existingInv.invoice_id}`,
              existingInv.created_at || nowIso,
              nowIso
            ]
          );
        }

        const newTotalPaise = validated.finalValuePaise;
        const newPaidPaise = Math.min(newTotalPaise, Math.max(0, Math.round(recordedPaidPaise)));
        const newDuePaise = Math.max(0, newTotalPaise - newPaidPaise);
        const syncedItems = buildInvoiceLineItemsFromTanks(validated.tanks, validated.billValuePaise);

        await tx.run(
          `UPDATE invoices
           SET site_version_id = ?, invoice_number = ?, site_year = ?, invoice_date = ?,
               customer_prefix = ?, customer_name = ?, customer_location = ?, customer_contact = ?,
               payment_mode = ?, items_json = ?, subtotal_paise = ?, discount_paise = ?,
               extra_charges_json = ?, extra_charges_paise = ?,
               total_paise = ?, paid_paise = ?, due_paise = ?, updated_at = ?
           WHERE invoice_id = ?;`,
          [
            nextVersionId,
            nextInvNumber,
            validated.calendarYear,
            validated.workDate,
            validated.customerPrefix,
            validated.customerName,
            validated.location,
            validated.contactNumber,
            validated.paymentMode,
            JSON.stringify(syncedItems),
            validated.billValuePaise,
            validated.discountPaise,
            JSON.stringify(validated.extraCharges),
            validated.extraChargesPaise,
            newTotalPaise,
            newPaidPaise,
            newDuePaise,
            nowIso,
            existingInv.invoice_id
          ]
        );
      }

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
         v.customer_prefix, v.customer_name, v.location, v.contact_number, v.google_location, v.bill_number, v.payment_mode,
         v.total_tanks, v.tanks_json, v.bill_value_paise, v.discount_paise,
         v.extra_charges_json, v.extra_charges_paise, v.final_value_paise, v.initial_paid_paise,
         v.next_due_cycle, v.status, v.is_latest_valid_version, v.correction_reason, v.created_at, v.updated_at
       FROM sites s
       INNER JOIN site_versions v ON v.site_id = s.site_id
       WHERE s.site_id = ?
       ORDER BY v.version ASC;`,
      [siteId]
    );
    return rows.map(mapJoinRowToSiteRecord);
  }

  async recordSitePendingPayment(input: {
    siteId: string;
    paymentDate: string;
    paymentMode: PaymentMode;
    amountPaise: number;
    notes?: string;
    idempotencyKey?: string;
  }): Promise<{ site: SiteRecord }> {
    const driver = this.getDriverFn();
    const cleanSiteId = String(input.siteId || '').trim();
    const cleanDate = String(input.paymentDate || '').trim();
    const cleanIdemp = input.idempotencyKey ? String(input.idempotencyKey).trim() : '';
    const rawAmount = Number(input.amountPaise);

    if (!cleanSiteId) {
      throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Site ID is required to record payment.');
    }
    if (!ISO_DATE_REGEX.test(cleanDate)) {
      throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Valid payment date (YYYY-MM-DD) is required.');
    }
    if (!isValidCollectionPaymentMode(input.paymentMode)) {
      throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Payment mode must be Cash, Online, GPay, or Transfer.');
    }
    if (!Number.isFinite(rawAmount) || !Number.isInteger(rawAmount) || rawAmount <= 0) {
      throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Payment amount must be greater than ₹0.');
    }

    const nowIso = new Date().toISOString();

    return driver.transaction(async (tx) => {
      if (cleanIdemp) {
        const dup = await tx.query<{ site_id: string }>(
          'SELECT site_id FROM site_pending_payments WHERE idempotency_key = ? LIMIT 1;',
          [cleanIdemp]
        );
        if (dup.length > 0) {
          const existingRows = await tx.query<SiteJoinRow>(`${SITE_SELECT_JOIN} WHERE s.site_id = ?;`, [
            dup[0].site_id
          ]);
          if (existingRows.length > 0) {
            return { site: mapJoinRowToSiteRecord(existingRows[0]) };
          }
        }
      }

      const siteRows = await tx.query<SiteJoinRow>(`${SITE_SELECT_JOIN} WHERE s.site_id = ?;`, [cleanSiteId]);
      if (siteRows.length === 0) {
        throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Site "${cleanSiteId}" not found.`);
      }
      const siteRow = siteRows[0];
      if (siteRow.is_deleted === 1) {
        throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Cannot record payment against a soft-deleted site.');
      }

      const priorPayments = await tx.query<{ amount_paise: number }>(
        'SELECT amount_paise FROM site_pending_payments WHERE site_id = ? AND is_deleted = 0;',
        [cleanSiteId]
      );
      const priorSum = priorPayments.reduce((s, r) => s + (Number(r.amount_paise) || 0), 0);
      const snapshotPaid =
        siteRow.initial_paid_paise !== undefined && siteRow.initial_paid_paise !== null
          ? Math.max(0, Math.round(Number(siteRow.initial_paid_paise)))
          : 0;
      const effectivePriorPaid = Math.max(snapshotPaid, priorSum);
      const remainingDue = Math.max(0, siteRow.final_value_paise - effectivePriorPaid);

      if (remainingDue <= 0) {
        throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'This site entry is already fully paid.');
      }
      if (rawAmount > remainingDue) {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          `Overpayment prevented: payment exceeds remaining balance of ₹${(remainingDue / 100).toFixed(2)}.`
        );
      }

      const nextPaidPaise = Math.min(siteRow.final_value_paise, effectivePriorPaid + rawAmount);
      const paymentId = createId('spay');

      await tx.run(
        `INSERT INTO site_pending_payments (
          payment_id, site_id, customer_id, payment_date, payment_mode,
          amount_paise, notes, idempotency_key, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
        [
          paymentId,
          cleanSiteId,
          siteRow.customer_id,
          cleanDate,
          input.paymentMode,
          rawAmount,
          input.notes?.trim() || null,
          cleanIdemp || null,
          nowIso,
          nowIso
        ]
      );

      await tx.run(
        `UPDATE site_versions SET initial_paid_paise = ?, updated_at = ? WHERE version_id = ?;`,
        [nextPaidPaise, nowIso, siteRow.version_id]
      );

      const updatedRows = await tx.query<SiteJoinRow>(`${SITE_SELECT_JOIN} WHERE s.site_id = ?;`, [cleanSiteId]);
      return { site: mapJoinRowToSiteRecord(updatedRows[0]) };
    });
  }

  async listSitePendingPayments(): Promise<
    Array<{
      paymentId: string;
      invoiceId: string;
      stableSiteId: string;
      customerId?: string;
      paymentDate: string;
      paymentMode: PaymentMode;
      amountPaise: number;
      notes?: string;
      idempotencyKey?: string;
      isDeleted: boolean;
      createdAt: Date;
      updatedAt: Date;
    }>
  > {
    const driver = this.getDriverFn();
    const rows = await driver.query<{
      payment_id: string;
      site_id: string;
      customer_id: string | null;
      payment_date: string;
      payment_mode: PaymentMode;
      amount_paise: number;
      notes: string | null;
      idempotency_key: string | null;
      is_deleted: number;
      created_at: string;
      updated_at: string;
    }>(
      'SELECT * FROM site_pending_payments WHERE is_deleted = 0 ORDER BY payment_date DESC, created_at DESC;'
    );
    return rows.map((row) => ({
      paymentId: row.payment_id,
      invoiceId: '',
      stableSiteId: row.site_id,
      customerId: row.customer_id ?? undefined,
      paymentDate: row.payment_date,
      paymentMode: row.payment_mode,
      amountPaise: row.amount_paise,
      notes: row.notes || undefined,
      idempotencyKey: row.idempotency_key || undefined,
      isDeleted: row.is_deleted === 1,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at)
    }));
  }
}
