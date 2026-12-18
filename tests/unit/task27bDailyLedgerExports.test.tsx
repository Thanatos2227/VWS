// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import {
  initializeStandaloneDatabase,
  resetSqliteConnectionForTesting
} from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository } from '../../src/repositories';
import {
  buildDailyLedgerExportSummary,
  filterDailyAccountsByDateRange
} from '../../src/utils/ledgerExport';
import {
  buildDailyLedgerRangeWorkbook,
  buildMasterWorkbook,
  downloadDailyLedgerRangeExcel
} from '../../src/services/excelService';
import {
  downloadDailyLedgerRangePdf,
  generateDailyLedgerPdfDocument
} from '../../src/services/pdfService';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import type { DailyAccountsRecord } from '../../src/types/database';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    isPluginAvailable: vi.fn(() => false)
  }
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn(),
    stat: vi.fn()
  },
  Directory: {
    Documents: 'DOCUMENTS',
    Cache: 'CACHE'
  }
}));

function extractPdfText(doc: Awaited<ReturnType<typeof generateDailyLedgerPdfDocument>>): string {
  const internalPages = (doc as unknown as { internal: { pages: string[][] } }).internal.pages;
  const raw = internalPages
    .filter(Array.isArray)
    .flatMap((pageLines) => pageLines)
    .join('\n');

  const lines: string[] = [];
  for (const opLine of raw.split('\n')) {
    const trimmed = opLine.trim();
    if (!trimmed) continue;
    if (trimmed.endsWith('TJ') || trimmed.endsWith('Tj')) {
      const content = trimmed.endsWith('TJ')
        ? trimmed.replace(/^\[/, '').replace(/\]\s*TJ$/, '')
        : trimmed;
      const chunks: string[] = [];
      for (const m of content.matchAll(/\(([^()]*(?:\\.[^()]*)*)\)/g)) {
        // jsPDF uses UTF-16BE (NUL-padded ASCII) when non-Latin1 symbols like ₹ appear
        chunks.push(
          m[1]
            .replace(/\\([()\\])/g, '$1')
            .replace(/\u0000/g, '')
        );
      }
      if (chunks.length > 0) lines.push(chunks.join(''));
    }
  }
  return lines.join(' ');
}

function makeSparseAccountDay(
  entryDate: string,
  overrides: {
    official?: Partial<DailyAccountsRecord['official']>;
    personal?: Partial<DailyAccountsRecord['personal']>;
    isDeleted?: boolean;
  } = {}
): DailyAccountsRecord {
  const official = {
    refreshmentPaise: 0,
    transportPaise: 0,
    sparesHOPaise: 0,
    staffAttendanceCount: 0,
    staffAttendanceExpensePaise: 0,
    staffSalaryPaise: 0,
    salaryEntries: [],
    totalOfficialPaise: 0,
    ...overrides.official
  };
  official.totalOfficialPaise =
    overrides.official?.totalOfficialPaise ??
    official.refreshmentPaise +
      official.transportPaise +
      official.sparesHOPaise +
      official.staffAttendanceExpensePaise +
      official.staffSalaryPaise;

  const personal = {
    transportPaise: 0,
    refreshmentPaise: 0,
    groceriesVegMilkPaise: 0,
    lunchDinnerPaise: 0,
    otherPaise: 0,
    totalPersonalPaise: 0,
    ...overrides.personal
  };
  personal.totalPersonalPaise =
    overrides.personal?.totalPersonalPaise ??
    personal.transportPaise +
      personal.refreshmentPaise +
      personal.groceriesVegMilkPaise +
      personal.lunchDinnerPaise +
      personal.otherPaise;

  return {
    entryDate,
    year: Number(entryDate.slice(0, 4)),
    calendarYear: Number(entryDate.slice(0, 4)),
    official,
    personal,
    dailyGrandTotalPaise: official.totalOfficialPaise + personal.totalPersonalPaise,
    revisionsCount: 0,
    isDeleted: overrides.isDeleted ?? false
  };
}

