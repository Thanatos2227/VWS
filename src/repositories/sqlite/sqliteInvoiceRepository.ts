import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver } from '../../db/types';
import type {
  BusinessBrandingData,
  ExtraChargeSpec,
  InvoiceLineItem,
  InvoicePaymentRecord,
  InvoiceRecord,
  PaymentMode,
  TankCleaningDetail
} from '../../types/database';
import { normalizeCustomerPrefix } from '../../utils/customerPrefix';
import {
  buildInvoiceLineItemsFromTanks,
  buildStableInvoiceIdFromSiteId,
  cleanInvoiceBillNumberDisplay,
  normalizeInvoiceBillNumber,
  validateInvoiceFinancials
} from '../../utils/invoiceMath';
import { allocateCounterNext } from './sqliteSiteRepository';
import type {
  CreateInvoiceForSiteOptions,
  CreateInvoicePaymentInput,
  InvoiceRepository
} from '../interfaces';
import { isValidCollectionPaymentMode } from '../../constants/app';
import { SqliteBrandingRepository } from './sqliteBrandingRepository';

interface InvoiceRow {
  invoice_id: string;
  invoice_number: string;
  site_id: string;
  customer_id: string | null;
  site_year: number;
  invoice_date: string;
  invoice_date_time_iso: string;
  customer_prefix?: string | null;
  customer_name: string;
  customer_location: string;
  customer_contact: string;
  payment_mode: PaymentMode;
  items_json: string;
  subtotal_paise: number;
  discount_paise: number;
  extra_charges_json?: string | null;
  extra_charges_paise?: number | null;
  total_paise: number;
  paid_paise: number;
  due_paise: number;
  branding_snapshot_json: string;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

function mapInvoiceRow(row: InvoiceRow): InvoiceRecord {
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
    invoiceId: row.invoice_id,
    invoiceNumber: row.invoice_number,
    customerId: row.customer_id ?? undefined,
    stableSiteId: row.site_id,
    siteId: row.site_id,
    siteYear: row.site_year,
    invoiceDate: row.invoice_date,
    invoiceDateTimeIso: row.invoice_date_time_iso,
    customerPrefix: normalizeCustomerPrefix(row.customer_prefix),
    customerName: row.customer_name,
    customerLocation: row.customer_location,
    customerContact: row.customer_contact,
    paymentMode: row.payment_mode,
    items: JSON.parse(row.items_json) as InvoiceLineItem[],
    subtotalPaise: row.subtotal_paise,
    discountPaise: row.discount_paise,
    extraCharges,
    extraChargesPaise,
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

interface InvoicePaymentRow {
  payment_id: string;
  invoice_id: string;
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
}

function mapPaymentRow(row: InvoicePaymentRow): InvoicePaymentRecord {
  return {
    paymentId: row.payment_id,
    invoiceId: row.invoice_id,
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
  };
}

function makePaymentId(): string {
  return `pay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export class SqliteInvoiceRepository implements InvoiceRepository {
  private readonly getDriverFn: () => SqliteDriver;
  private readonly brandingRepo: SqliteBrandingRepository;

  constructor(driverOverride?: SqliteDriver) {
    this.getDriverFn = driverOverride ? () => driverOverride : getActiveSqliteDriver;
    this.brandingRepo = new SqliteBrandingRepository(driverOverride);
  }

  async createInvoiceForSite(
    siteId: string,
    options?: CreateInvoiceForSiteOptions
  ): Promise<InvoiceRecord> {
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
        customer_prefix?: string | null;
        customer_name: string;
        location: string;
        contact_number: string;
        bill_number: string;
        payment_mode: PaymentMode;
        tanks_json: string;
        bill_value_paise: number;
        discount_paise: number;
        extra_charges_json?: string | null;
        extra_charges_paise?: number | null;
        final_value_paise: number;
        initial_paid_paise?: number | null;
        status: string;
        is_latest_valid_version: number;
      }>(
        `SELECT s.site_id, s.customer_id, s.latest_version_id, s.is_deleted,
                v.calendar_year, v.work_date, v.customer_prefix, v.customer_name, v.location, v.contact_number,
                v.bill_number, v.payment_mode, v.tanks_json, v.bill_value_paise, v.discount_paise,
                v.extra_charges_json, v.extra_charges_paise, v.final_value_paise, v.initial_paid_paise,
                v.status, v.is_latest_valid_version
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

      const extraChargesPaise = Math.max(0, Math.round(Number(site.extra_charges_paise) || 0));
      let extraChargesJson = '[]';
      if (site.extra_charges_json) {
        try {
          const parsedEc = JSON.parse(site.extra_charges_json);
          extraChargesJson = Array.isArray(parsedEc) ? JSON.stringify(parsedEc) : '[]';
        } catch {
          extraChargesJson = '[]';
        }
      }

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

      let rawBillNumber = cleanInvoiceBillNumberDisplay(site.bill_number || '');
      if (!rawBillNumber) {
        // When Physical Bill Book No. was left optional/blank, allocate an authoritative
        // collision-free sequential VWS receipt number inside this atomic SQLite transaction.
        let candidate = '';
        for (let attempt = 0; attempt < 200; attempt++) {
          const nextSeq = await allocateCounterNext(tx, 'invoices_seq', nowIso);
          const formatted = `VWS-${String(nextSeq).padStart(4, '0')}`;
          const lockCheck = await tx.query<{ site_id: string }>(
            'SELECT site_id FROM invoice_number_locks WHERE invoice_number_normalized = ? LIMIT 1;',
            [normalizeInvoiceBillNumber(formatted)]
          );
          if (lockCheck.length === 0) {
            candidate = formatted;
            break;
          }
        }
        if (!candidate) {
          throw new SqliteDatabaseError(
            'SQLITE_CONSTRAINT',
            'Unable to allocate a unique sequential Service Bill number.'
          );
        }
        rawBillNumber = candidate;
        await tx.run(
          'UPDATE site_versions SET bill_number = ?, updated_at = ? WHERE version_id = ?;',
          [rawBillNumber, nowIso, site.latest_version_id]
        );
      }

      let validated;
      try {
        validated = validateInvoiceFinancials({
          billNumber: rawBillNumber,
          subtotalPaise: Number(site.bill_value_paise),
          discountPaise: Number(site.discount_paise),
          extraChargesPaise,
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

      const priorSitePendingPayments = await tx.query<{
        payment_id: string;
        payment_date: string;
        payment_mode: PaymentMode;
        amount_paise: number;
        notes: string | null;
        idempotency_key: string | null;
        created_at: string;
      }>(
        `SELECT payment_id, payment_date, payment_mode, amount_paise, notes, idempotency_key, created_at
         FROM site_pending_payments
         WHERE site_id = ? AND is_deleted = 0
         ORDER BY payment_date ASC, created_at ASC;`,
        [site.site_id]
      );
      const priorSitePaymentsSum = priorSitePendingPayments.reduce(
        (sum, row) => sum + (Number(row.amount_paise) || 0),
        0
      );

      let initialPaidPaise = totalPaise;
      if (options?.initialPaidPaise !== undefined) {
        const rawPaid = Number(options.initialPaidPaise);
        if (!Number.isFinite(rawPaid) || !Number.isInteger(rawPaid) || rawPaid < 0) {
          throw new SqliteDatabaseError(
            'SQLITE_CONSTRAINT',
            'Initial amount received must be a non-negative integer in paise.'
          );
        }
        if (rawPaid > totalPaise) {
          throw new SqliteDatabaseError(
            'SQLITE_CONSTRAINT',
            'Overpayment prevented: amount received cannot exceed the final payable total.'
          );
        }
        initialPaidPaise = rawPaid;
      } else if (priorSitePendingPayments.length > 0) {
        initialPaidPaise = Math.min(totalPaise, Math.max(0, priorSitePaymentsSum));
      } else if (site.initial_paid_paise !== undefined && site.initial_paid_paise !== null) {
        initialPaidPaise = Math.min(totalPaise, Math.max(0, Math.round(Number(site.initial_paid_paise))));
      }
      const initialDuePaise = Math.max(0, totalPaise - initialPaidPaise);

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
          site_year, invoice_date, invoice_date_time_iso, customer_prefix, customer_name, customer_location,
          customer_contact, payment_mode, items_json, subtotal_paise, discount_paise,
          extra_charges_json, extra_charges_paise,
          total_paise, paid_paise, due_paise, branding_snapshot_json, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
        [
          invoiceId,
          invoiceNumber,
          site.site_id,
          site.latest_version_id,
          site.customer_id,
          site.calendar_year,
          site.work_date,
          nowIso,
          normalizeCustomerPrefix(site.customer_prefix),
          site.customer_name,
          site.location,
          site.contact_number,
          site.payment_mode,
          JSON.stringify(items),
          subtotalPaise,
          discountPaise,
          extraChargesJson,
          extraChargesPaise,
          totalPaise,
          initialPaidPaise,
          initialDuePaise,
          JSON.stringify(brandingSnapshot),
          nowIso,
          nowIso
        ]
      );

      if (priorSitePendingPayments.length > 0 && priorSitePaymentsSum === initialPaidPaise) {
        for (const sp of priorSitePendingPayments) {
          await tx.run(
            `INSERT INTO invoice_payments (
              payment_id, invoice_id, site_id, customer_id, payment_date, payment_mode,
              amount_paise, notes, idempotency_key, is_deleted, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
            [
              `pay_from_${sp.payment_id}`,
              invoiceId,
              site.site_id,
              site.customer_id,
              sp.payment_date,
              sp.payment_mode,
              sp.amount_paise,
              sp.notes || 'Payment recorded prior to bill generation',
              sp.idempotency_key ? `inv_${sp.idempotency_key}` : null,
              sp.created_at || nowIso,
              nowIso
            ]
          );
        }
      } else if (initialPaidPaise > 0) {
        const initialPayDate =
          options?.initialPaymentDate && /^\d{4}-\d{2}-\d{2}$/.test(options.initialPaymentDate)
            ? options.initialPaymentDate
            : site.work_date;
        const initialPayMode = options?.initialPaymentMode || site.payment_mode;
        await tx.run(
          `INSERT INTO invoice_payments (
            payment_id, invoice_id, site_id, customer_id, payment_date, payment_mode,
            amount_paise, notes, idempotency_key, is_deleted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
          [
            `pay_init_${invoiceId}`,
            invoiceId,
            site.site_id,
            site.customer_id,
            initialPayDate,
            initialPayMode,
            initialPaidPaise,
            options?.paymentNotes?.trim() || 'Initial payment on Service Bill',
            `init_pay_${invoiceId}`,
            nowIso,
            nowIso
          ]
        );
      }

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

  async recordInvoicePayment(
    input: CreateInvoicePaymentInput
  ): Promise<{ payment: InvoicePaymentRecord; invoice: InvoiceRecord }> {
    const driver = this.getDriverFn();
    const cleanInvoiceId = String(input.invoiceId || '').trim();
    const cleanDate = String(input.paymentDate || '').trim();
    const cleanIdemp = input.idempotencyKey ? String(input.idempotencyKey).trim() : '';
    const rawAmount = Number(input.amountPaise);

    if (!cleanInvoiceId) {
      throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Invoice ID is required to record a payment.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Valid payment date (YYYY-MM-DD) is required.');
    }
    if (!isValidCollectionPaymentMode(input.paymentMode)) {
      throw new SqliteDatabaseError(
        'SQLITE_CONSTRAINT',
        'Payment mode must be Cash, Online, GPay, or Transfer.'
      );
    }
    if (!Number.isFinite(rawAmount) || !Number.isInteger(rawAmount) || rawAmount <= 0) {
      throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'Payment amount must be greater than ₹0.');
    }

    const nowIso = new Date().toISOString();

    return driver.transaction(async (tx) => {
      if (cleanIdemp) {
        const existingIdemp = await tx.query<InvoicePaymentRow>(
          'SELECT * FROM invoice_payments WHERE idempotency_key = ? LIMIT 1;',
          [cleanIdemp]
        );
        if (existingIdemp.length > 0) {
          const invRows = await tx.query<InvoiceRow>(
            'SELECT * FROM invoices WHERE invoice_id = ? LIMIT 1;',
            [existingIdemp[0].invoice_id]
          );
          if (invRows.length > 0) {
            return {
              payment: mapPaymentRow(existingIdemp[0]),
              invoice: mapInvoiceRow(invRows[0])
            };
          }
        }
      }

      const invRows = await tx.query<InvoiceRow>(
        'SELECT * FROM invoices WHERE invoice_id = ? AND is_deleted = 0 LIMIT 1;',
        [cleanInvoiceId]
      );
      if (invRows.length === 0) {
        throw new SqliteDatabaseError('SQLITE_NOT_FOUND', `Invoice "${cleanInvoiceId}" not found.`);
      }
      const inv = invRows[0];

      const siteCheck = await tx.query<{ is_deleted: number }>(
        'SELECT is_deleted FROM sites WHERE site_id = ? LIMIT 1;',
        [inv.site_id]
      );
      if (siteCheck.length > 0 && siteCheck[0].is_deleted === 1) {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          'Cannot record payment against a soft-deleted site.'
        );
      }

      const existingPayments = await tx.query<InvoicePaymentRow>(
        'SELECT * FROM invoice_payments WHERE invoice_id = ? AND is_deleted = 0 ORDER BY payment_date ASC, created_at ASC;',
        [cleanInvoiceId]
      );

      let priorPaidPaise = existingPayments.reduce((sum, p) => sum + (Number(p.amount_paise) || 0), 0);
      if (existingPayments.length === 0 && inv.paid_paise > 0) {
        priorPaidPaise = Math.round(inv.paid_paise);
        await tx.run(
          `INSERT INTO invoice_payments (
            payment_id, invoice_id, site_id, customer_id, payment_date, payment_mode,
            amount_paise, notes, idempotency_key, is_deleted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
          [
            `pay_legacy_${inv.invoice_id}`,
            inv.invoice_id,
            inv.site_id,
            inv.customer_id,
            inv.invoice_date,
            inv.payment_mode,
            priorPaidPaise,
            'Prior recorded payment on Service Bill',
            `legacy_init_${inv.invoice_id}`,
            inv.created_at || nowIso,
            nowIso
          ]
        );
      }

      const remainingDuePaise = Math.max(0, inv.total_paise - priorPaidPaise);
      if (remainingDuePaise <= 0) {
        throw new SqliteDatabaseError('SQLITE_CONSTRAINT', 'This invoice is already fully paid.');
      }
      if (rawAmount > remainingDuePaise) {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          `Overpayment prevented: payment exceeds remaining balance of ₹${(remainingDuePaise / 100).toFixed(2)}.`
        );
      }

      const newPaidPaise = priorPaidPaise + rawAmount;
      const newDuePaise = Math.max(0, inv.total_paise - newPaidPaise);
      const paymentId = makePaymentId();

      await tx.run(
        `INSERT INTO invoice_payments (
          payment_id, invoice_id, site_id, customer_id, payment_date, payment_mode,
          amount_paise, notes, idempotency_key, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
        [
          paymentId,
          inv.invoice_id,
          inv.site_id,
          inv.customer_id,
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
        `UPDATE invoices SET paid_paise = ?, due_paise = ?, updated_at = ? WHERE invoice_id = ?;`,
        [newPaidPaise, newDuePaise, nowIso, inv.invoice_id]
      );

      const savedPayRows = await tx.query<InvoicePaymentRow>(
        'SELECT * FROM invoice_payments WHERE payment_id = ? LIMIT 1;',
        [paymentId]
      );
      const updatedInvRows = await tx.query<InvoiceRow>(
        'SELECT * FROM invoices WHERE invoice_id = ? LIMIT 1;',
        [inv.invoice_id]
      );

      return {
        payment: mapPaymentRow(savedPayRows[0]),
        invoice: mapInvoiceRow(updatedInvRows[0])
      };
    });
  }

  async listInvoicePayments(): Promise<InvoicePaymentRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<InvoicePaymentRow>(
      'SELECT * FROM invoice_payments WHERE is_deleted = 0 ORDER BY payment_date DESC, created_at DESC;'
    );
    return rows.map(mapPaymentRow);
  }

  async listPaymentsForInvoice(invoiceId: string): Promise<InvoicePaymentRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<InvoicePaymentRow>(
      'SELECT * FROM invoice_payments WHERE invoice_id = ? AND is_deleted = 0 ORDER BY payment_date DESC, created_at DESC;',
      [invoiceId]
    );
    return rows.map(mapPaymentRow);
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
