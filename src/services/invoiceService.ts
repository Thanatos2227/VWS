import { SqliteInvoiceRepository } from '../repositories';
import type { CreateInvoiceForSiteOptions, CreateInvoicePaymentInput } from '../repositories/interfaces';
import { normalizeCustomerPrefix } from '../utils/customerPrefix';
import {
  BusinessBrandingConfig,
  BusinessBrandingData,
  InvoiceLineItem,
  InvoicePaymentRecord,
  InvoiceRecord,
  SiteRecord
} from '../types/database';
import {
  DEFAULT_BUSINESS_BRANDING,
  normalizeBusinessBranding
} from './brandingService';
import {
  buildInvoiceLineItemsFromTanks,
  buildStableInvoiceIdFromSiteId,
  cleanInvoiceBillNumberDisplay
} from '../utils/invoiceMath';

const invoiceListeners = new Set<() => void>();
const paymentListeners = new Set<() => void>();
const inFlightInvoiceSiteIds = new Set<string>();

export function notifyInvoiceListeners(): void {
  invoiceListeners.forEach((fn) => fn());
  paymentListeners.forEach((fn) => fn());
}

export function buildStableInvoiceId(site: Pick<SiteRecord, 'id' | 'originalRecordId'>): string {
  return buildStableInvoiceIdFromSiteId(site.originalRecordId || site.id);
}

/**
 * Resolves the authoritative non-deleted saved Service Bill linked to a site record.
 * Never depends on ephemeral UI state or creates any invoice record.
 */
export function resolveInvoiceForSite(
  site: Pick<SiteRecord, 'id' | 'originalRecordId'> | null | undefined,
  invoices: InvoiceRecord[]
): InvoiceRecord | null {
  if (!site || !Array.isArray(invoices) || invoices.length === 0) return null;
  const stableId = site.originalRecordId || site.id;
  if (!stableId) return null;

  let matched: InvoiceRecord | null = null;
  for (const inv of invoices) {
    if (!inv || inv.isDeleted) continue;
    const matchesSite =
      inv.stableSiteId === stableId ||
      inv.siteId === stableId ||
      inv.siteId === site.id ||
      inv.stableSiteId === site.id;
    if (!matchesSite) continue;
    if (!matched) {
      matched = inv;
      continue;
    }
    const curTime =
      inv.updatedAt instanceof Date
        ? inv.updatedAt.getTime()
        : typeof inv.updatedAt?.toDate === 'function'
          ? inv.updatedAt.toDate().getTime()
          : 0;
    const prevTime =
      matched.updatedAt instanceof Date
        ? matched.updatedAt.getTime()
        : typeof matched.updatedAt?.toDate === 'function'
          ? matched.updatedAt.toDate().getTime()
          : 0;
    if (curTime >= prevTime) {
      matched = inv;
    }
  }
  return matched;
}

/**
 * Applies active business branding defaults (such as franchisee label) to an existing
 * saved Service Bill for display/PDF generation without mutating stored SQLite records.
 */
export function applyBrandingToInvoice(
  invoice: InvoiceRecord,
  branding?: BusinessBrandingConfig | null
): InvoiceRecord {
  const fallbackFranchise = branding?.franchiseLabel?.trim();
  if (!fallbackFranchise || invoice.brandingSnapshot?.franchiseLabel?.trim()) {
    return invoice;
  }
  return {
    ...invoice,
    brandingSnapshot: {
      ...invoice.brandingSnapshot,
      franchiseLabel: fallbackFranchise
    }
  };
}

export function buildInvoiceLineItems(site: SiteRecord): InvoiceLineItem[] {
  const tanks = Array.isArray(site.tanks) ? site.tanks : [];
  return buildInvoiceLineItemsFromTanks(tanks, Number(site.billValuePaise) || 0);
}

export function extractBrandingSnapshot(
  branding?: BusinessBrandingConfig | BusinessBrandingData | null
): BusinessBrandingData {
  const b = normalizeBusinessBranding(branding || DEFAULT_BUSINESS_BRANDING);
  return {
    businessName: b.businessName,
    brandTagline: b.brandTagline,
    franchiseLabel: b.franchiseLabel,
    serviceAreas: b.serviceAreas,
    phoneNumber: b.phoneNumber,
    servicesList: [...b.servicesList],
    thankYouMessage: b.thankYouMessage,
    authorizedSignatoryLabel: b.authorizedSignatoryLabel,
    logoDataUrl: b.logoDataUrl,
    signatureDataUrl: b.signatureDataUrl
  };
}

