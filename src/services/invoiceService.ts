import { SqliteInvoiceRepository } from '../repositories';
import {
  BusinessBrandingConfig,
  BusinessBrandingData,
  InvoiceLineItem,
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
const inFlightInvoiceSiteIds = new Set<string>();

function notifyInvoiceListeners(): void {
  invoiceListeners.forEach((fn) => fn());
}

export function buildStableInvoiceId(site: Pick<SiteRecord, 'id' | 'originalRecordId'>): string {
  return buildStableInvoiceIdFromSiteId(site.originalRecordId || site.id);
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
  now: Date = new Date()
): InvoiceRecord {
  const invoiceNumber = cleanInvoiceBillNumberDisplay(site.billNumber || '');
  const stableSiteId = site.originalRecordId || site.id;
  const subtotalPaise = Number(site.billValuePaise) || 0;
  const discountPaise = Number(site.discountPaise) || 0;
  const totalPaise = Number(site.finalValuePaise) || 0;

  return {
    invoiceId: buildStableInvoiceId(site),
    invoiceNumber,
    customerId: site.customerId || undefined,
    stableSiteId,
    siteId: site.id,
    siteYear: site.calendarYear || site.year || now.getFullYear(),
    invoiceDate: site.workDate,
    invoiceDateTimeIso: now.toISOString(),
    customerName: site.customerName,
    customerLocation: site.location,
    customerContact: site.contactNumber || '',
    paymentMode: site.paymentMode,
    items: buildInvoiceLineItems(site),
    subtotalPaise,
    discountPaise,
    totalPaise,
    paidPaise: totalPaise,
    duePaise: 0,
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

export async function generateInvoiceForSite(
  site: SiteRecord,
  _idempotencyKeyOverride?: string
): Promise<{
  invoiceId: string;
  invoiceNumber: string;
  invoice: InvoiceRecord;
}> {
  if (!site.billNumber || !site.billNumber.trim()) {
    throw new Error('Physical bill-book number is required on the site record before generating an invoice.');
  }
  if (site.isDeleted || !site.isLatestValidVersion) {
    throw new Error('Only active latest-version site records can be billed.');
  }

  const lockKey = site.originalRecordId || site.id;
  if (inFlightInvoiceSiteIds.has(lockKey)) {
    throw new Error('Invoice generation for this site is already in progress. Please wait.');
  }

  inFlightInvoiceSiteIds.add(lockKey);
  try {
    const repo = new SqliteInvoiceRepository();
    const created = await repo.createInvoiceForSite(site.id);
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
