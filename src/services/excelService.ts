
import ExcelJS from 'exceljs';
import { SiteRecord, DailyAccountsRecord, BusinessBrandingConfig } from '../types/database';
import { formatIndianRupees, toRupees } from '../utils/money';
import {
  buildDailyLedgerExportSummary,
  filterDailyAccountsByDateRange,
  validateDateRange
} from '../utils/ledgerExport';
import {
  FileSaveResult,
  SaveFileOptions,
  saveFileToDevice
} from '../utils/fileDownloader';
import { DEFAULT_BUSINESS_BRANDING } from './brandingService';
import {
  buildDownloadCenterAccountExportData,
  buildDownloadCenterFileName,
  buildDownloadCenterSiteExportData,
  saveDownloadCenterExportAndNotify
} from './downloadCenterService';
import { formatCustomerDisplayName } from '../utils/customerPrefix';
import { formatIsoDateToDisplayDDMMYYYY } from '../utils/kolkataDate';
import type { PdfDownloadNotificationResult } from '../utils/downloadNotification';

export { validateDateRange };

export interface ExcelExportData {
  calendarYears: number[];
  sitesByYear: Record<number, SiteRecord[]>;
  accountsByYear: Record<number, DailyAccountsRecord[]>;
}

function getRecordCalendarYear(workDate: string | undefined, explicitYear?: number): number | null {
  if (typeof workDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(workDate)) {
    return Number(workDate.slice(0, 4));
  }
  return typeof explicitYear === 'number' && Number.isFinite(explicitYear) ? explicitYear : null;
}

export async function buildMasterWorkbook(data: ExcelExportData): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Vetri Water Solutions';
  workbook.lastModifiedBy = 'Vetri Water Solutions Owner Portal';
  workbook.created = new Date();
  workbook.modified = new Date();

  const uniqueYears = Array.from(
    new Set(data.calendarYears.filter((y) => Number.isInteger(y) && y >= 2000 && y <= 2100))
  ).sort((a, b) => b - a);

  for (const year of uniqueYears) {
    const sites = data.sitesByYear[year] || [];
    const accounts = data.accountsByYear[year] || [];

    buildSiteDetailsSheet(workbook, year, sites);

    buildAccountsSheet(workbook, year, accounts);
  }

  return workbook;
}