describe('Task 27B — Daily Accounts & Expense Ledger Exports (Official + Personal)', () => {
  let driver: NodeSqliteDriver;
  let accountsRepo: SqliteAccountsRepository;

  beforeEach(async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });
    accountsRepo = new SqliteAccountsRepository(driver);
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await resetSqliteConnectionForTesting();
  });

  async function seedRealSqliteMultiDayLedger(): Promise<DailyAccountsRecord[]> {
    // Day 1 (in range): Both Official + Personal + Individual Salaries (Mani + Kumar) + Attendance
    await accountsRepo.saveDailyAccounts({
      entryDate: '2026-12-01',
      official: {
        refreshmentPaise: 10050, // ₹100.50
        transportPaise: 20025,   // ₹200.25
        sparesHOPaise: 30000,    // ₹300.00
        staffAttendanceCount: 3, // headcount must NOT be added as rupees
        staffAttendanceExpensePaise: 150000, // ₹1,500.00
        staffSalaryMode: 'INDIVIDUAL',
        staffSalaryPaise: 100000, // ₹1,000.00 (600 + 400 — must NOT double-count!)
        salaryEntries: [
          { id: 's1', staffName: 'Mani', amountPaise: 60000, notes: 'Morning route' },
          { id: 's2', staffName: 'Kumar', amountPaise: 40000 }
        ],
        notes: 'Site pump work'
      },
      personal: {
        transportPaise: 15025,        // ₹150.25
        refreshmentPaise: 5000,       // ₹50.00
        groceriesVegMilkPaise: 42550, // ₹425.50
        lunchDinnerPaise: 21000,      // ₹210.00
        otherPaise: 9925,             // ₹99.25
        notes: 'Household'
      }
    });

    // Day 2 (in range): Personal-only day (no official expenses)
    await accountsRepo.saveDailyAccounts({
      entryDate: '2026-12-02',
      official: {
        refreshmentPaise: 0,
        transportPaise: 0,
        sparesHOPaise: 0,
        staffAttendanceCount: 0,
        staffAttendanceExpensePaise: 0,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: []
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 4000,      // ₹40.00
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 18500,     // ₹185.00
        otherPaise: 2500,            // ₹25.00
        notes: 'Sunday personal'
      }
    });

    // Day 3 (in range): Official-only day (Combined lump-sum salary, no personal expenses)
    await accountsRepo.saveDailyAccounts({
      entryDate: '2026-12-03',
      official: {
        refreshmentPaise: 10000,            // ₹100.00
        transportPaise: 0,
        sparesHOPaise: 0,
        staffAttendanceCount: 2,
        staffAttendanceExpensePaise: 90000, // ₹900.00
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 50000,            // ₹500.00
        salaryEntries: [],
        notes: 'Combined wage run'
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 0,
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 0,
        otherPaise: 0
      }
    });

    // Day 4 (OUTSIDE range 2026-12-01 .. 2026-12-03): must be excluded by date filter
    await accountsRepo.saveDailyAccounts({
      entryDate: '2026-11-28',
      official: {
        refreshmentPaise: 99900,
        transportPaise: 0,
        sparesHOPaise: 0,
        staffAttendanceCount: 5,
        staffAttendanceExpensePaise: 250000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: []
      },
      personal: {
        transportPaise: 88800,
        refreshmentPaise: 0,
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 0,
        otherPaise: 0
      }
    });

    return accountsRepo.listDailyAccountsForYear(2026);
  }

  it('1, 2, 3, 4, 7, 8, 9. Exports real SQLite Official + Personal expenses with integer-paise subtotals, combined total, and no double-counting', async () => {
    const all2026 = await seedRealSqliteMultiDayLedger();
    const summary = buildDailyLedgerExportSummary(all2026, '2026-12-01', '2026-12-03');

    // Out-of-range 2026-11-28 excluded, chronological order preserved
    expect(summary.records.map((r) => r.entryDate)).toEqual([
      '2026-12-01',
      '2026-12-02',
      '2026-12-03'
    ]);

    // Authoritative integer-paise checks:
    // Day 1 Official: 10050 + 20025 + 30000 + 150000 + 60000 + 40000 = 310075 (₹3,100.75)
    // Day 2 Official: 0
    // Day 3 Official: 10000 + 90000 + 50000 = 150000 (₹1,500.00)
    // Total Official = 460075 paise (₹4,600.75)
    // Day 1 Personal: 15025 + 5000 + 42550 + 21000 + 9925 = 93500 (₹935.00)
    // Day 2 Personal: 4000 + 18500 + 2500 = 25000 (₹250.00)
    // Day 3 Personal: 0
    // Total Personal = 118500 paise (₹1,185.00)
    // Combined Total = 578575 paise (₹5,785.75)
    expect(summary.totalOfficialPaise).toBe(460075);
    expect(summary.totalPersonalPaise).toBe(118500);
    expect(summary.combinedTotalPaise).toBe(578575);
    expect(summary.totalOfficialRupees).toBe(4600.75);
    expect(summary.totalPersonalRupees).toBe(1185);
    expect(summary.combinedTotalRupees).toBe(5785.75);

    // Individual salaries preserved without double-counting lump sum:
    const salaryEntriesDec1 = summary.officialEntries.filter(
      (e) => e.date === '2026-12-01' && e.category === 'Staff Salary'
    );
    expect(salaryEntriesDec1).toHaveLength(2);
    expect(salaryEntriesDec1.reduce((s, e) => s + e.amountPaise, 0)).toBe(100000);

    // Verify PDF content includes BOTH Official & Personal sections, categories, subtotals, daily summaries, and combined total
    const pdfDoc = await generateDailyLedgerPdfDocument(
      all2026,
      '2026-12-01',
      '2026-12-03',
      DEFAULT_BUSINESS_BRANDING
    );
    const pdfText = extractPdfText(pdfDoc);
    const compactPdf = pdfText.replace(/\s+/g, '');
    expect(pdfText).toContain('A. OFFICIAL EXPENSES');
    expect(pdfText).toContain('B. PERSONAL EXPENSES');
    expect(pdfText).toContain('C. DAILY SUMMARY');
    expect(pdfText).toContain('Mani');
    expect(pdfText).toContain('Kumar');
    expect(pdfText).toContain('Groceries / Vegetables / Milk');
    expect(pdfText).toContain('Lunch / Dinner');
    expect(compactPdf).toContain('TotalOfficialExpenses');
    expect(compactPdf).toContain('TotalPersonalExpenses');
    expect(compactPdf).toContain('CombinedTotalExpenses');
    expect(compactPdf).toContain('4,600.75');
    expect(compactPdf).toContain('1,185.00');
    expect(compactPdf).toContain('5,785.75');
    expect(pdfText).not.toContain('2026-11-28');

    // Verify Excel workbook contains BOTH Official and Personal entries, formulas, precomputed results, and Daily Summary sheet
    const wb = await buildDailyLedgerRangeWorkbook(
      all2026,
      '2026-12-01',
      '2026-12-03',
      DEFAULT_BUSINESS_BRANDING
    );
    const ledgerSheet = wb.getWorksheet('Daily Accounts Ledger')!;
    const summarySheet = wb.getWorksheet('Daily Summary')!;
    expect(ledgerSheet).toBeDefined();
    expect(summarySheet).toBeDefined();

    // Expect 9 official + 8 personal = 17 data rows (rows 3..19), subtotals rows 20..22
    expect(summary.officialEntries).toHaveLength(9);
    expect(summary.personalEntries).toHaveLength(8);
    expect(summary.allEntries).toHaveLength(17);

    const classifications = new Set<string>();
    for (let r = 3; r <= 19; r++) {
      classifications.add(String(ledgerSheet.getRow(r).getCell(2).value));
      expect(String(ledgerSheet.getRow(r).getCell(1).value)).not.toBe('2026-11-28');
    }
    expect(classifications).toEqual(new Set(['Official', 'Personal']));

    const offSub = ledgerSheet.getRow(20).getCell(7).value as { formula: string; result: number };
    const persSub = ledgerSheet.getRow(21).getCell(7).value as { formula: string; result: number };
    const combTot = ledgerSheet.getRow(22).getCell(7).value as { formula: string; result: number };
    expect(offSub.formula).toBe('SUMIF(B3:B19, "Official", G3:G19)');
    expect(offSub.result).toBe(4600.75);
    expect(persSub.formula).toBe('SUMIF(B3:B19, "Personal", G3:G19)');
    expect(persSub.result).toBe(1185);
    expect(combTot.formula).toBe('G20 + G21');
    expect(combTot.result).toBe(5785.75);

    // Daily Summary sheet row checks (Dec 1, Dec 2, Dec 3 + TOTAL row 6)
    expect(summarySheet.getRow(3).getCell(1).value).toBe('2026-12-01');
    expect((summarySheet.getRow(3).getCell(7).value as { result: number }).result).toBe(4035.75);
    expect(summarySheet.getRow(4).getCell(1).value).toBe('2026-12-02');
    expect((summarySheet.getRow(4).getCell(7).value as { result: number }).result).toBe(250);
    expect(summarySheet.getRow(5).getCell(1).value).toBe('2026-12-03');
    expect((summarySheet.getRow(5).getCell(7).value as { result: number }).result).toBe(1500);
    expect((summarySheet.getRow(6).getCell(7).value as { formula: string; result: number }).result).toBe(5785.75);
  });

  it('5, 6, 10. Handles Personal-only days, Official-only days, and completely empty categories/ranges cleanly', async () => {
    // Personal-only day
    const personalOnly = [
      makeSparseAccountDay('2026-08-10', {
        personal: { groceriesVegMilkPaise: 32500, otherPaise: 7500 }
      })
    ];
    const pPdf = await generateDailyLedgerPdfDocument(personalOnly, '2026-08-10', '2026-08-10');
    const pPdfText = extractPdfText(pPdf);
    expect(pPdfText).toContain('No records');
    expect(pPdfText).toContain('400.00');
    const pWb = await buildDailyLedgerRangeWorkbook(personalOnly, '2026-08-10', '2026-08-10');
    const pSheet = pWb.getWorksheet('Daily Accounts Ledger')!;
    const pOffCell = pSheet.getRow(5).getCell(7).value as { formula: string; result?: number };
    expect(pOffCell.formula).toBe('SUMIF(B3:B4, "Official", G3:G4)');
    expect(pOffCell.result ?? 0).toBe(0);
    expect((pSheet.getRow(6).getCell(7).value as { result: number }).result).toBe(400);
    expect((pSheet.getRow(7).getCell(7).value as { result: number }).result).toBe(400);

    // Official-only day
    const officialOnly = [
      makeSparseAccountDay('2026-08-11', {
        official: { transportPaise: 55000, staffAttendanceCount: 2, staffAttendanceExpensePaise: 90000 }
      })
    ];
    const oPdf = await generateDailyLedgerPdfDocument(officialOnly, '2026-08-11', '2026-08-11');
    const oPdfText = extractPdfText(oPdf);
    expect(oPdfText).toContain('No records');
    expect(oPdfText).toContain('1,450.00');
    const oWb = await buildDailyLedgerRangeWorkbook(officialOnly, '2026-08-11', '2026-08-11');
    const oSheet = oWb.getWorksheet('Daily Accounts Ledger')!;
    expect((oSheet.getRow(5).getCell(7).value as { result: number }).result).toBe(1450);
    const oPersCell = oSheet.getRow(6).getCell(7).value as { formula: string; result?: number };
    expect(oPersCell.formula).toBe('SUMIF(B3:B4, "Personal", G3:G4)');
    expect(oPersCell.result ?? 0).toBe(0);
    expect((oSheet.getRow(7).getCell(7).value as { result: number }).result).toBe(1450);

    // Completely empty range
    const emptyPdf = await generateDailyLedgerPdfDocument([], '2026-08-12', '2026-08-12');
    expect(emptyPdf.getNumberOfPages()).toBe(1);
    const emptyWb = await buildDailyLedgerRangeWorkbook([], '2026-08-12', '2026-08-12');
    const emptySheet = emptyWb.getWorksheet('Daily Accounts Ledger')!;
    expect(emptySheet.getRow(4).getCell(7).value).toBe(0);
    expect(emptySheet.getRow(5).getCell(7).value).toBe(0);
    expect(emptySheet.getRow(6).getCell(7).value).toBe(0);
  });

  it('8. Deduplicates same-day accounts (latest revision wins) and excludes soft-deleted days', () => {
    const rev0 = makeSparseAccountDay('2026-09-01', {
      official: { refreshmentPaise: 10000 },
      personal: { otherPaise: 5000 }
    });
    const rev1 = {
      ...makeSparseAccountDay('2026-09-01', {
        official: { refreshmentPaise: 25000 },
        personal: { otherPaise: 15000 }
      }),
      revisionsCount: 1
    };
    const deletedDay = makeSparseAccountDay('2026-09-02', {
      official: { sparesHOPaise: 50000 },
      personal: { lunchDinnerPaise: 20000 },
      isDeleted: true
    });

    const filtered = filterDailyAccountsByDateRange([rev0, deletedDay, rev1], '2026-09-01', '2026-09-30');
    expect(filtered).toHaveLength(1);
    const summary = buildDailyLedgerExportSummary([rev0, deletedDay, rev1], '2026-09-01', '2026-09-30');
    expect(summary.totalOfficialPaise).toBe(25000);
    expect(summary.totalPersonalPaise).toBe(15000);
    expect(summary.combinedTotalPaise).toBe(40000);
  });

  it('11. Preserves annual Excel workbook (buildMasterWorkbook) untouched alongside Task 27B fixes', async () => {
    const accounts2026 = await seedRealSqliteMultiDayLedger();
    const master = await buildMasterWorkbook({
      calendarYears: [2026],
      sitesByYear: { 2026: [] },
      accountsByYear: { 2026: accounts2026 }
    });

    expect(master.getWorksheet('2026 - Site Details')).toBeDefined();
    const accSheet = master.getWorksheet('2026 - Accounts')!;
    expect(accSheet.getCell('A1').value).toBe('OFFICIAL EXPENSES (2026)');
    expect(accSheet.getCell('J1').value).toBe('PERSONAL EXPENSES (2026)');
    // All 4 seeded SQLite days (2026-11-28, 12-01, 12-02, 12-03) -> total row at row 7
    const grandCell = accSheet.getRow(7).getCell(16).value as { formula: string; result: number };
    expect(grandCell.result).toBe(10172.75);
  });

  it('Uses collision-safe filenames (preventOverwrite) when downloading PDF or Excel natively on Android', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.stat)
      .mockResolvedValueOnce({} as never) // base filename exists
      .mockRejectedValueOnce(new Error('Does not exist')); // _(1) is available
    vi.mocked(Filesystem.stat)
      .mockResolvedValueOnce({} as never) // base filename exists for second call
      .mockRejectedValueOnce(new Error('Does not exist'));

    vi.mocked(Filesystem.writeFile).mockImplementation(async ({ path }) => ({
      uri: `file:///storage/emulated/0/Documents/${path}`
    }));

    const day = [makeSparseAccountDay('2026-12-03', { official: { refreshmentPaise: 10000 }, personal: { otherPaise: 25000 } })];
    const excelRes = await downloadDailyLedgerRangeExcel(day, '2026-12-03', '2026-12-03');
    const pdfRes = await downloadDailyLedgerRangePdf(day, '2026-12-03', '2026-12-03');

    expect(excelRes.fileName).toBe('VWS_Daily_Accounts_Ledger_2026-12-03_to_2026-12-03_(1).xlsx');
    expect(pdfRes.fileName).toBe('VWS_Daily_Accounts_Ledger_2026-12-03_to_2026-12-03_(1).pdf');
  });

  it('Removes Daily Ledger Export UI controls from AccountsScreen while preserving underlying SQLite export services for Download Center and Reports', async () => {
    await seedRealSqliteMultiDayLedger();
    const yearAccounts = await accountsRepo.listDailyAccountsForYear(2026);
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.stat).mockRejectedValue(new Error('ENOENT'));
    vi.mocked(Filesystem.writeFile).mockImplementation(async ({ path }) => ({
      uri: `file:///storage/emulated/0/Documents/${path}`
    }));

    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={yearAccounts}
        branding={DEFAULT_BUSINESS_BRANDING}
        initialSelectedDate="2026-12-01"
      />
    );

    expect(screen.queryByText(/Daily Ledger Export/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Export as PDF/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Export as Excel/i })).toBeNull();

    // Verify Consolidated view also contains zero Daily Ledger export controls
    fireEvent.click(screen.getByRole('button', { name: /Consolidated/i }));
    expect(screen.queryByText(/Daily Ledger Export/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Export as PDF/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Export as Excel/i })).toBeNull();

    // Verify underlying SQLite range export service still works cleanly for callers (Reports / Download Center)
    const rangeAccounts = await accountsRepo.listDailyAccountsInRange('2026-01-01', '2026-12-31');
    const res = await downloadDailyLedgerRangePdf(rangeAccounts, '2026-01-01', '2026-12-31', DEFAULT_BUSINESS_BRANDING);
    expect(res.success).toBe(true);
    await waitFor(() => {
      expect(Filesystem.writeFile).toHaveBeenCalledWith(
        expect.objectContaining({
          path: 'VWS_Backups/VWS_Daily_Accounts_Ledger_2026-01-01_to_2026-12-31.pdf'
        })
      );
    });
  });
});
