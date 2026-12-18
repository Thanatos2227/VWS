import type { DailyAccountsRecord, SiteRecord } from '../types/database';
import {
  verifyAndNotifyFileDownloaded,
  type PdfDownloadNotificationResult
} from '../utils/downloadNotification';
import { formatCustomerDisplayName } from '../utils/customerPrefix';
import { saveFileToDevice, type FileSaveResult } from '../utils/fileDownloader';
import {
  buildInvoiceLineItemsFromTanks,
  computeInvoiceRowTotalPaise,
  formatTankCapacityDisplay,
  formatTankMeasurementDisplay,
  resolveInvoiceItemDetailsType
} from '../utils/invoiceMath';
import {
  formatIsoDateToDisplayDDMMYYYY,
  formatIsoDateToFileSlugDDMMYYYY
} from '../utils/kolkataDate';
import { buildDailyLedgerExportSummary, validateDateRange } from '../utils/ledgerExport';
import { toRupees } from '../utils/money';

export interface DownloadCenterSiteExportRow {
  siteId: string;
  siteNumber: string;
  isoDate: string;
  dateDisplay: string;
  customerName: string;
  contactNumber: string;
  address: string;
  billBookNumber: string;
  tankType: string;
  qty: number;
  measurement: string;
  capacityLitres: number;
  capacityDisplay: string;
  ratePerTankPaise: number;
  ratePerTankRupees: number;
  rowTotalPaise: number;
  rowTotalRupees: number;
  isPrimarySiteRow: boolean;
  siteBillingTotalPaise: number | null;
  siteBillingTotalRupees: number | null;
  paymentMode: string;
  paidAmountPaise: number | null;
  paidAmountRupees: number | null;
  balanceDuePaise: number | null;
  balanceDueRupees: number | null;
}

export interface DownloadCenterSiteExportSummary {
  startDate: string;
  endDate: string;
  startDateDisplay: string;
  endDateDisplay: string;
  siteCount: number;
  rows: DownloadCenterSiteExportRow[];
  totalBillingPaise: number;
  totalBillingRupees: number;
  totalPaidPaise: number;
  totalPaidRupees: number;
  totalBalanceDuePaise: number;
  totalBalanceDueRupees: number;
}

export interface DownloadCenterAccountExportRow {
  isoDate: string;
  dateDisplay: string;
  transactionType: 'Income' | 'Official Expense' | 'Personal Expense';
  category: string;
  officialExpensePaise: number;
  officialExpenseRupees: number;
  personalExpensePaise: number;
  personalExpenseRupees: number;
  incomePaise: number;
  incomeRupees: number;
  description: string;
  paymentMode: string;
  amountPaise: number;
  amountRupees: number;
  sortOrder: number;
}

export interface DownloadCenterAccountExportSummary {
  startDate: string;
  endDate: string;
  startDateDisplay: string;
  endDateDisplay: string;
  rows: DownloadCenterAccountExportRow[];
  totalIncomePaise: number;
  totalOfficialExpensePaise: number;
  totalPersonalExpensePaise: number;
  totalExpensePaise: number;
  netBalancePaise: number;
  totalIncomeRupees: number;
  totalOfficialExpenseRupees: number;
  totalPersonalExpenseRupees: number;
  totalExpenseRupees: number;
  netBalanceRupees: number;
}

export function buildDownloadCenterFileName(
  kind: 'site' | 'account',
  ext: 'xlsx' | 'pdf',
  startDate: string,
  endDate: string
): string {
  validateDateRange(startDate, endDate);
  const startSlug = formatIsoDateToFileSlugDDMMYYYY(startDate);
  const endSlug = formatIsoDateToFileSlugDDMMYYYY(endDate);
  const prefix = kind === 'site' ? 'VWS_Site_Details' : 'VWS_Account_Details';
  return `${prefix}_${startSlug}_to_${endSlug}.${ext}`;
}

export function filterValidActiveSitesForRange(
  sites: SiteRecord[],
  startDate: string,
  endDate: string
): SiteRecord[] {
  validateDateRange(startDate, endDate);

  const deduped = new Map<string, SiteRecord>();
  for (const s of sites) {
    if (!s || s.isDeleted || !s.isLatestValidVersion || s.status === 'SUPERSEDED') continue;
    const workDate = String(s.workDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate)) continue;
    if (workDate < startDate || workDate > endDate) continue;
    const stableId = s.originalRecordId || s.id;
    const prev = deduped.get(stableId);
    if (!prev || (s.version || 0) >= (prev.version || 0)) {
      deduped.set(stableId, s);
    }
  }

  return Array.from(deduped.values()).sort((a, b) => {
    const cmp = a.workDate.localeCompare(b.workDate);
    if (cmp !== 0) return cmp;
    return (a.sequenceNumber || 0) - (b.sequenceNumber || 0);
  });
}

