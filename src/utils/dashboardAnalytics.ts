import type {
  CustomerPrefix,
  CustomerRecord,
  DailyAccountsRecord,
  InvoicePaymentRecord,
  InvoiceRecord,
  SiteRecord
} from '../types/database';
import { formatCustomerDisplayName, normalizeCustomerPrefix } from './customerPrefix';
import {
  extractOfficialCategoryEntries,
  extractPersonalCategoryEntries
} from './expenseCategories';
import { toRupees } from './money';

export interface DashboardExpenseLineItem {
  id: string;
  description: string;
  amountPaise: number;
  amountRupees: number;
}

export interface SelectedDateActivityBreakdown {
  selectedDate: string;
  sites: SiteRecord[];
  officialExpenses: DashboardExpenseLineItem[];
  personalExpenses: DashboardExpenseLineItem[];
  officialTotalPaise: number;
  personalTotalPaise: number;
  officialTotalRupees: number;
  personalTotalRupees: number;
  siteBillTotalPaise: number;
  siteBillTotalRupees: number;
}

export type PaymentAllocationMode = 'INCREMENTAL' | 'INCLUDED_IN_SNAPSHOT';

export interface PaymentRecordInput {
  paymentId?: string;
  invoiceId?: string;
  stableSiteId?: string;
  siteId?: string;
  amountPaise: number;
  /**
   * Optional explicit ledger provenance relative to `InvoiceRecord.paidPaise` (cumulative snapshot):
   * - `'INCREMENTAL'`: verified post-snapshot installment not yet reflected in `InvoiceRecord.paidPaise`.
   * - `'INCLUDED_IN_SNAPSHOT'`: already included inside `InvoiceRecord.paidPaise`.
   * - omitted/`undefined`: fail-safe reconciliation prevents double-counting against non-zero `InvoiceRecord.paidPaise`.
   */
  allocation?: PaymentAllocationMode;
}

export type OutstandingDueStatus = 'UNPAID' | 'PARTIALLY_PAID';

export interface OutstandingPaymentDueItem {
  dueKey: string;
  invoiceId: string;
  hasGeneratedInvoice?: boolean;
  receiptNumber: string;
  siteId: string;
  stableSiteId: string;
  siteNumber?: number;
  siteYear: number;
  invoiceDate: string;
  customerId?: string;
  customerPrefix: CustomerPrefix;
  customerName: string;
  customerDisplayName: string;
  contactNumber: string;
  location: string;
  paymentMode: string;
  billTotalPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  billTotalRupees: number;
  paidRupees: number;
  outstandingRupees: number;
  status: OutstandingDueStatus;
  statusLabel: string;
}

export interface OutstandingCustomerPendingSummary {
  customerKey: string;
  customerId?: string;
  customerDisplayName: string;
  contactNumber: string;
  location: string;
  siteCount: number;
  totalBillPaise: number;
  totalPaidPaise: number;
  totalOutstandingPaise: number;
  totalBillRupees: number;
  totalPaidRupees: number;
  totalOutstandingRupees: number;
  items: OutstandingPaymentDueItem[];
}

export interface OutstandingPaymentDuesSummary {
  items: OutstandingPaymentDueItem[];
  customerSummaries: OutstandingCustomerPendingSummary[];
  customerCount: number;
  totalOutstandingPaise: number;
  totalBillPaise: number;
  totalPaidPaise: number;
  totalOutstandingRupees: number;
  unpaidCount: number;
  partiallyPaidCount: number;
}

function getLatestValidActiveSites(sites: SiteRecord[]): SiteRecord[] {
  const byStableId = new Map<string, SiteRecord>();
  for (const s of sites) {
    if (!s || s.isDeleted || !s.isLatestValidVersion || s.status === 'SUPERSEDED') {
      continue;
    }
    const stableId = s.originalRecordId || s.id;
    const prev = byStableId.get(stableId);
    if (!prev || (s.version || 0) >= (prev.version || 0)) {
      byStableId.set(stableId, s);
    }
  }
  return Array.from(byStableId.values());
}

/**
 * Computes site entries + Official & Personal expense breakdowns for one authoritative Kolkata `YYYY-MM-DD` date.
 */