function buildSiteDetailsSheet(
  workbook: ExcelJS.Workbook,
  year: number,
  sites: SiteRecord[]
): void {
  const sheetName = `${year} - Site Details`;
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 2 }]
  });

  sheet.mergeCells('A1:Q1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = `VETRI WATER SOLUTIONS — CUSTOMER SITES & BILLING LEDGER (${year})`;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 30;

  const headers = [
    'S.No', 'Date', 'Customer Name', 'Location', 'Contact Number',
    'Google Maps Location', 'Total Tanks', 'Tank Types', 'Measurements (L*B*H ft)',
    'Capacities (L)', 'Bill Value (₹)', 'Final Value (₹)',
    'Bill No.', 'Payment Mode', 'Record Status'
  ];
  const headerRow = sheet.getRow(2);
  headerRow.values = headers;
  headerRow.height = 24;
  headerRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0369A1' } };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };
  });

  // Strict Jan-Dec calendar-year filter, duplicate elimination, and entered-order preservation
  const dedupedWithIndex: Array<{ site: SiteRecord; origIdx: number }> = [];
  const seenKeys = new Set<string>();
  sites.forEach((s, origIdx) => {
    if (!s || !s.id) return;
    const recordYear = getRecordCalendarYear(s.workDate, s.calendarYear ?? s.year);
    if (recordYear !== year) return;
    const key = `${s.id}::v${s.version ?? 1}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    dedupedWithIndex.push({ site: s, origIdx });
  });

  const sortedSites = dedupedWithIndex
    .sort((a, b) => {
      const dComp = String(a.site.workDate || '').localeCompare(String(b.site.workDate || ''));
      if (dComp !== 0) return dComp;
      const seqDiff = Number(a.site.sequenceNumber || 0) - Number(b.site.sequenceNumber || 0);
      if (seqDiff !== 0) return seqDiff;
      const verDiff = Number(a.site.version || 1) - Number(b.site.version || 1);
      if (verDiff !== 0) return verDiff;
      return a.origIdx - b.origIdx;
    })
    .map((entry) => entry.site);

  let currentRow = 3;
  let activeBillPaiseSum = 0;
  let activeFinalPaiseSum = 0;

  for (let i = 0; i < sortedSites.length; i++) {
    const s = sortedSites[i];
    const isSuperseded = s.status === 'SUPERSEDED' || !s.isLatestValidVersion;
    const isDeleted = Boolean(s.isDeleted);
    const tanksList = Array.isArray(s.tanks) ? s.tanks : [];

    const tankTypesStr = tanksList.map((t) => String(t.tankType || 'OHT')).join('\n') || '-';
    const dimsStr =
      tanksList
        .map((t) =>
          Number(t.length) > 0 && Number(t.breadth) > 0 && Number(t.height) > 0
            ? `${t.length}x${t.breadth}x${t.height} ft`
            : t.measurementMode === 'SINTEX' || String(t.tankType || '').toLowerCase() === 'sintex'
              ? 'Sintex'
              : '-'
        )
        .join('\n') || '-';
    const capStr =
      tanksList.map((t) => `${Number(t.capacityLitres || 0).toLocaleString('en-IN')} L`).join('\n') || '0 L';

    const billPaise = Number.isFinite(s.billValuePaise) ? Math.round(s.billValuePaise) : 0;
    const discountPaise = Number.isFinite(s.discountPaise) ? Math.round(s.discountPaise) : 0;
    const extraChargesPaise = Number.isFinite(s.extraChargesPaise) ? Math.round(Number(s.extraChargesPaise)) : 0;
    const finalPaise = Number.isFinite(s.finalValuePaise)
      ? Math.round(s.finalValuePaise)
      : billPaise - discountPaise + extraChargesPaise;

    const billRupees = toRupees(billPaise);
    const finalRupees = toRupees(finalPaise);

    if (!isSuperseded && !isDeleted) {
      activeBillPaiseSum += billPaise;
      activeFinalPaiseSum += finalPaise;
    }

    let statusDisplay = `v${s.version}`;
    if (isDeleted) {
      statusDisplay += ' (Deleted)';
    } else if (isSuperseded) {
      statusDisplay += ' (Superseded)';
    } else if (s.version > 1) {
      statusDisplay += ' (Corrected)';
    } else {
      statusDisplay += ' (Active)';
    }

    const mapsUrlStr =
      typeof s.googleLocation === 'string'
        ? s.googleLocation || '-'
        : s.googleLocation?.mapsUrl || '-';

    const row = sheet.getRow(currentRow);
    row.values = [
      s.siteNumber || s.sequenceNumber || i + 1,
      s.workDate || '',
      formatCustomerDisplayName(s.customerName, s.customerPrefix) || '',
      s.location || '',
      s.contactNumber || '-',
      mapsUrlStr,
      s.totalTanks ?? tanksList.length,
      tankTypesStr,
      dimsStr,
      capStr,
      billRupees,
      finalRupees,
      s.billNumber || '-',
      s.paymentMode,
      statusDisplay
    ];

    [11, 12].forEach((colIdx) => {
      const cell = row.getCell(colIdx);
      cell.numFmt = '₹ #,##0.00';
    });

    row.alignment = { vertical: 'middle', wrapText: true };
    row.font = { name: 'Calibri', size: 11 };
    row.height = Math.max(22, Math.max(1, tanksList.length) * 18);

    if (isSuperseded || isDeleted) {
      row.eachCell((cell, colNum) => {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        if ([11, 12].includes(colNum)) {
          cell.font = { name: 'Calibri', size: 11, strike: true, color: { argb: 'FF64748B' } };
        } else {
          cell.font = { name: 'Calibri', size: 11, color: { argb: 'FF64748B' } };
        }
      });
    }

    currentRow++;
  }

  if (sortedSites.length > 0) {
    const summaryRow = sheet.getRow(currentRow);
    summaryRow.values = [
      'TOTAL', '', '', '', '', '', '', '', '', '',
      { formula: `SUMIF(O3:O${currentRow - 1}, "*Active*", K3:K${currentRow - 1}) + SUMIF(O3:O${currentRow - 1}, "*Corrected*", K3:K${currentRow - 1})`, result: toRupees(activeBillPaiseSum) },
      { formula: `SUMIF(O3:O${currentRow - 1}, "*Active*", L3:L${currentRow - 1}) + SUMIF(O3:O${currentRow - 1}, "*Corrected*", L3:L${currentRow - 1})`, result: toRupees(activeFinalPaiseSum) },
      '', '', ''
    ];

    summaryRow.font = { name: 'Calibri', size: 11, bold: true };
    summaryRow.height = 24;
    [11, 12].forEach((colIdx) => {
      const cell = summaryRow.getCell(colIdx);
      cell.numFmt = '₹ #,##0.00';
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    });
  }

  sheet.columns = [
    { width: 8 },
    { width: 12 },
    { width: 22 },
    { width: 20 },
    { width: 16 },
    { width: 24 },
    { width: 10 },
    { width: 12 },
    { width: 20 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
    { width: 14 },
    { width: 18 }
  ];
}

function buildAccountsSheet(
  workbook: ExcelJS.Workbook,
  year: number,
  accounts: DailyAccountsRecord[]
): void {
  const sheetName = `${year} - Accounts`;
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 2 }]
  });

  sheet.mergeCells('A1:H1');
  const offHeader = sheet.getCell('A1');
  offHeader.value = `OFFICIAL EXPENSES (${year})`;
  offHeader.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
  offHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
  offHeader.alignment = { vertical: 'middle', horizontal: 'center' };

  sheet.getCell('I1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };

  sheet.mergeCells('J1:O1');
  const persHeader = sheet.getCell('J1');
  persHeader.value = `PERSONAL EXPENSES (${year})`;
  persHeader.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
  persHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D9488' } };
  persHeader.alignment = { vertical: 'middle', horizontal: 'center' };

  const grandHeader = sheet.getCell('P1');
  grandHeader.value = 'GRAND TOTAL';
  grandHeader.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFFFFFFF' } };
  grandHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  grandHeader.alignment = { vertical: 'middle', horizontal: 'center' };

  const detailsHeader = sheet.getCell('Q1');
  detailsHeader.value = 'SALARY & NOTES';
  detailsHeader.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  detailsHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
  detailsHeader.alignment = { vertical: 'middle', horizontal: 'center' };

  sheet.mergeCells('R1:S1');
  const customHeader = sheet.getCell('R1');
  customHeader.value = 'CUSTOM CATEGORIES';
  customHeader.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  customHeader.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0369A1' } };
  customHeader.alignment = { vertical: 'middle', horizontal: 'center' };

  sheet.getRow(1).height = 28;

  const subHeaders = [
    'Date', 'Refreshment (₹)', 'Transport (₹)', 'Spares/HO (₹)', 'Staff Count',
    'Attendance (Wages+Tea+Bata) (₹)', 'Staff Salary (₹)', 'Total Official (₹)',
    '',
    'Transport (₹)', 'Refreshment (₹)', 'Groceries/Veg/Milk (₹)',
    'Lunch/Dinner (₹)', 'Other (₹)', 'Total Personal (₹)',
    'Daily Grand Total (₹)',
    'Staff Salary Breakdown & Notes',
    'Custom Official (₹)',
    'Custom Personal (₹)'
  ];

  const subRow = sheet.getRow(2);
  subRow.values = subHeaders;
  subRow.height = 24;
  subRow.font = { name: 'Calibri', size: 10, bold: true };
  subRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  subRow.eachCell((cell, colNum) => {
    if (colNum <= 8 || colNum === 18) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } };
    } else if ((colNum >= 10 && colNum <= 15) || colNum === 19) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFCCFBF1' } };
    } else if (colNum === 16) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    } else if (colNum === 17) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    }
  });

  // Strict Jan-Dec calendar-year filter, exclude deleted accounts, deduplicate by entryDate
  const dedupedAccounts = new Map<string, DailyAccountsRecord>();
  for (const acc of accounts) {
    if (!acc || acc.isDeleted || !acc.entryDate) continue;
    const recordYear = getRecordCalendarYear(acc.entryDate, acc.calendarYear ?? acc.year);
    if (recordYear !== year) continue;
    dedupedAccounts.set(acc.entryDate, acc);
  }

  const sortedAccounts = Array.from(dedupedAccounts.values()).sort((a, b) =>
    a.entryDate.localeCompare(b.entryDate)
  );

  let currentRow = 3;
  let sumOffRefPaise = 0;
  let sumOffTransPaise = 0;
  let sumOffSparesPaise = 0;
  let sumOffCustomPaise = 0;
  let sumStaffAttCount = 0;
  let sumStaffAttPaise = 0;
  let sumStaffSalPaise = 0;
  let totalOfficialPaiseYear = 0;

  let sumPersTransPaise = 0;
  let sumPersRefPaise = 0;
  let sumPersGrocPaise = 0;
  let sumPersLunchPaise = 0;
  let sumPersOtherPaise = 0;
  let sumPersCustomPaise = 0;
  let totalPersonalPaiseYear = 0;
  let grandTotalPaiseYear = 0;

  for (const acc of sortedAccounts) {
    const offRefP = Math.round(acc.official.refreshmentPaise || 0);
    const offTransP = Math.round(acc.official.transportPaise || 0);
    const offSparesP = Math.round(acc.official.sparesHOPaise || 0);
    const offCustomList = Array.isArray(acc.official.customEntries) ? acc.official.customEntries : [];
    const offCustomP = offCustomList.reduce((sum, item) => sum + Math.round(item.amountPaise || 0), 0);
    const staffCount = Math.round(acc.official.staffAttendanceCount || 0);
    const staffAttP = Math.round(acc.official.staffAttendanceExpensePaise || 0);
    const staffSalP = Math.round(acc.official.staffSalaryPaise || 0);
    const offTotalP = Math.round(
      Number.isFinite(acc.official.totalOfficialPaise)
        ? acc.official.totalOfficialPaise
        : offRefP + offTransP + offSparesP + offCustomP + staffAttP + staffSalP
    );

    const persTransP = Math.round(acc.personal.transportPaise || 0);
    const persRefP = Math.round(acc.personal.refreshmentPaise || 0);
    const persGrocP = Math.round(acc.personal.groceriesVegMilkPaise || 0);
    const persLunchP = Math.round(acc.personal.lunchDinnerPaise || 0);
    const persOtherP = Math.round(acc.personal.otherPaise || 0);
    const persCustomList = Array.isArray(acc.personal.customEntries) ? acc.personal.customEntries : [];
    const persCustomP = persCustomList.reduce((sum, item) => sum + Math.round(item.amountPaise || 0), 0);
    const persTotalP = Math.round(
      Number.isFinite(acc.personal.totalPersonalPaise)
        ? acc.personal.totalPersonalPaise
        : persTransP + persRefP + persGrocP + persLunchP + persOtherP + persCustomP
    );
    const dailyGrandP = Math.round(
      Number.isFinite(acc.dailyGrandTotalPaise)
        ? acc.dailyGrandTotalPaise
        : offTotalP + persTotalP
    );

    sumOffRefPaise += offRefP;
    sumOffTransPaise += offTransP;
    sumOffSparesPaise += offSparesP;
    sumOffCustomPaise += offCustomP;
    sumStaffAttCount += staffCount;
    sumStaffAttPaise += staffAttP;
    sumStaffSalPaise += staffSalP;
    totalOfficialPaiseYear += offTotalP;

    sumPersTransPaise += persTransP;
    sumPersRefPaise += persRefP;
    sumPersGrocPaise += persGrocP;
    sumPersLunchPaise += persLunchP;
    sumPersOtherPaise += persOtherP;
    sumPersCustomPaise += persCustomP;
    totalPersonalPaiseYear += persTotalP;
    grandTotalPaiseYear += dailyGrandP;

    const salaryDetails =
      Array.isArray(acc.official.salaryEntries) && acc.official.salaryEntries.length > 0
        ? acc.official.salaryEntries
            .map((e) => `${e.staffName || e.type}: ${formatIndianRupees(toRupees(e.amountPaise || 0))}`)
            .join(', ')
        : staffSalP > 0
          ? `Lump Sum: ${formatIndianRupees(toRupees(staffSalP))}`
          : '';
    const offCustomDetails =
      offCustomList.length > 0
        ? `Official Custom: ${offCustomList
            .map((e) => `${e.categoryName}: ${formatIndianRupees(toRupees(e.amountPaise || 0))}`)
            .join(', ')}`
        : '';
    const persCustomDetails =
      persCustomList.length > 0
        ? `Personal Custom: ${persCustomList
            .map((e) => `${e.categoryName}: ${formatIndianRupees(toRupees(e.amountPaise || 0))}`)
            .join(', ')}`
        : '';
    const combinedNotes = [
      salaryDetails,
      offCustomDetails,
      persCustomDetails,
      acc.official.notes?.trim(),
      acc.personal.notes?.trim()
    ]
      .filter(Boolean)
      .join(' | ') || '-';

    const row = sheet.getRow(currentRow);
    row.values = [
      acc.entryDate,
      toRupees(offRefP),
      toRupees(offTransP),
      toRupees(offSparesP),
      staffCount,
      toRupees(staffAttP),
      toRupees(staffSalP),
      { formula: `SUM(B${currentRow}:D${currentRow}) + F${currentRow} + G${currentRow} + R${currentRow}`, result: toRupees(offTotalP) },
      '',
      toRupees(persTransP),
      toRupees(persRefP),
      toRupees(persGrocP),
      toRupees(persLunchP),
      toRupees(persOtherP),
      { formula: `SUM(J${currentRow}:N${currentRow}) + S${currentRow}`, result: toRupees(persTotalP) },
      { formula: `H${currentRow} + O${currentRow}`, result: toRupees(dailyGrandP) },
      combinedNotes,
      toRupees(offCustomP),
      toRupees(persCustomP)
    ];

    [2, 3, 4, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 18, 19].forEach((colIdx) => {
      row.getCell(colIdx).numFmt = '₹ #,##0.00';
    });

    row.height = 20;
    row.font = { name: 'Calibri', size: 10 };
    row.alignment = { vertical: 'middle', wrapText: true };
    currentRow++;
  }

  if (sortedAccounts.length > 0) {
    const totalRow = sheet.getRow(currentRow);
    totalRow.values = [
      'TOTAL',
      { formula: `SUM(B3:B${currentRow - 1})`, result: toRupees(sumOffRefPaise) },
      { formula: `SUM(C3:C${currentRow - 1})`, result: toRupees(sumOffTransPaise) },
      { formula: `SUM(D3:D${currentRow - 1})`, result: toRupees(sumOffSparesPaise) },
      { formula: `SUM(E3:E${currentRow - 1})`, result: sumStaffAttCount },
      { formula: `SUM(F3:F${currentRow - 1})`, result: toRupees(sumStaffAttPaise) },
      { formula: `SUM(G3:G${currentRow - 1})`, result: toRupees(sumStaffSalPaise) },
      { formula: `SUM(H3:H${currentRow - 1})`, result: toRupees(totalOfficialPaiseYear) },
      '',
      { formula: `SUM(J3:J${currentRow - 1})`, result: toRupees(sumPersTransPaise) },
      { formula: `SUM(K3:K${currentRow - 1})`, result: toRupees(sumPersRefPaise) },
      { formula: `SUM(L3:L${currentRow - 1})`, result: toRupees(sumPersGrocPaise) },
      { formula: `SUM(M3:M${currentRow - 1})`, result: toRupees(sumPersLunchPaise) },
      { formula: `SUM(N3:N${currentRow - 1})`, result: toRupees(sumPersOtherPaise) },
      { formula: `SUM(O3:O${currentRow - 1})`, result: toRupees(totalPersonalPaiseYear) },
      { formula: `SUM(P3:P${currentRow - 1})`, result: toRupees(grandTotalPaiseYear) },
      `${sortedAccounts.length} day(s)`,
      { formula: `SUM(R3:R${currentRow - 1})`, result: toRupees(sumOffCustomPaise) },
      { formula: `SUM(S3:S${currentRow - 1})`, result: toRupees(sumPersCustomPaise) }
    ];

    totalRow.font = { name: 'Calibri', size: 10, bold: true };
    totalRow.height = 24;
    [2, 3, 4, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 18, 19].forEach((colIdx) => {
      const cell = totalRow.getCell(colIdx);
      cell.numFmt = '₹ #,##0.00';
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    });
  }

  sheet.columns = [
    { width: 12 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 12 },
    { width: 18 },
    { width: 14 },
    { width: 16 },
    { width: 4 },
    { width: 14 },
    { width: 14 },
    { width: 18 },
    { width: 14 },
    { width: 14 },
    { width: 16 },
    { width: 18 },
    { width: 34 },
    { width: 16 },
    { width: 16 }
  ];
}

export async function downloadExcelWorkbook(
  data: ExcelExportData,
  options?: SaveFileOptions
): Promise<FileSaveResult> {
  const workbook = await buildMasterWorkbook(data);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });

  const res = await saveFileToDevice(
    'Vetri_Water_Solutions.xlsx',
    blob,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    {
      ...options,
      preventOverwrite: options?.preventOverwrite ?? true
    }
  );
  if (!res.success) {
    throw new Error(res.error || 'Failed to save Excel file');
  }
  return res;
}

export function filterActiveSitesByDateRange(
  sites: SiteRecord[],
  startDate: string,
  endDate: string
): SiteRecord[] {
  validateDateRange(startDate, endDate);
  return sites
    .filter(
      (s) =>
        s.isLatestValidVersion &&
        !s.isDeleted &&
        s.workDate >= startDate &&
        s.workDate <= endDate
    )
    .sort((a, b) => a.workDate.localeCompare(b.workDate));
}

export function filterOfficialAccountsByDateRange(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string
): DailyAccountsRecord[] {
  return filterDailyAccountsByDateRange(accounts, startDate, endDate);
}

export const filterAccountsByDateRange = filterOfficialAccountsByDateRange;

function autoFitSheetColumns(sheet: ExcelJS.Worksheet, minWidths: number[], maxWidth: number = 42): void {
  sheet.columns.forEach((col, idx) => {
    let maxLen = minWidths[idx] || 10;
    col.eachCell?.({ includeEmpty: false }, (cell, rowNumber) => {
      if (rowNumber <= 1) return;
      const val = cell.value;
      let str = '';
      if (val && typeof val === 'object' && 'result' in val) {
        str = String((val as { result?: unknown }).result ?? '');
      } else {
        str = String(val ?? '');
      }
      const longestLine = str.split('\n').reduce((m, line) => Math.max(m, line.length), 0);
      maxLen = Math.max(maxLen, longestLine + 3);
    });
    col.width = Math.min(maxWidth, maxLen);
  });
}

export async function buildCustomerDetailsRangeWorkbook(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<ExcelJS.Workbook> {
  const filtered = filterActiveSitesByDateRange(sites, startDate, endDate);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = branding.businessName;
  workbook.created = new Date();
  workbook.modified = new Date();

  const sheet = workbook.addWorksheet('Customer Details Export', {
    views: [{ state: 'frozen', ySplit: 2 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0
    }
  });

  sheet.mergeCells('A1:N1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = `${branding.businessName.toUpperCase()} — CUSTOMER DETAILS REPORT (${startDate} to ${endDate})`;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 28;

  const headers = [
    'Date',
    'Bill Number',
    'Customer Name',
    'Location',
    'Contact Number',
    'Total Tanks',
    'Tank Type',
    'Measurements (L × B × H)',
    'Capacity (Litres)',
    'Gross Bill Value (₹)',
    'Final Bill Value (₹)',
    'Payment Mode'
  ];
  const headerRow = sheet.getRow(2);
  headerRow.values = headers;
  headerRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.height = 24;
  headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0369A1' } };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    };
  });

  let rowIdx = 3;
  let grossSum = 0;
  let finalSum = 0;

  for (const s of filtered) {
    const gross = toRupees(s.billValuePaise);
    const finalVal = toRupees(s.finalValuePaise);
    grossSum += gross;
    finalSum += finalVal;

    const tankTypeStr = s.tanks.map((t) => t.tankType).join('\n');
    const measureStr = s.tanks
      .map((t) =>
        Number(t.length) > 0 && Number(t.breadth) > 0 && Number(t.height) > 0
          ? `${t.length}x${t.breadth}x${t.height} ft`
          : t.measurementMode === 'SINTEX' || String(t.tankType || '').toLowerCase() === 'sintex'
            ? 'Sintex'
            : '-'
      )
      .join('\n');
    const capStr = s.tanks.map((t) => `${t.capacityLitres.toLocaleString('en-IN')} L`).join('\n');

    const row = sheet.getRow(rowIdx);
    row.values = [
      s.workDate,
      s.billNumber,
      formatCustomerDisplayName(s.customerName, s.customerPrefix),
      s.location,
      s.contactNumber,
      s.totalTanks,
      tankTypeStr,
      measureStr,
      capStr,
      gross,
      finalVal,
      s.paymentMode
    ];
    row.font = { name: 'Calibri', size: 11 };
    row.alignment = { vertical: 'middle', wrapText: true };
    row.height = Math.max(22, s.tanks.length * 18);

    [10, 11].forEach((colIdx) => {
      row.getCell(colIdx).numFmt = '₹ #,##0.00';
    });

    rowIdx++;
  }

  const totalRow = sheet.getRow(rowIdx);
  if (filtered.length > 0) {
    totalRow.values = [
      'TOTAL',
      `${filtered.length} Sites`,
      '', '', '', '', '', '', '',
      { formula: `SUM(J3:J${rowIdx - 1})`, result: grossSum },
      { formula: `SUM(K3:K${rowIdx - 1})`, result: finalSum },
      ''
    ];
  } else {
    totalRow.values = ['TOTAL', '0 Sites', '', '', '', '', '', '', '', 0, 0, ''];
  }
  totalRow.font = { name: 'Calibri', size: 11, bold: true };
  totalRow.height = 24;
  totalRow.eachCell((cell, colNum) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    if ([10, 11].includes(colNum)) {
      cell.numFmt = '₹ #,##0.00';
    }
  });

  autoFitSheetColumns(sheet, [12, 14, 22, 22, 15, 11, 11, 20, 16, 16, 16, 13]);
  return workbook;
}

export async function downloadCustomerDetailsRangeExcel(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<void> {
  const workbook = await buildCustomerDetailsRangeWorkbook(sites, startDate, endDate, branding);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const res = await saveFileToDevice(
    `VWS_Customer_Details_${startDate}_to_${endDate}.xlsx`,
    blob,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  if (!res.success) {
    throw new Error(res.error || 'Failed to save Customer Details Excel.');
  }
}

export async function buildOfficialExpensesRangeWorkbook(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<ExcelJS.Workbook> {
  const summary = buildDailyLedgerExportSummary(accounts, startDate, endDate);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = branding.businessName;
  workbook.created = new Date();
  workbook.modified = new Date();

  const sheet = workbook.addWorksheet('Daily Accounts Ledger', {
    views: [{ state: 'frozen', ySplit: 2 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0
    }
  });

  sheet.mergeCells('A1:G1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = `${branding.businessName.toUpperCase()} — DAILY ACCOUNTS & EXPENSE LEDGER (${startDate} to ${endDate})`;
  titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 28;

  const headers = [
    'Date',
    'Category Type',
    'Expense Category',
    'Description / Details',
    'Staff Attendance Count',
    'Notes',
    'Amount (₹)'
  ];
  const headerRow = sheet.getRow(2);
  headerRow.values = headers;
  headerRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.height = 24;
  headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0369A1' } };
  });

  let rowIdx = 3;
  for (const entry of summary.allEntries) {
    const row = sheet.getRow(rowIdx);
    row.values = [
      entry.date,
      entry.classification,
      entry.category,
      entry.details,
      entry.staffCountNum !== null ? entry.staffCountNum : '-',
      entry.notes,
      entry.amountRupees
    ];
    row.font = { name: 'Calibri', size: 11 };
    row.alignment = { vertical: 'middle', wrapText: true };
    row.height = 21;

    const classCell = row.getCell(2);
    classCell.alignment = { vertical: 'middle', horizontal: 'center' };
    if (entry.classification === 'Official') {
      classCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } };
      classCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0369A1' } };
    } else {
      classCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFCCFBF1' } };
      classCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F766E' } };
    }

    row.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };
    row.getCell(7).numFmt = '₹ #,##0.00';
    rowIdx++;
  }

  const hasEntries = summary.allEntries.length > 0;
  if (!hasEntries) {
    const emptyRow = sheet.getRow(rowIdx);
    emptyRow.values = ['—', '—', '—', 'No records', '-', '-', 0];
    emptyRow.font = { name: 'Calibri', size: 11, italic: true, color: { argb: 'FF64748B' } };
    emptyRow.height = 21;
    emptyRow.getCell(7).numFmt = '₹ #,##0.00';
    rowIdx++;
  }

  const lastDataRow = hasEntries ? rowIdx - 1 : 3;
  const offSubRowIdx = rowIdx;
  const persSubRowIdx = rowIdx + 1;
  const combinedRowIdx = rowIdx + 2;

  const offSubRow = sheet.getRow(offSubRowIdx);
  offSubRow.values = [
    'SUBTOTAL — OFFICIAL EXPENSES',
    'Official',
    `${summary.officialEntries.length} Entries`,
    'Official Business Expenses Subtotal',
    summary.totalStaffAttendanceCount > 0 ? summary.totalStaffAttendanceCount : '-',
    '',
    hasEntries
      ? { formula: `SUMIF(B3:B${lastDataRow}, "Official", G3:G${lastDataRow})`, result: summary.totalOfficialRupees }
      : 0
  ];
  offSubRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0369A1' } };
  offSubRow.height = 23;
  offSubRow.eachCell((cell, colNum) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE0F2FE' } };
    if (colNum === 7) cell.numFmt = '₹ #,##0.00';
  });

  const persSubRow = sheet.getRow(persSubRowIdx);
  persSubRow.values = [
    'SUBTOTAL — PERSONAL EXPENSES',
    'Personal',
    `${summary.personalEntries.length} Entries`,
    'Personal Expenses Subtotal',
    '-',
    '',
    hasEntries
      ? { formula: `SUMIF(B3:B${lastDataRow}, "Personal", G3:G${lastDataRow})`, result: summary.totalPersonalRupees }
      : 0
  ];
  persSubRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F766E' } };
  persSubRow.height = 23;
  persSubRow.eachCell((cell, colNum) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFCCFBF1' } };
    if (colNum === 7) cell.numFmt = '₹ #,##0.00';
  });

  const combinedRow = sheet.getRow(combinedRowIdx);
  combinedRow.values = [
    'COMBINED TOTAL EXPENSES',
    'Official + Personal',
    `${summary.allEntries.length} Entries`,
    'Total Official + Personal Expenses',
    '',
    '',
    hasEntries
      ? { formula: `G${offSubRowIdx} + G${persSubRowIdx}`, result: summary.combinedTotalRupees }
      : 0
  ];
  combinedRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
  combinedRow.height = 25;
  combinedRow.eachCell((cell, colNum) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    if (colNum === 7) cell.numFmt = '₹ #,##0.00';
  });

  autoFitSheetColumns(sheet, [16, 18, 26, 38, 18, 24, 18]);

  // Sheet 2: Per-Day Official vs Personal Subtotals & Overall Range Totals
  const dailySheet = workbook.addWorksheet('Daily Summary', {
    views: [{ state: 'frozen', ySplit: 2 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0
    }
  });

  dailySheet.mergeCells('A1:H1');
  const dailyTitle = dailySheet.getCell('A1');
  dailyTitle.value = `${branding.businessName.toUpperCase()} — DAILY OFFICIAL vs PERSONAL SUMMARY (${startDate} to ${endDate})`;
  dailyTitle.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FFFFFFFF' } };
  dailyTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  dailyTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  dailySheet.getRow(1).height = 28;

  const dailyHeaders = [
    'Date',
    'Official Entries',
    'Personal Entries',
    'Staff Count',
    'Official Subtotal (₹)',
    'Personal Subtotal (₹)',
    'Combined Day Total (₹)',
    'Notes'
  ];
  const dailyHeaderRow = dailySheet.getRow(2);
  dailyHeaderRow.values = dailyHeaders;
  dailyHeaderRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  dailyHeaderRow.height = 24;
  dailyHeaderRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  dailyHeaderRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };
  });

  let dRowIdx = 3;
  for (const day of summary.daySummaries) {
    const r = dailySheet.getRow(dRowIdx);
    r.values = [
      day.date,
      day.officialCount,
      day.personalCount,
      day.staffAttendanceCount,
      day.officialRupees,
      day.personalRupees,
      { formula: `E${dRowIdx} + F${dRowIdx}`, result: day.combinedRupees },
      day.notes
    ];
    r.font = { name: 'Calibri', size: 11 };
    r.height = 21;
    r.alignment = { vertical: 'middle', wrapText: true };
    [5, 6, 7].forEach((c) => {
      r.getCell(c).numFmt = '₹ #,##0.00';
    });
    dRowIdx++;
  }

  const dailyTotalRow = dailySheet.getRow(dRowIdx);
  if (summary.daySummaries.length > 0) {
    dailyTotalRow.values = [
      'TOTAL',
      summary.officialEntries.length,
      summary.personalEntries.length,
      summary.totalStaffAttendanceCount,
      { formula: `SUM(E3:E${dRowIdx - 1})`, result: summary.totalOfficialRupees },
      { formula: `SUM(F3:F${dRowIdx - 1})`, result: summary.totalPersonalRupees },
      { formula: `SUM(G3:G${dRowIdx - 1})`, result: summary.combinedTotalRupees },
      `${summary.daySummaries.length} day(s)`
    ];
  } else {
    dailyTotalRow.values = ['TOTAL', 0, 0, 0, 0, 0, 0, 'No records'];
  }
  dailyTotalRow.font = { name: 'Calibri', size: 11, bold: true };
  dailyTotalRow.height = 24;
  dailyTotalRow.eachCell((cell, colNum) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    if ([5, 6, 7].includes(colNum)) cell.numFmt = '₹ #,##0.00';
  });

  autoFitSheetColumns(dailySheet, [14, 14, 14, 13, 20, 20, 22, 32]);
  return workbook;
}

export const buildDailyLedgerRangeWorkbook = buildOfficialExpensesRangeWorkbook;

export async function downloadOfficialExpensesRangeExcel(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING,
  options?: SaveFileOptions
): Promise<FileSaveResult> {
  const workbook = await buildOfficialExpensesRangeWorkbook(accounts, startDate, endDate, branding);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const res = await saveFileToDevice(
    `VWS_Daily_Accounts_Ledger_${startDate}_to_${endDate}.xlsx`,
    blob,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    {
      ...options,
      preventOverwrite: options?.preventOverwrite ?? true
    }
  );
  if (!res.success) {
    throw new Error(res.error || 'Failed to save Daily Accounts Ledger Excel.');
  }
  return res;
}

export const downloadDailyLedgerRangeExcel = downloadOfficialExpensesRangeExcel;

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function buildDownloadCenterSiteWorkbook(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<ExcelJS.Workbook> {
  const data = buildDownloadCenterSiteExportData(sites, startDate, endDate);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = branding.businessName;
  workbook.created = new Date();
  workbook.modified = new Date();

  const sheet = workbook.addWorksheet('Site Details', {
    views: [{ state: 'frozen', ySplit: 2 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0
    }
  });

  const generatedDisplay = formatIsoDateToDisplayDDMMYYYY(new Date().toISOString().slice(0, 10));
  sheet.mergeCells('A1:P1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = `${branding.businessName.toUpperCase()} — SITE DETAILS EXPORT (${data.startDateDisplay} to ${data.endDateDisplay}) • Generated: ${generatedDisplay}`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0284C7' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 28;

  const headers = [
    'Site No.',
    'Site Date',
    'Customer Name',
    'Contact Number',
    'Site Address',
    'Bill Book No.',
    'Tank Type',
    'Qty',
    'Measurement',
    'Capacity (L)',
    'Rate per Tank (₹)',
    'Row Total (₹)',
    'Site Billing Total (₹)',
    'Payment Mode',
    'Paid Amount (₹)',
    'Balance Due (₹)'
  ];
  const headerRow = sheet.getRow(2);
  headerRow.values = headers;
  headerRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.height = 24;
  headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0369A1' } };
  });

  let rowIdx = 3;
  for (const r of data.rows) {
    const row = sheet.getRow(rowIdx);
    row.values = [
      r.siteNumber,
      r.dateDisplay,
      r.customerName,
      r.contactNumber,
      r.address,
      r.billBookNumber,
      r.tankType,
      r.qty,
      r.measurement,
      r.capacityLitres,
      r.ratePerTankRupees,
      r.rowTotalRupees,
      r.isPrimarySiteRow ? r.siteBillingTotalRupees : null,
      r.isPrimarySiteRow ? r.paymentMode : '-',
      r.isPrimarySiteRow ? r.paidAmountRupees : null,
      r.isPrimarySiteRow ? r.balanceDueRupees : null
    ];
    row.font = { name: 'Calibri', size: 11 };
    row.alignment = { vertical: 'middle', wrapText: true };
    row.height = 22;
    row.getCell(8).alignment = { vertical: 'middle', horizontal: 'center' };
    row.getCell(10).numFmt = '#,##0';
    [11, 12, 13, 15, 16].forEach((c) => {
      if (row.getCell(c).value !== null) {
        row.getCell(c).numFmt = '₹ #,##0.00';
      }
    });
    rowIdx++;
  }

  const totalRow = sheet.getRow(rowIdx);
  if (data.rows.length > 0) {
    const endData = rowIdx - 1;
    totalRow.values = [
      'TOTAL',
      `${data.siteCount} Sites`,
      '', '', '', '', '',
      { formula: `SUM(H3:H${endData})`, result: data.rows.reduce((s, r) => s + r.qty, 0) },
      '', '', '',
      { formula: `SUM(L3:L${endData})`, result: data.rows.reduce((s, r) => s + r.rowTotalRupees, 0) },
      { formula: `SUM(M3:M${endData})`, result: data.totalBillingRupees },
      '',
      { formula: `SUM(O3:O${endData})`, result: data.totalPaidRupees },
      { formula: `SUM(P3:P${endData})`, result: data.totalBalanceDueRupees }
    ];
  } else {
    totalRow.values = ['TOTAL', '0 Sites', '', '', '', '', '', 0, '', '', '', 0, 0, '', 0, 0];
  }
  totalRow.font = { name: 'Calibri', size: 11, bold: true };
  totalRow.height = 24;
  totalRow.eachCell((cell, colNum) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    if ([12, 13, 15, 16].includes(colNum)) cell.numFmt = '₹ #,##0.00';
  });

  autoFitSheetColumns(sheet, [10, 13, 22, 15, 22, 14, 10, 8, 16, 13, 16, 16, 18, 13, 16, 14]);
  return workbook;
}

export async function buildDownloadCenterAccountWorkbook(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<ExcelJS.Workbook> {
  const data = buildDownloadCenterAccountExportData(sites, accounts, startDate, endDate);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = branding.businessName;
  workbook.created = new Date();
  workbook.modified = new Date();

  const sheet = workbook.addWorksheet('Account Details', {
    views: [{ state: 'frozen', ySplit: 2 }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0
    }
  });

  const generatedDisplay = formatIsoDateToDisplayDDMMYYYY(new Date().toISOString().slice(0, 10));
  sheet.mergeCells('A1:I1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = `${branding.businessName.toUpperCase()} — ACCOUNT DETAILS EXPORT (${data.startDateDisplay} to ${data.endDateDisplay}) • Generated: ${generatedDisplay}`;
  titleCell.font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 28;

  const headers = [
    'Transaction Date',
    'Transaction Type',
    'Category',
    'Official Expense (₹)',
    'Personal Expense (₹)',
    'Income (₹)',
    'Description / Reference',
    'Payment Mode',
    'Amount (₹)'
  ];
  const headerRow = sheet.getRow(2);
  headerRow.values = headers;
  headerRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.height = 24;
  headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0369A1' } };
  });

  let rowIdx = 3;
  for (const r of data.rows) {
    const row = sheet.getRow(rowIdx);
    row.values = [
      r.dateDisplay,
      r.transactionType,
      r.category,
      r.officialExpenseRupees,
      r.personalExpenseRupees,
      r.incomeRupees,
      r.description,
      r.paymentMode,
      r.amountRupees
    ];
    row.font = { name: 'Calibri', size: 11 };
    row.alignment = { vertical: 'middle', wrapText: true };
    row.height = 21;
    [4, 5, 6, 9].forEach((c) => {
      row.getCell(c).numFmt = '₹ #,##0.00';
    });
    rowIdx++;
  }

  const endData = Math.max(3, rowIdx - 1);
  const hasRows = data.rows.length > 0;

  const summaryRows: Array<{ label: string; value: number; formula?: string; fill: string; color: string }> = [
    {
      label: 'TOTAL INCOME',
      value: data.totalIncomeRupees,
      formula: hasRows ? `SUM(F3:F${endData})` : undefined,
      fill: 'FFDCFCE7',
      color: 'FF15803D'
    },
    {
      label: 'TOTAL OFFICIAL EXPENSE',
      value: data.totalOfficialExpenseRupees,
      formula: hasRows ? `SUM(D3:D${endData})` : undefined,
      fill: 'FFE0F2FE',
      color: 'FF0369A1'
    },
    {
      label: 'TOTAL PERSONAL EXPENSE',
      value: data.totalPersonalExpenseRupees,
      formula: hasRows ? `SUM(E3:E${endData})` : undefined,
      fill: 'FFCCFBF1',
      color: 'FF0F766E'
    },
    {
      label: 'TOTAL EXPENSE',
      value: data.totalExpenseRupees,
      formula: hasRows ? `I${rowIdx + 1} + I${rowIdx + 2}` : undefined,
      fill: 'FFFEE2E2',
      color: 'FFB91C1C'
    },
    {
      label: 'NET BALANCE',
      value: data.netBalanceRupees,
      formula: hasRows ? `I${rowIdx} - I${rowIdx + 3}` : undefined,
      fill: 'FFE2E8F0',
      color: 'FF0F172A'
    }
  ];

  summaryRows.forEach((sr, idx) => {
    const r = sheet.getRow(rowIdx + idx);
    r.values = [
      sr.label,
      '', '', '', '', '', '', '',
      sr.formula ? { formula: sr.formula, result: sr.value } : sr.value
    ];
    r.font = { name: 'Calibri', size: 11, bold: true, color: { argb: sr.color } };
    r.height = 23;
    r.eachCell((cell, colNum) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sr.fill } };
      if (colNum === 9) cell.numFmt = '₹ #,##0.00';
    });
  });

  autoFitSheetColumns(sheet, [16, 18, 22, 18, 18, 16, 36, 14, 18]);
  return workbook;
}

export async function downloadDownloadCenterSiteExcel(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<FileSaveResult & { notificationResult?: PdfDownloadNotificationResult }> {
  const fileName = buildDownloadCenterFileName('site', 'xlsx', startDate, endDate);
  const workbook = await buildDownloadCenterSiteWorkbook(sites, startDate, endDate, branding);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: XLSX_MIME });
  return saveDownloadCenterExportAndNotify({
    fileName,
    blob,
    mimeType: XLSX_MIME
  });
}

export async function downloadDownloadCenterAccountExcel(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<FileSaveResult & { notificationResult?: PdfDownloadNotificationResult }> {
  const fileName = buildDownloadCenterFileName('account', 'xlsx', startDate, endDate);
  const workbook = await buildDownloadCenterAccountWorkbook(sites, accounts, startDate, endDate, branding);
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], { type: XLSX_MIME });
  return saveDownloadCenterExportAndNotify({
    fileName,
    blob,
    mimeType: XLSX_MIME
  });
}