export function buildDownloadCenterSiteExportData(
  sites: SiteRecord[],
  startDate: string,
  endDate: string
): DownloadCenterSiteExportSummary {
  const activeSites = filterValidActiveSitesForRange(sites, startDate, endDate);
  const rows: DownloadCenterSiteExportRow[] = [];

  let totalBillingPaise = 0;
  let totalPaidPaise = 0;
  let totalBalanceDuePaise = 0;

  for (const site of activeSites) {
    const siteNoNum = site.sequenceNumber || site.siteNumber || 0;
    const siteNumber = siteNoNum > 0 ? `#${siteNoNum}` : '-';
    const dateDisplay = formatIsoDateToDisplayDDMMYYYY(site.workDate);
    const billBookNumber = site.billNumber?.trim() || '-';
    const address = site.location?.trim() || '-';
    const contactNumber = site.contactNumber?.trim() || '-';

    const grossPaise = Math.max(0, Math.round(Number(site.billValuePaise) || 0));
    const finalPaise = Math.max(0, Math.round(Number(site.finalValuePaise) || 0));
    const paidPaise = finalPaise;
    const duePaise = 0;

    totalBillingPaise += finalPaise;
    totalPaidPaise += paidPaise;
    totalBalanceDuePaise += duePaise;

    const lineItems = buildInvoiceLineItemsFromTanks(site.tanks || [], grossPaise);
    const items =
      lineItems.length > 0
        ? lineItems
        : [
            {
              tankIndex: 1,
              tankType: 'OHT' as const,
              description: 'Tank Cleaning',
              measurements: '',
              capacityLitres: 0,
              qty: Math.max(1, Number(site.totalTanks) || 1),
              ratePaise: grossPaise,
              amountPaise: grossPaise
            }
          ];

    items.forEach((item, idx) => {
      const isPrimary = idx === 0;
      const rowTotalPaise = computeInvoiceRowTotalPaise(item);
      const ratePaise = Math.round(Number(item.ratePaise) || 0);
      rows.push({
        siteId: site.originalRecordId || site.id,
        siteNumber,
        isoDate: site.workDate,
        dateDisplay,
        customerName: formatCustomerDisplayName(site.customerName, site.customerPrefix),
        contactNumber,
        address,
        billBookNumber,
        tankType: resolveInvoiceItemDetailsType(item),
        qty: Math.max(1, Number(item.qty) || 1),
        measurement: formatTankMeasurementDisplay(item.measurements),
        capacityLitres: Math.max(0, Number(item.capacityLitres) || 0),
        capacityDisplay: formatTankCapacityDisplay(item.capacityLitres),
        ratePerTankPaise: ratePaise,
        ratePerTankRupees: toRupees(ratePaise),
        rowTotalPaise,
        rowTotalRupees: toRupees(rowTotalPaise),
        isPrimarySiteRow: isPrimary,
        siteBillingTotalPaise: isPrimary ? finalPaise : null,
        siteBillingTotalRupees: isPrimary ? toRupees(finalPaise) : null,
        paymentMode: isPrimary ? site.paymentMode : '-',
        paidAmountPaise: isPrimary ? paidPaise : null,
        paidAmountRupees: isPrimary ? toRupees(paidPaise) : null,
        balanceDuePaise: isPrimary ? duePaise : null,
        balanceDueRupees: isPrimary ? toRupees(duePaise) : null
      });
    });
  }

  return {
    startDate,
    endDate,
    startDateDisplay: formatIsoDateToDisplayDDMMYYYY(startDate),
    endDateDisplay: formatIsoDateToDisplayDDMMYYYY(endDate),
    siteCount: activeSites.length,
    rows,
    totalBillingPaise,
    totalBillingRupees: toRupees(totalBillingPaise),
    totalPaidPaise,
    totalPaidRupees: toRupees(totalPaidPaise),
    totalBalanceDuePaise,
    totalBalanceDueRupees: toRupees(totalBalanceDuePaise)
  };
}