export function buildSelectedDateActivity(params: {
  selectedDate: string;
  sites: SiteRecord[];
  accounts: DailyAccountsRecord[];
}): SelectedDateActivityBreakdown {
  const { selectedDate, sites, accounts } = params;
  const activeSites = getLatestValidActiveSites(sites).filter(
    (s) => s.workDate === selectedDate
  );
  activeSites.sort((a, b) => (a.sequenceNumber || 0) - (b.sequenceNumber || 0));

  const siteBillTotalPaise = activeSites.reduce(
    (sum, s) => sum + Math.max(0, Math.round(Number(s.finalValuePaise) || 0)),
    0
  );

  // Deduplicate accounts by entryDate preserving highest revision
  let dayAccount: DailyAccountsRecord | null = null;
  for (const acc of accounts) {
    if (!acc || acc.isDeleted || acc.entryDate !== selectedDate) continue;
    if (!dayAccount || (acc.revisionsCount || 0) >= (dayAccount.revisionsCount || 0)) {
      dayAccount = acc;
    }
  }

  const officialExpenses: DashboardExpenseLineItem[] = [];
  const personalExpenses: DashboardExpenseLineItem[] = [];
  let officialTotalPaise = 0;
  let personalTotalPaise = 0;

  if (dayAccount?.official) {
    const off = dayAccount.official;
    for (const entry of extractOfficialCategoryEntries(off)) {
      if (entry.amountPaise > 0) {
        officialExpenses.push({
          id: entry.id,
          description: entry.categoryName,
          amountPaise: entry.amountPaise,
          amountRupees: toRupees(entry.amountPaise)
        });
      }
    }

    if (Array.isArray(off.salaryEntries) && off.salaryEntries.length > 0) {
      off.salaryEntries.forEach((sal, idx) => {
        const amt = Math.max(0, Math.round(Number(sal.amountPaise) || 0));
        if (amt > 0) {
          officialExpenses.push({
            id: `off_sal_${idx + 1}`,
            description: sal.staffName?.trim()
              ? `Staff Salary (${sal.staffName.trim()})`
              : 'Staff Salary',
            amountPaise: amt,
            amountRupees: toRupees(amt)
          });
        }
      });
    } else if (Number(off.staffSalaryPaise) > 0) {
      const amt = Math.round(Number(off.staffSalaryPaise));
      officialExpenses.push({
        id: 'off_sal_combined',
        description: 'Staff Monthly Salary',
        amountPaise: amt,
        amountRupees: toRupees(amt)
      });
    }

    if (Number(off.staffAttendanceExpensePaise) > 0) {
      const amt = Math.round(Number(off.staffAttendanceExpensePaise));
      officialExpenses.push({
        id: 'off_attendance',
        description: 'Staff Attendance Expense',
        amountPaise: amt,
        amountRupees: toRupees(amt)
      });
    }

    officialTotalPaise =
      typeof off.totalOfficialPaise === 'number' && Number.isFinite(off.totalOfficialPaise)
        ? Math.max(0, Math.round(off.totalOfficialPaise))
        : officialExpenses.reduce((sum, item) => sum + item.amountPaise, 0);
  }

  if (dayAccount?.personal) {
    const pers = dayAccount.personal;
    for (const entry of extractPersonalCategoryEntries(pers)) {
      if (entry.amountPaise > 0) {
        personalExpenses.push({
          id: entry.id,
          description: entry.categoryName,
          amountPaise: entry.amountPaise,
          amountRupees: toRupees(entry.amountPaise)
        });
      }
    }

    personalTotalPaise =
      typeof pers.totalPersonalPaise === 'number' && Number.isFinite(pers.totalPersonalPaise)
        ? Math.max(0, Math.round(pers.totalPersonalPaise))
        : personalExpenses.reduce((sum, item) => sum + item.amountPaise, 0);
  }

  return {
    selectedDate,
    sites: activeSites,
    officialExpenses,
    personalExpenses,
    officialTotalPaise,
    personalTotalPaise,
    officialTotalRupees: toRupees(officialTotalPaise),
    personalTotalRupees: toRupees(personalTotalPaise),
    siteBillTotalPaise,
    siteBillTotalRupees: toRupees(siteBillTotalPaise)
  };
}

/**
 * Derives authoritative outstanding customer payment dues exclusively from non-deleted invoices,
 * optional payment records, and active latest-version sites — excluding settled/superseded/deleted records.
 */