export function buildInvoicePreviewFromSite(
  site: SiteRecord,
  branding: BusinessBrandingConfig | BusinessBrandingData = DEFAULT_BUSINESS_BRANDING,
  now: Date = new Date(),
  initialPaidPaise?: number
): InvoiceRecord {
  const invoiceNumber = cleanInvoiceBillNumberDisplay(site.billNumber || '');
  const stableSiteId = site.originalRecordId || site.id;
  const subtotalPaise = Number(site.billValuePaise) || 0;
  const discountPaise = Number(site.discountPaise) || 0;
  const extraCharges = Array.isArray(site.extraCharges) ? site.extraCharges : [];
  const extraChargesPaise = Number(site.extraChargesPaise) || extraCharges.reduce((s, c) => s + (Number(c.amountPaise) || 0), 0);
  const totalPaise = Number(site.finalValuePaise) || 0;
  const effectiveInitialPaid =
    typeof initialPaidPaise === 'number' && Number.isFinite(initialPaidPaise)
      ? initialPaidPaise
      : typeof site.initialPaidPaise === 'number' && Number.isFinite(site.initialPaidPaise)
        ? site.initialPaidPaise
        : totalPaise;
  const paidPaise = Math.max(0, Math.min(totalPaise, Math.round(effectiveInitialPaid)));
  const duePaise = Math.max(0, totalPaise - paidPaise);

  return {
    invoiceId: buildStableInvoiceId(site),
    invoiceNumber,
    customerId: site.customerId || undefined,
    stableSiteId,
    siteId: site.id,
    siteYear: site.calendarYear || site.year || now.getFullYear(),
    invoiceDate: site.workDate,
    invoiceDateTimeIso: now.toISOString(),
    customerPrefix: normalizeCustomerPrefix(site.customerPrefix),
    customerName: site.customerName,
    customerLocation: site.location,
    customerContact: site.contactNumber || '',
    paymentMode: site.paymentMode,
    items: buildInvoiceLineItems(site),
    subtotalPaise,
    discountPaise,
    extraCharges,
    extraChargesPaise,
    totalPaise,
    paidPaise,
    duePaise,
    brandingSnapshot: extractBrandingSnapshot(branding),
    isDeleted: false,
    createdAt: now,
    updatedAt: now
  };
}

export function subscribeInvoices(
  callback: (invoices: InvoiceRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteInvoiceRepository();
  let active = true;

  const refresh = () => {
    repo
      .listInvoices()
      .then((records) => {
        if (active) callback(records);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load invoices.'));
        }
      });
  };

  refresh();
  invoiceListeners.add(refresh);

  return () => {
    active = false;
    invoiceListeners.delete(refresh);
  };
}

export function subscribeInvoicePayments(
  callback: (payments: InvoicePaymentRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteInvoiceRepository();
  let active = true;

  const refresh = () => {
    repo
      .listInvoicePayments()
      .then((records) => {
        if (active) callback(records);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load invoice payments.'));
        }
      });
  };

  refresh();
  paymentListeners.add(refresh);

  return () => {
    active = false;
    paymentListeners.delete(refresh);
  };
}

export async function recordPaymentForInvoice(
  input: CreateInvoicePaymentInput
): Promise<{ payment: InvoicePaymentRecord; invoice: InvoiceRecord }> {
  const repo = new SqliteInvoiceRepository();
  const result = await repo.recordInvoicePayment(input);
  notifyInvoiceListeners();
  return result;
}

export async function generateInvoiceForSite(
  site: SiteRecord,
  optionsOrKey?: string | CreateInvoiceForSiteOptions
): Promise<{
  invoiceId: string;
  invoiceNumber: string;
  invoice: InvoiceRecord;
}> {
  if (site.isDeleted || !site.isLatestValidVersion) {
    throw new Error('Only active latest-version site records can be billed.');
  }

  const lockKey = site.originalRecordId || site.id;
  if (inFlightInvoiceSiteIds.has(lockKey)) {
    throw new Error('Invoice generation for this site is already in progress. Please wait.');
  }

  const invoiceOptions: CreateInvoiceForSiteOptions | undefined =
    typeof optionsOrKey === 'object' && optionsOrKey !== null ? optionsOrKey : undefined;

  inFlightInvoiceSiteIds.add(lockKey);
  try {
    const repo = new SqliteInvoiceRepository();
    const created = await repo.createInvoiceForSite(site.id, invoiceOptions);
    notifyInvoiceListeners();

    return {
      invoiceId: created.invoiceId,
      invoiceNumber: created.invoiceNumber || cleanInvoiceBillNumberDisplay(site.billNumber),
      invoice: created
    };
  } finally {
    inFlightInvoiceSiteIds.delete(lockKey);
  }
}