export function buildDownloadCenterAccountExportData(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string
): DownloadCenterAccountExportSummary {
  validateDateRange(startDate, endDate);

  const activeSites = filterValidActiveSitesForRange(sites, startDate, endDate);
  const ledgerSummary = buildDailyLedgerExportSummary(accounts, startDate, endDate);
  const rows: DownloadCenterAccountExportRow[] = [];

  let totalIncomePaise = 0;

  for (const site of activeSites) {
    const incomePaise = Math.max(0, Math.round(Number(site.finalValuePaise) || 0));
    totalIncomePaise += incomePaise;
    const billSuffix = site.billNumber?.trim() ? ` • Bill #${site.billNumber.trim()}` : '';
    rows.push({
      isoDate: site.workDate,
      dateDisplay: formatIsoDateToDisplayDDMMYYYY(site.workDate),
      transactionType: 'Income',
      category: 'Site Billing',
      officialExpensePaise: 0,
      officialExpenseRupees: 0,
      personalExpensePaise: 0,
      personalExpenseRupees: 0,
      incomePaise,
      incomeRupees: toRupees(incomePaise),
      description: `${site.customerName}${billSuffix}`,
      paymentMode: site.paymentMode,
      amountPaise: incomePaise,
      amountRupees: toRupees(incomePaise),
      sortOrder: 0
    });
  }

  for (const entry of ledgerSummary.allEntries) {
    const isOfficial = entry.classification === 'Official';
    const cleanPaise = Math.max(0, Math.round(Number(entry.amountPaise) || 0));
    const desc =
      entry.notes && entry.notes !== '-'
        ? `${entry.details} (${entry.notes})`
        : entry.details;

    rows.push({
      isoDate: entry.date,
      dateDisplay: formatIsoDateToDisplayDDMMYYYY(entry.date),
      transactionType: isOfficial ? 'Official Expense' : 'Personal Expense',
      category: entry.category,
      officialExpensePaise: isOfficial ? cleanPaise : 0,
      officialExpenseRupees: isOfficial ? toRupees(cleanPaise) : 0,
      personalExpensePaise: !isOfficial ? cleanPaise : 0,
      personalExpenseRupees: !isOfficial ? toRupees(cleanPaise) : 0,
      incomePaise: 0,
      incomeRupees: 0,
      description: desc,
      paymentMode: entry.paymentMode && entry.paymentMode !== 'N/A' ? entry.paymentMode : '-',
      amountPaise: cleanPaise,
      amountRupees: toRupees(cleanPaise),
      sortOrder: isOfficial ? 1 : 2
    });
  }

  rows.sort((a, b) => {
    const dateCmp = a.isoDate.localeCompare(b.isoDate);
    if (dateCmp !== 0) return dateCmp;
    return a.sortOrder - b.sortOrder;
  });

  const totalOfficialExpensePaise = ledgerSummary.totalOfficialPaise;
  const totalPersonalExpensePaise = ledgerSummary.totalPersonalPaise;
  const totalExpensePaise = totalOfficialExpensePaise + totalPersonalExpensePaise;
  const netBalancePaise = totalIncomePaise - totalExpensePaise;

  return {
    startDate,
    endDate,
    startDateDisplay: formatIsoDateToDisplayDDMMYYYY(startDate),
    endDateDisplay: formatIsoDateToDisplayDDMMYYYY(endDate),
    rows,
    totalIncomePaise,
    totalOfficialExpensePaise,
    totalPersonalExpensePaise,
    totalExpensePaise,
    netBalancePaise,
    totalIncomeRupees: toRupees(totalIncomePaise),
    totalOfficialExpenseRupees: toRupees(totalOfficialExpensePaise),
    totalPersonalExpenseRupees: toRupees(totalPersonalExpensePaise),
    totalExpenseRupees: toRupees(totalExpensePaise),
    netBalanceRupees: toRupees(netBalancePaise)
  };
}

let downloadCenterSeq = 0;

export async function saveDownloadCenterExportAndNotify(params: {
  fileName: string;
  blob: Blob;
  mimeType: string;
}): Promise<FileSaveResult & { notificationResult?: PdfDownloadNotificationResult }> {
  const result = await saveFileToDevice(params.fileName, params.blob, params.mimeType, {
    preventOverwrite: true
  });

  if (!result.success) {
    throw new Error(result.error || `Failed to save ${params.fileName}.`);
  }

  if (result.saveMethod === 'NATIVE_FILESYSTEM' && !result.fallbackFromNative) {
    const savedFileName = result.fileName || params.fileName;
    const downloadKey = `dc_${++downloadCenterSeq}_${Date.now()}_${savedFileName}`;
    const notificationResult = await verifyAndNotifyFileDownloaded({
      fileName: savedFileName,
      fileUri: result.path,
      mimeType: params.mimeType,
      title: 'Download Completed',
      body: `VWS file saved: ${savedFileName}`,
      downloadKey,
      requestPermission: true
    });
    if (!notificationResult.verified) {
      throw new Error(notificationResult.error || `Saved file "${savedFileName}" could not be verified on device.`);
    }
    return {
      ...result,
      notificationShown: notificationResult.notified,
      notificationPermissionDenied: notificationResult.permissionDenied,
      notificationResult
    };
  }

  return result;
}