export function buildOutstandingPaymentDues(params: {
  sites?: SiteRecord[];
  deletedSites?: SiteRecord[];
  invoices: InvoiceRecord[];
  customers?: CustomerRecord[];
  payments?: PaymentRecordInput[];
}): OutstandingPaymentDuesSummary {
  const sites = params.sites || [];
  const deletedSites = params.deletedSites || [];
  const customers = params.customers || [];
  const payments = params.payments || [];

  const customerMap = new Map<string, CustomerRecord>();
  for (const c of customers) {
    if (c && c.customerId && !c.isDeleted) {
      customerMap.set(c.customerId, c);
    }
  }

  // Collect all explicitly deleted site IDs first (both Recycle Bin pool and any deleted records in `sites`)
  const explicitDeletedSiteIds = new Set<string>();
  const siteIdToStableId = new Map<string, string>();
  for (const ds of deletedSites) {
    if (!ds) continue;
    const stableId = ds.originalRecordId || ds.id;
    explicitDeletedSiteIds.add(stableId);
    explicitDeletedSiteIds.add(ds.id);
    siteIdToStableId.set(ds.id, stableId);
    siteIdToStableId.set(stableId, stableId);
  }
  for (const s of sites) {
    if (!s) continue;
    const stableId = s.originalRecordId || s.id;
    siteIdToStableId.set(s.id, stableId);
    siteIdToStableId.set(stableId, stableId);
    if (s.isDeleted) {
      explicitDeletedSiteIds.add(stableId);
      explicitDeletedSiteIds.add(s.id);
    }
  }

  // Track which site chains exist so deleted/all-superseded sites are excluded reliably
  const allSiteIdsSeen = new Set<string>(explicitDeletedSiteIds);
  const activeSiteByStableId = new Map<string, SiteRecord>();
  for (const s of sites) {
    if (!s) continue;
    const stableId = s.originalRecordId || s.id;
    allSiteIdsSeen.add(stableId);
    allSiteIdsSeen.add(s.id);
    if (
      !s.isDeleted &&
      !explicitDeletedSiteIds.has(stableId) &&
      !explicitDeletedSiteIds.has(s.id) &&
      s.isLatestValidVersion &&
      s.status === 'ACTIVE'
    ) {
      const prev = activeSiteByStableId.get(stableId);
      if (!prev || (s.version || 0) >= (prev.version || 0)) {
        activeSiteByStableId.set(stableId, s);
      }
    }
  }

  // Deduplicate invoices by invoiceId first, then group by canonical stableSiteId
  const uniqueInvoicesById = new Map<string, InvoiceRecord>();
  const invoiceIdToStableSite = new Map<string, string>();
  for (const inv of params.invoices) {
    if (!inv || inv.isDeleted) continue;
    uniqueInvoicesById.set(inv.invoiceId, inv);
  }

  const invoicesByStableSite = new Map<string, InvoiceRecord[]>();
  for (const inv of uniqueInvoicesById.values()) {
    const resolvedStableId =
      inv.stableSiteId || siteIdToStableId.get(inv.siteId) || inv.siteId || inv.invoiceId;
    invoiceIdToStableSite.set(inv.invoiceId, resolvedStableId);
    if (inv.siteId) {
      invoiceIdToStableSite.set(inv.siteId, resolvedStableId);
    }

    // Exclude invoices linked to any soft-deleted site or purely superseded/non-active site chain
    if (
      explicitDeletedSiteIds.has(resolvedStableId) ||
      (inv.siteId && explicitDeletedSiteIds.has(inv.siteId))
    ) {
      continue;
    }
    if (allSiteIdsSeen.has(resolvedStableId) && !activeSiteByStableId.has(resolvedStableId)) {
      continue;
    }
    const list = invoicesByStableSite.get(resolvedStableId) || [];
    list.push(inv);
    invoicesByStableSite.set(resolvedStableId, list);
  }

  // Deduplicate payments strictly by non-empty paymentId (preserving distinct entries with missing IDs),
  // reject malformed/non-positive amounts, and separate verified incremental vs unverified/snapshot-included entries.
  const seenPaymentIds = new Set<string>();
  const incrementalPaymentsBySite = new Map<string, number>();
  const includedSnapshotPaymentsBySite = new Map<string, number>();
  const untaggedExternalPaymentsBySite = new Map<string, number>();

  for (const pay of payments) {
    if (!pay) continue;
    if (typeof pay.amountPaise !== 'number' || !Number.isFinite(pay.amountPaise) || pay.amountPaise <= 0) {
      continue;
    }
    const amt = Math.round(pay.amountPaise);
    if (amt <= 0) continue;

    const cleanPayId = typeof pay.paymentId === 'string' ? pay.paymentId.trim() : '';
    if (cleanPayId) {
      if (seenPaymentIds.has(cleanPayId)) continue;
      seenPaymentIds.add(cleanPayId);
    }

    const targetStableSiteId =
      (pay.stableSiteId && (siteIdToStableId.get(pay.stableSiteId) || pay.stableSiteId)) ||
      (pay.siteId &&
        (siteIdToStableId.get(pay.siteId) ||
          invoiceIdToStableSite.get(pay.siteId) ||
          pay.siteId)) ||
      (pay.invoiceId && invoiceIdToStableSite.get(pay.invoiceId)) ||
      pay.invoiceId;
    if (!targetStableSiteId) continue;

    if (pay.allocation === 'INCREMENTAL') {
      incrementalPaymentsBySite.set(
        targetStableSiteId,
        (incrementalPaymentsBySite.get(targetStableSiteId) || 0) + amt
      );
    } else if (pay.allocation === 'INCLUDED_IN_SNAPSHOT') {
      includedSnapshotPaymentsBySite.set(
        targetStableSiteId,
        (includedSnapshotPaymentsBySite.get(targetStableSiteId) || 0) + amt
      );
    } else {
      untaggedExternalPaymentsBySite.set(
        targetStableSiteId,
        (untaggedExternalPaymentsBySite.get(targetStableSiteId) || 0) + amt
      );
    }
  }

  const items: OutstandingPaymentDueItem[] = [];
  let totalOutstandingPaise = 0;
  let totalBillPaise = 0;
  let totalPaidPaise = 0;
  let unpaidCount = 0;
  let partiallyPaidCount = 0;

  for (const [stableSiteId, siteInvoices] of invoicesByStableSite.entries()) {
    const primaryInv = [...siteInvoices].sort((a, b) =>
      String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))
    )[0];
    const linkedSite = activeSiteByStableId.get(stableSiteId);
    const linkedCustId = primaryInv.customerId || linkedSite?.customerId;
    const masterCust = linkedCustId ? customerMap.get(linkedCustId) : undefined;

    // Issued invoice's snapshotted totalPaise is authoritative for already-issued Service Bills;
    // subsequent site corrections do not silently rewrite the issued invoice's financial obligation.
    const rawBillPaise = Number(primaryInv.totalPaise);
    if (!Number.isFinite(rawBillPaise) || rawBillPaise <= 0) continue;
    const billTotalPaise = Math.round(rawBillPaise);

    // InvoiceRecord.paidPaise is a cumulative snapshot; take the single authoritative latest snapshot value.
    const rawSnapshotPaid = Number(primaryInv.paidPaise);
    const snapshotPaidPaise =
      Number.isFinite(rawSnapshotPaid) && rawSnapshotPaid > 0 ? Math.round(rawSnapshotPaid) : 0;

    const verifiedIncrementalPaise = incrementalPaymentsBySite.get(stableSiteId) || 0;
    const untaggedExternalPaise = untaggedExternalPaymentsBySite.get(stableSiteId) || 0;
    const includedSnapshotPaise = includedSnapshotPaymentsBySite.get(stableSiteId) || 0;

    // Fail-safe reconciliation:
    // - Verified INCREMENTAL payments are guaranteed disjoint and add cleanly onto the snapshot.
    // - INCLUDED_IN_SNAPSHOT / untagged payments are never stacked additively onto a non-zero invoice snapshot
    //   when overlap cannot be ruled out, preventing double-counting collected payments or understating dues.
    const externalEnvelopePaise = Math.max(untaggedExternalPaise, includedSnapshotPaise);
    const baseCollectedPaise =
      snapshotPaidPaise === 0
        ? untaggedExternalPaise
        : Math.max(snapshotPaidPaise, externalEnvelopePaise);

    const paidPaise = Math.min(billTotalPaise, baseCollectedPaise + verifiedIncrementalPaise);
    const outstandingPaise = Math.max(0, billTotalPaise - paidPaise);
    if (outstandingPaise <= 0) {
      // Fully settled (and bounded overpayment) records are excluded cleanly
      continue;
    }

    const status: OutstandingDueStatus = paidPaise > 0 ? 'PARTIALLY_PAID' : 'UNPAID';
    const statusLabel = status === 'PARTIALLY_PAID' ? 'Partially Paid' : 'Unpaid';

    const customerPrefix = normalizeCustomerPrefix(
      masterCust?.customerPrefix ?? linkedSite?.customerPrefix ?? primaryInv.customerPrefix
    );
    const customerName =
      masterCust?.customerName || linkedSite?.customerName || primaryInv.customerName;
    const contactNumber =
      masterCust?.contactNumber || linkedSite?.contactNumber || primaryInv.customerContact || '';
    const location =
      linkedSite?.location || masterCust?.primaryLocation || primaryInv.customerLocation || '';
    const customerDisplayName = formatCustomerDisplayName(customerName, customerPrefix);

    totalOutstandingPaise += outstandingPaise;
    totalBillPaise += billTotalPaise;
    totalPaidPaise += paidPaise;
    if (status === 'PARTIALLY_PAID') {
      partiallyPaidCount += 1;
    } else {
      unpaidCount += 1;
    }

    items.push({
      dueKey: `due_${stableSiteId}`,
      invoiceId: primaryInv.invoiceId,
      hasGeneratedInvoice: true,
      receiptNumber: primaryInv.invoiceNumber || '',
      siteId: linkedSite?.id || primaryInv.siteId,
      stableSiteId,
      siteNumber: linkedSite?.siteNumber ?? linkedSite?.sequenceNumber,
      siteYear: primaryInv.siteYear || linkedSite?.calendarYear || linkedSite?.year || 2026,
      invoiceDate: primaryInv.invoiceDate || linkedSite?.workDate || '',
      customerId: linkedCustId,
      customerPrefix,
      customerName,
      customerDisplayName,
      contactNumber,
      location,
      paymentMode: primaryInv.paymentMode || linkedSite?.paymentMode || 'GPay',
      billTotalPaise,
      paidPaise,
      outstandingPaise,
      billTotalRupees: toRupees(billTotalPaise),
      paidRupees: toRupees(paidPaise),
      outstandingRupees: toRupees(outstandingPaise),
      status,
      statusLabel
    });
  }

  // Also include active saved sites with Partial / Zero payment prior to Service Bill generation
  for (const [stableSiteId, site] of activeSiteByStableId.entries()) {
    if (invoicesByStableSite.has(stableSiteId)) continue;
    if (site.initialPaidPaise === undefined || site.initialPaidPaise === null) continue;
    const billTotalPaise = Math.max(0, Math.round(Number(site.finalValuePaise) || 0));
    if (billTotalPaise <= 0) continue;

    const snapshotPaidPaise = Math.max(0, Math.round(Number(site.initialPaidPaise) || 0));
    const verifiedIncrementalPaise = incrementalPaymentsBySite.get(stableSiteId) || 0;
    const includedSnapshotPaise = includedSnapshotPaymentsBySite.get(stableSiteId) || 0;
    const untaggedExternalPaise = untaggedExternalPaymentsBySite.get(stableSiteId) || 0;
    const externalEnvelopePaise = Math.max(untaggedExternalPaise, includedSnapshotPaise);
    const baseCollectedPaise =
      snapshotPaidPaise === 0
        ? untaggedExternalPaise
        : Math.max(snapshotPaidPaise, externalEnvelopePaise);
    const paidPaise = Math.min(billTotalPaise, baseCollectedPaise + verifiedIncrementalPaise);
    const outstandingPaise = Math.max(0, billTotalPaise - paidPaise);
    if (outstandingPaise <= 0) continue;

    const status: OutstandingDueStatus = paidPaise > 0 ? 'PARTIALLY_PAID' : 'UNPAID';
    const statusLabel = status === 'PARTIALLY_PAID' ? 'Partially Paid' : 'Unpaid';
    const linkedCustId = site.customerId;
    const masterCust = linkedCustId ? customerMap.get(linkedCustId) : undefined;
    const customerPrefix = normalizeCustomerPrefix(
      masterCust?.customerPrefix ?? site.customerPrefix
    );
    const customerName = masterCust?.customerName || site.customerName;
    const contactNumber = masterCust?.contactNumber || site.contactNumber || '';
    const location = site.location || masterCust?.primaryLocation || '';
    const customerDisplayName = formatCustomerDisplayName(customerName, customerPrefix);

    totalOutstandingPaise += outstandingPaise;
    totalBillPaise += billTotalPaise;
    totalPaidPaise += paidPaise;
    if (status === 'PARTIALLY_PAID') {
      partiallyPaidCount += 1;
    } else {
      unpaidCount += 1;
    }

    items.push({
      dueKey: `due_${stableSiteId}`,
      invoiceId: '',
      hasGeneratedInvoice: false,
      receiptNumber: site.billNumber || '',
      siteId: site.id,
      stableSiteId,
      siteNumber: site.siteNumber ?? site.sequenceNumber,
      siteYear: site.calendarYear || site.year || 2026,
      invoiceDate: site.workDate || '',
      customerId: linkedCustId,
      customerPrefix,
      customerName,
      customerDisplayName,
      contactNumber,
      location,
      paymentMode: site.paymentMode || 'GPay',
      billTotalPaise,
      paidPaise,
      outstandingPaise,
      billTotalRupees: toRupees(billTotalPaise),
      paidRupees: toRupees(paidPaise),
      outstandingRupees: toRupees(outstandingPaise),
      status,
      statusLabel
    });
  }

  items.sort((a, b) => {
    if (a.invoiceDate !== b.invoiceDate) {
      return b.invoiceDate.localeCompare(a.invoiceDate);
    }
    return b.outstandingPaise - a.outstandingPaise;
  });

  const customerGroups = new Map<string, OutstandingCustomerPendingSummary>();
  for (const item of items) {
    const customerKey =
      item.customerId?.trim() ||
      `${item.customerDisplayName.toLowerCase()}::${item.contactNumber.trim()}`;
    const existing = customerGroups.get(customerKey);
    if (!existing) {
      customerGroups.set(customerKey, {
        customerKey,
        customerId: item.customerId,
        customerDisplayName: item.customerDisplayName,
        contactNumber: item.contactNumber,
        location: item.location,
        siteCount: 1,
        totalBillPaise: item.billTotalPaise,
        totalPaidPaise: item.paidPaise,
        totalOutstandingPaise: item.outstandingPaise,
        totalBillRupees: toRupees(item.billTotalPaise),
        totalPaidRupees: toRupees(item.paidPaise),
        totalOutstandingRupees: toRupees(item.outstandingPaise),
        items: [item]
      });
    } else {
      existing.siteCount += 1;
      existing.totalBillPaise += item.billTotalPaise;
      existing.totalPaidPaise += item.paidPaise;
      existing.totalOutstandingPaise += item.outstandingPaise;
      existing.totalBillRupees = toRupees(existing.totalBillPaise);
      existing.totalPaidRupees = toRupees(existing.totalPaidPaise);
      existing.totalOutstandingRupees = toRupees(existing.totalOutstandingPaise);
      existing.items.push(item);
    }
  }

  const customerSummaries = Array.from(customerGroups.values()).sort(
    (a, b) => b.totalOutstandingPaise - a.totalOutstandingPaise
  );

  return {
    items,
    customerSummaries,
    customerCount: customerSummaries.length,
    totalOutstandingPaise,
    totalBillPaise,
    totalPaidPaise,
    totalOutstandingRupees: toRupees(totalOutstandingPaise),
    unpaidCount,
    partiallyPaidCount
  };
}

/**
 * Deduplicates combined invoice + unbilled-site payment transactions so prior
 * unbilled payments migrated onto an invoice (`pay_from_<id>`) are never counted twice.
 */
export function deduplicatePaymentHistory(payments: InvoicePaymentRecord[]): InvoicePaymentRecord[] {
  const active = payments.filter((p) => p && !p.isDeleted);
  const migratedOriginalIds = new Set<string>();
  for (const p of active) {
    if (p.paymentId.startsWith('pay_from_')) {
      migratedOriginalIds.add(p.paymentId.slice('pay_from_'.length));
    }
  }
  const seenIds = new Set<string>();
  const deduped: InvoicePaymentRecord[] = [];
  for (const p of active) {
    if (migratedOriginalIds.has(p.paymentId)) continue;
    if (seenIds.has(p.paymentId)) continue;
    seenIds.add(p.paymentId);
    deduped.push(p);
  }
  return deduped;
}
