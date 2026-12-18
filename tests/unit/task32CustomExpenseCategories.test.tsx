// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { ReportsScreen } from '../../src/components/reports/ReportsScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository, SqliteBackupRepository, SqliteSiteRepository } from '../../src/repositories';
import { buildDownloadCenterAccountExportData } from '../../src/services/downloadCenterService';
import { buildMasterWorkbook } from '../../src/services/excelService';
import { generateDownloadCenterAccountPdfDocument } from '../../src/services/pdfService';
import { buildDailyLedgerExportSummary } from '../../src/utils/ledgerExport';
import { formatIndianRupees } from '../../src/utils/money';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

describe('Task 32 — Custom Categories for Official & Personal Expenses', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1. Removes all fixed predefined category inputs from Official & Personal Expenses and allows independent add/edit/remove & validation', async () => {
    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={[]}
        initialSelectedDate="2026-12-04"
      />
    );

    const officialSection = screen.getByTestId('official-expenses-section');
    const personalSection = screen.getByTestId('personal-expenses-section');

    // No fixed predefined labels remain
    for (const fixedLabel of [
      /Refreshment \(₹\)/i,
      /Transport \/ Fuel \(₹\)/i,
      /Spares \/ HO \(₹\)/i,
      /Personal Transport \/ Fuel/i,
      /Personal Refreshment \/ Tea/i,
      /Groceries \/ Vegetables \/ Milk/i,
      /Lunch \/ Dinner/i,
      /Other Personal Expenses/i
    ]) {
      expect(screen.queryByText(fixedLabel)).toBeNull();
    }

    // Add 2 custom Official rows & 2 custom Personal rows
    fireEvent.click(within(officialSection).getByTestId('add-official-expense'));
    fireEvent.click(within(officialSection).getByTestId('add-official-expense'));
    fireEvent.click(within(personalSection).getByTestId('add-personal-expense'));
    fireEvent.click(within(personalSection).getByTestId('add-personal-expense'));

    // Validation rejects empty category name
    fireEvent.click(screen.getByRole('button', { name: /Save Daily Accounts/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Please enter a category name for Official expense row #1/i);

    // Fill Official custom categories
    fireEvent.change(within(officialSection).getByLabelText('Official Category Name 1'), {
      target: { value: 'Diesel Generator' }
    });
    fireEvent.change(within(officialSection).getByLabelText('Official Amount 1'), {
      target: { value: '650' }
    });
    fireEvent.change(within(officialSection).getByLabelText('Official Category Name 2'), {
      target: { value: 'Jet Pump Fitting' }
    });
    fireEvent.change(within(officialSection).getByLabelText('Official Amount 2'), {
      target: { value: '350' }
    });

    // Validation rejects negative amount
    fireEvent.change(within(personalSection).getByLabelText('Personal Category Name 1'), {
      target: { value: 'Medical' }
    });
    fireEvent.change(within(personalSection).getByLabelText('Personal Amount 1'), {
      target: { value: '-10' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Daily Accounts/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/valid non-negative amount/i);

    // Fix Personal amounts and remove second empty row in Personal
    fireEvent.change(within(personalSection).getByLabelText('Personal Amount 1'), {
      target: { value: '420' }
    });
    fireEvent.change(within(personalSection).getByLabelText('Personal Category Name 2'), {
      target: { value: 'School Books' }
    });
    fireEvent.change(within(personalSection).getByLabelText('Personal Amount 2'), {
      target: { value: '180' }
    });

    expect(within(officialSection).getByText(`Total: ${formatIndianRupees(1000)}`)).toBeInTheDocument();
    expect(within(personalSection).getByText(`Total: ${formatIndianRupees(600)}`)).toBeInTheDocument();

    // Remove 2nd Official expense row (Jet Pump Fitting) and verify independent totals recalculate
    fireEvent.click(within(officialSection).getByTestId('remove-official-expense-1'));
    expect(within(officialSection).getByText(`Total: ${formatIndianRupees(650)}`)).toBeInTheDocument();
    expect(within(personalSection).getByText(`Total: ${formatIndianRupees(600)}`)).toBeInTheDocument();
  });

  it('2. Persists custom Official & Personal categories in SQLite, preserves staff calculations, reopens cleanly, and supports reuse across dates', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const accRepo = new SqliteAccountsRepository(driver);

    const savedDay1 = await accRepo.saveDailyAccounts({
      entryDate: '2026-12-04',
      official: {
        customEntries: [
          { id: 'off_1', categoryName: 'Generator Fuel', amountPaise: 75000 },
          { id: 'off_2', categoryName: 'Valve Replacement', amountPaise: 25000 }
        ],
        staffAttendanceCount: 2,
        staffAttendanceExpensePaise: 60000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 40000,
        salaryEntries: [],
        notes: 'Site pump repair + crew'
      },
      personal: {
        customEntries: [
          { id: 'pers_1', categoryName: 'Electricity Bill', amountPaise: 90000 },
          { id: 'pers_2', categoryName: 'Milk & Fruits', amountPaise: 15000 }
        ],
        notes: 'Home monthly bills'
      }
    });

    // Official = 750 + 250 + 600 + 400 = ₹2,000 (200000p); Personal = 900 + 150 = ₹1,050 (105000p)
    expect(savedDay1.official.totalOfficialPaise).toBe(200000);
    expect(savedDay1.personal.totalPersonalPaise).toBe(105000);
    expect(savedDay1.dailyGrandTotalPaise).toBe(305000);
    expect(savedDay1.official.customEntries?.map((e) => e.categoryName)).toEqual([
      'Generator Fuel',
      'Valve Replacement'
    ]);
    expect(savedDay1.personal.customEntries?.map((e) => e.categoryName)).toEqual([
      'Electricity Bill',
      'Milk & Fruits'
    ]);

    // Same category name allowed on another date cleanly
    const savedDay2 = await accRepo.saveDailyAccounts({
      entryDate: '2026-12-05',
      official: {
        customEntries: [{ id: 'off_d2', categoryName: 'Generator Fuel', amountPaise: 50000 }],
        staffAttendanceCount: 0,
        staffAttendanceExpensePaise: 0,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: []
      },
      personal: {
        customEntries: [{ id: 'pers_d2', categoryName: 'Electricity Bill', amountPaise: 30000 }]
      }
    });
    expect(savedDay2.official.totalOfficialPaise).toBe(50000);
    expect(savedDay2.personal.totalPersonalPaise).toBe(30000);

    // Reopen saved day in AccountsScreen -> displays saved custom entries & notes via UI save + update
    const allDays = await accRepo.listDailyAccountsForYear(2026);
    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={allDays}
        initialSelectedDate="2026-12-04"
      />
    );

    expect((screen.getByLabelText('Official Category Name 1') as HTMLInputElement).value).toBe('Generator Fuel');
    expect((screen.getByLabelText('Official Amount 1') as HTMLInputElement).value).toBe('750');
    expect((screen.getByLabelText('Personal Category Name 1') as HTMLInputElement).value).toBe('Electricity Bill');
    expect((screen.getByLabelText('Personal Amount 2') as HTMLInputElement).value).toBe('150');
    expect((screen.getByDisplayValue('Site pump repair + crew'))).toBeInTheDocument();
    expect((screen.getByDisplayValue('Home monthly bills'))).toBeInTheDocument();

    // Edit & save back via UI
    fireEvent.change(screen.getByLabelText('Personal Amount 2'), { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Daily Accounts/i }));
    await waitFor(async () => {
      const updated = await accRepo.getDailyAccountForDate('2026-12-04');
      expect(updated?.personal.totalPersonalPaise).toBe(115000);
      expect(updated?.official.totalOfficialPaise).toBe(200000);
    });

    // SQLite backup export & restore preserves custom entries cleanly
    const backupRepo = new SqliteBackupRepository(driver);
    const bundle = await backupRepo.exportCompleteDatabaseJson();
    await driver.run('DELETE FROM accounts_audit_log;');
    await driver.run('DELETE FROM accounts_daily;');
    const restoreRes = await backupRepo.executeConfirmedRestore({
      rawJson: bundle.jsonString,
      expectedSha256Hex: bundle.sha256Hex,
      confirmationText: 'CONFIRM RESTORE'
    });
    expect(restoreRes.restored).toBe(true);
    const restoredDay1 = await accRepo.getDailyAccountForDate('2026-12-04');
    expect(restoredDay1?.official.customEntries).toHaveLength(2);
    expect(restoredDay1?.personal.customEntries).toHaveLength(2);
    expect(restoredDay1?.personal.totalPersonalPaise).toBe(115000);
  });

  it('3. Preserves historical v3 predefined records alongside new custom entries across Dashboard, Reports, Daily Ledger, Annual Workbook, and Download Center without double-counting', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const accRepo = new SqliteAccountsRepository(driver);

    const site = await siteRepo.createSite({
      workDate: '2026-12-03',
      customerName: 'Cauvery Spinning',
      location: 'Tiruppur',
      contactNumber: '9842100001',
      billNumber: '421',
      paymentMode: 'GPay',
      billValuePaise: 500000,
      discountPaise: 20000,
      tanks: [{ tankType: 'OHT', length: 10, breadth: 10, height: 6 }]
    });

    // Historical predefined-style day (2026-12-03)
    const legacyDay = await accRepo.saveDailyAccounts({
      entryDate: '2026-12-03',
      official: {
        refreshmentPaise: 10000,
        transportPaise: 20000,
        sparesHOPaise: 0,
        staffAttendanceCount: 1,
        staffAttendanceExpensePaise: 30000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: [],
        notes: 'Legacy record'
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 5000,
        groceriesVegMilkPaise: 15000,
        lunchDinnerPaise: 0,
        otherPaise: 0,
        notes: 'Legacy personal'
      }
    });

    // New custom-category day (2026-12-04)
    const customDay = await accRepo.saveDailyAccounts({
      entryDate: '2026-12-04',
      official: {
        customEntries: [{ id: 'c1', categoryName: 'High-Pressure Nozzle', amountPaise: 85000 }],
        staffAttendanceCount: 2,
        staffAttendanceExpensePaise: 40000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: [],
        notes: 'Custom day notes'
      },
      personal: {
        customEntries: [{ id: 'p1', categoryName: 'Home Internet', amountPaise: 70000 }],
        notes: 'Broadband bill'
      }
    });

    const accounts = [legacyDay, customDay];
    const sites = [site];

    // Ledger summary combines legacy + custom without double-counting
    const ledger = buildDailyLedgerExportSummary(accounts, '2026-12-01', '2026-12-31');
    // Official: Legacy (100+200+300=600) + Custom (850+400=1250) = 1850
    // Personal: Legacy (50+150=200) + Custom (700) = 900
    expect(ledger.totalOfficialPaise).toBe(185000);
    expect(ledger.totalPersonalPaise).toBe(90000);
    expect(ledger.combinedTotalPaise).toBe(275000);
    expect(ledger.officialCategoryTotalsPaise['High-Pressure Nozzle']).toBe(85000);
    expect(ledger.personalCategoryTotalsPaise['Home Internet']).toBe(70000);

    // Download Center Account Export reconciles Income (4800) - Official (1850) - Personal (900) = 2050 Net Balance
    const dcSummary = buildDownloadCenterAccountExportData(sites, accounts, '2026-12-01', '2026-12-31');
    expect(dcSummary.totalIncomeRupees).toBe(4800);
    expect(dcSummary.totalOfficialExpenseRupees).toBe(1850);
    expect(dcSummary.totalPersonalExpenseRupees).toBe(900);
    expect(dcSummary.totalExpenseRupees).toBe(2750);
    expect(dcSummary.netBalanceRupees).toBe(2050);
    expect(dcSummary.rows.some((r) => r.category === 'High-Pressure Nozzle')).toBe(true);
    expect(dcSummary.rows.some((r) => r.category === 'Home Internet')).toBe(true);

    const dcPdf = await generateDownloadCenterAccountPdfDocument(sites, accounts, '2026-12-01', '2026-12-31');
    expect(dcPdf.getNumberOfPages()).toBeGreaterThanOrEqual(1);

    // Annual Excel Workbook includes custom columns R & S cleanly in formulas
    const masterWb = await buildMasterWorkbook({
      calendarYears: [2026],
      sitesByYear: { 2026: sites },
      accountsByYear: { 2026: accounts }
    });
    const accSheet = masterWb.getWorksheet('2026 - Accounts')!;
    const totalRow = accSheet.getRow(5); // row 3 = 12-03, row 4 = 12-04, row 5 = TOTAL
    expect((totalRow.getCell(8).value as { result: number }).result).toBe(1850);
    expect((totalRow.getCell(15).value as { result: number }).result).toBe(900);
    expect((totalRow.getCell(16).value as { result: number }).result).toBe(2750);
    expect((totalRow.getCell(18).value as { result: number }).result).toBe(850);
    expect((totalRow.getCell(19).value as { result: number }).result).toBe(700);

    // Dashboard metrics show exact Combined Totals
    render(
      <DashboardScreen
        selectedYear={2026}
        sites={sites}
        accounts={accounts}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    const finSummary = screen.getByTestId('dashboard-financial-summary');
    expect(finSummary).toHaveTextContent(formatIndianRupees(4800));
    expect(finSummary).toHaveTextContent(formatIndianRupees(2750));
    expect(finSummary).toHaveTextContent(formatIndianRupees(2050));

    // ReportsScreen renders exact metrics
    render(
      <ReportsScreen
        selectedYear={2026}
        sites={sites}
        allSites={sites}
        accounts={accounts}
        customers={[]}
        invoices={[]}
      />
    );
    expect(screen.getAllByText(formatIndianRupees(1850)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(formatIndianRupees(900)).length).toBeGreaterThanOrEqual(1);
  });
});
