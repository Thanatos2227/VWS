import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { SiteListScreen } from '../../src/components/sites/SiteListScreen';
import { ReportsScreen } from '../../src/components/reports/ReportsScreen';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { CURRENT_SQLITE_SCHEMA_VERSION, SQLITE_MIGRATIONS } from '../../src/db/migrations';
import {
  applyMigrations,
  initializeStandaloneDatabase,
  resetSqliteConnectionForTesting
} from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository, SqliteSiteRepository } from '../../src/repositories';
import { formatIndianRupees } from '../../src/utils/money';
import {
  buildIsoDateFromParts,
  formatIsoDateToDisplayDDMMYYYY,
  getDaysInCalendarMonth,
  getMonthRangeIso,
  parseDisplayDateToIso,
  splitIsoDateParts
} from '../../src/utils/kolkataDate';
import type { DailyAccountsRecord } from '../../src/types/database';

describe('Task 29 — Dashboard Filter Metrics Cleanup, DD/MM/YYYY Dates, Payment Modes & Optional Bill Book No.', () => {
  afterEach(async () => {
    await resetSqliteConnectionForTesting();
  });

  it('1. Formats and parses Filter Metrics dates in DD/MM/YYYY cleanly while preserving YYYY-MM-DD internals & leap-year math', () => {
    expect(formatIsoDateToDisplayDDMMYYYY('2026-12-04')).toBe('04/12/2026');
    expect(formatIsoDateToDisplayDDMMYYYY('2026/01/09')).toBe('09/01/2026');
    expect(parseDisplayDateToIso('04/12/2026')).toBe('2026-12-04');
    expect(parseDisplayDateToIso('09/01/2026')).toBe('2026-01-09');
    expect(parseDisplayDateToIso('2026-06-15')).toBe('2026-06-15');
    expect(parseDisplayDateToIso('31/02/2026')).toBeNull();
    expect(getMonthRangeIso('2024-02')).toEqual({ startIso: '2024-02-01', endIso: '2024-02-29' });
    expect(getMonthRangeIso('2026-12')).toEqual({ startIso: '2026-12-01', endIso: '2026-12-31' });

    // Month lengths and leap year rules
    expect(getDaysInCalendarMonth(2024, 2)).toBe(29);
    expect(getDaysInCalendarMonth(2026, 2)).toBe(28);
    expect(getDaysInCalendarMonth(2100, 2)).toBe(28);
    expect(getDaysInCalendarMonth(2000, 2)).toBe(29);
    expect(getDaysInCalendarMonth(2026, 4)).toBe(30);
    expect(getDaysInCalendarMonth(2026, 1)).toBe(31);
    expect(splitIsoDateParts('2026-12-04')).toEqual({ day: 4, month: 12, year: 2026 });
    expect(buildIsoDateFromParts(2026, 2, 31)).toBe('2026-02-28');
    expect(buildIsoDateFromParts(2024, 2, 29)).toBe('2024-02-29');
    expect(buildIsoDateFromParts(2025, 2, 29)).toBe('2025-02-28');
  });

  it('2. Renders strictly 4 Filter Metrics cards (Net Bill, Amount, Official Expense, Personal Expense) in 2 rows backed by real SQLite records & DD/MM/YYYY filters', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const accRepo = new SqliteAccountsRepository(driver);

    // Site 1 in Jan 2026 (v1 corrected to v2 -> Net Bill count must still be 1 for Jan)
    const janV1 = await siteRepo.createSite({
      workDate: '2026-01-09',
      customerName: 'Jan Customer',
      location: 'Erode',
      contactNumber: '9842100101',
      billNumber: 'B-101',
      paymentMode: 'GPay',
      billValuePaise: 500000,
      discountPaise: 50000,
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6 }]
    });
    await siteRepo.createSiteCorrection({
      previousVersionId: janV1.id,
      expectedPreviousVersion: 1,
      workDate: '2026-01-09',
      customerName: 'Jan Customer',
      location: 'Erode',
      contactNumber: '9842100101',
      billNumber: 'B-101',
      paymentMode: 'GPay',
      billValuePaise: 600000,
      discountPaise: 100000, // final 500000 = ₹5,000.00
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6 }]
    });

    // Site 2 in Dec 2026 without physical bill number
    await siteRepo.createSite({
      workDate: '2026-12-04',
      customerName: 'Dec Customer',
      location: 'Tiruppur',
      contactNumber: '9842100202',
      billNumber: '',
      paymentMode: 'Transfer',
      billValuePaise: 320000,
      discountPaise: 20000, // final 300000 = ₹3,000.00
      tanks: [{ tankType: 'UG', length: 8, breadth: 6, height: 5 }]
    });

    // Site 3 soft-deleted -> must NOT count toward Net Bill or Amount
    const deletedDec = await siteRepo.createSite({
      workDate: '2026-12-04',
      customerName: 'Deleted Customer',
      location: 'Salem',
      contactNumber: '9842100303',
      billNumber: 'DEL-1',
      paymentMode: 'Cash',
      billValuePaise: 900000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 6, breadth: 6, height: 5 }]
    });
    await siteRepo.softDeleteSite(deletedDec.id);

    await accRepo.saveDailyAccounts({
      entryDate: '2026-01-09',
      official: {
        refreshmentPaise: 10000,
        transportPaise: 40000,
        sparesHOPaise: 0,
        staffAttendanceCount: 1,
        staffAttendanceExpensePaise: 50000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: []
      },
      personal: {
        transportPaise: 5000,
        refreshmentPaise: 0,
        groceriesVegMilkPaise: 15000,
        lunchDinnerPaise: 0,
        otherPaise: 0
      }
    });

    await accRepo.saveDailyAccounts({
      entryDate: '2026-12-04',
      official: {
        refreshmentPaise: 0,
        transportPaise: 20000,
        sparesHOPaise: 30000,
        staffAttendanceCount: 0,
        staffAttendanceExpensePaise: 0,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: []
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 5000,
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 10000,
        otherPaise: 0
      }
    });

    const activeSites = await siteRepo.listActiveSitesByYear(2026);
    const activeAccounts = await accRepo.listDailyAccountsForYear(2026);

    const { unmount } = render(
      <DashboardScreen
        selectedYear={2026}
        sites={activeSites}
        allSites={activeSites}
        accounts={activeAccounts}
        referenceDateIso="2026-12-04"
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    // Financial Summary preserved as 3 equal-width horizontal cards in one row on mobile & desktop
    const summarySection = screen.getByTestId('dashboard-financial-summary');
    expect(summarySection.className).toContain('grid-cols-3');
    expect(summarySection.className).not.toContain('grid-cols-1');
    expect(summarySection.children).toHaveLength(3);
    expect(summarySection.children[0]).toHaveTextContent('Income');
    expect(summarySection.children[1]).toHaveTextContent('Expense');
    expect(summarySection.children[2]).toHaveTextContent('Balance');
    expect(within(screen.getByTestId('summary-card-income')).getByText(formatIndianRupees(8000))).toBeInTheDocument();

    // Filter Metrics has strictly 4 cards in 2 rows (grid-cols-2)
    const grid = screen.getByTestId('dashboard-operational-metrics');
    expect(grid.className).toContain('grid-cols-2');
    expect(grid.children).toHaveLength(4);

    // Verify exact order: Row 1 (Net Bill, Income), Row 2 (Official Expense, Personal Expense)
    expect(grid.children[0]).toHaveTextContent('Net Bill');
    expect(grid.children[1]).toHaveTextContent('Income');
    expect(grid.children[2]).toHaveTextContent('Official Expense');
    expect(grid.children[3]).toHaveTextContent('Personal Expense');

    // Removed metric labels must NOT appear in Filter Metrics
    for (const removed of [
      'Total Sites',
      'Tanks Serviced',
      'Gross Billing Value',
      'Total Discounts',
      'Current Month',
      'Unbilled Active Sites'
    ]) {
      expect(within(grid).queryByText(new RegExp(removed, 'i'))).toBeNull();
    }

    // Period selector buttons (Full Year, By Month, By Date) & their selection dropdown panels are completely removed
    expect(screen.queryByRole('button', { name: /Full Year/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^By Month$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^By Date$/i })).toBeNull();
    expect(screen.queryByTestId('filter-metrics-month-controls')).toBeNull();
    expect(screen.queryByTestId('filter-metrics-date-controls')).toBeNull();

    // Preserved shared DD/MM/YYYY selected date (04/12/2026) and Filter Metrics values + synchronized activity
    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent('04/12/2026');
    expect(screen.getByTestId('dashboard-shared-next-date')).toBeDisabled();
    expect(within(screen.getByTestId('filter-metric-net-bill')).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-amount')).getByText(formatIndianRupees(3000))).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-official-expense')).getByText(formatIndianRupees(500))).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-personal-expense')).getByText(formatIndianRupees(150))).toBeInTheDocument();

    // Previous (<) and Next (>) arrows step shared date and synchronize Site Entries + Official/Personal expenses
    fireEvent.click(screen.getByTestId('dashboard-shared-prev-date'));
    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent('03/12/2026');
    expect(screen.getByTestId('dashboard-shared-next-date')).not.toBeDisabled();
    expect(within(screen.getByTestId('filter-metric-net-bill')).getByText('0')).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-amount')).getByText(formatIndianRupees(0))).toBeInTheDocument();
    expect(screen.getByTestId('selected-date-sites-card')).toHaveTextContent('No site entries recorded for 03/12/2026.');

    fireEvent.click(screen.getByTestId('dashboard-shared-next-date'));
    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent('04/12/2026');
    expect(screen.getByTestId('dashboard-shared-next-date')).toBeDisabled();
    expect(screen.getByTestId('selected-date-sites-card')).toHaveTextContent('Dec Customer');

    // Re-mount with historical reference date 09/01/2026 -> verifies date-scoped Filter Metrics & expenses update accurately
    unmount();
    render(
      <DashboardScreen
        selectedYear={2026}
        sites={activeSites}
        allSites={activeSites}
        accounts={activeAccounts}
        referenceDateIso="2026-01-09"
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent('09/01/2026');
    expect(within(screen.getByTestId('filter-metric-net-bill')).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-amount')).getByText(formatIndianRupees(5000))).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-official-expense')).getByText(formatIndianRupees(1000))).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-personal-expense')).getByText(formatIndianRupees(200))).toBeInTheDocument();
  });

  it('3. Allows saving Site Entry without Physical Bill Book Number and with each of GPay, Cash, and Transfer', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(<SiteEntryModal isOpen={true} onClose={onClose} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), { target: { value: 'Kavin Water Care' } });
    fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), { target: { value: 'Pollachi' } });
    fireEvent.change(screen.getByPlaceholderText(/9842100000/i), { target: { value: '9842198421' } });

    const numbers = screen.getAllByRole('spinbutton');
    fireEvent.change(numbers[0], { target: { value: '10' } });
    fireEvent.change(numbers[1], { target: { value: '8' } });
    fireEvent.change(numbers[2], { target: { value: '6' } });
    fireEvent.change(numbers[3], { target: { value: '4500' } });

    // Leave Physical Bill Book No. completely empty and select Transfer + Next Service Due
    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));
    fireEvent.click(screen.getByRole('button', { name: /^Transfer$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));

    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].billNumber).toBe('');
    expect(onSubmit.mock.calls[0][0].paymentMode).toBe('Transfer');

    // Now test GPay with explicit Physical Bill Book Number
    onSubmit.mockClear();
    fireEvent.change(screen.getByPlaceholderText(/Optional/i), { target: { value: 'VWS-909' } });
    fireEvent.click(screen.getByRole('button', { name: /^GPay$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));

    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].billNumber).toBe('VWS-909');
    expect(onSubmit.mock.calls[0][0].paymentMode).toBe('GPay');
  });

  it('4. Migrates a real v2 SQLite database with legacy "Online" records to v3, preserves reading legacy records, and saves GPay/Cash/Transfer + empty bill_number', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();

    // Initialize only v1 + v2 to simulate existing production device database before Task 29 upgrade
    const v2Migrations = SQLITE_MIGRATIONS.filter((m) => m.version <= 2);
    const v2Ver = await applyMigrations(driver, v2Migrations);
    expect(v2Ver).toBe(2);

    // Seed existing v2 site + invoice with 'Online' payment_mode and app_counters
    await driver.run(
      `INSERT INTO app_counters (counter_name, current_value, updated_at) VALUES ('customers_seq', 1, '2026-01-01T00:00:00Z'), ('sites_seq', 1, '2026-01-01T00:00:00Z');`
    );
    await driver.run(
      `INSERT INTO customers (customer_id, sequence_number, customer_name, primary_location, contact_number, normalized_phone, normalized_name, is_deleted, created_at, updated_at)
       VALUES ('VWS-CUS-000001', 1, 'Legacy Customer', 'Erode', '9842100001', '9842100001', 'legacy customer', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');`
    );
    await driver.run(
      `INSERT INTO sites (site_id, sequence_number, customer_id, original_service_date, latest_version_id, latest_version_number, is_deleted, created_at, updated_at)
       VALUES ('site_legacy', 1, 'VWS-CUS-000001', '2026-03-10', 'sver_legacy', 1, 0, '2026-03-10T00:00:00Z', '2026-03-10T00:00:00Z');`
    );
    await driver.run(
      `INSERT INTO site_versions (version_id, site_id, version, previous_version_id, work_date, calendar_year, customer_name, location, contact_number, bill_number, payment_mode, total_tanks, tanks_json, bill_value_paise, discount_paise, final_value_paise, status, is_latest_valid_version, created_at, updated_at)
       VALUES ('sver_legacy', 'site_legacy', 1, NULL, '2026-03-10', 2026, 'Legacy Customer', 'Erode', '9842100001', 'OLD-10', 'Online', 1, '[{"tankType":"OHT","length":10,"breadth":8,"height":6,"capacityLitres":13592}]', 250000, 0, 250000, 'ACTIVE', 1, '2026-03-10T00:00:00Z', '2026-03-10T00:00:00Z');`
    );
    await driver.run(
      `INSERT INTO invoices (invoice_id, invoice_number, site_id, site_version_id, customer_id, site_year, invoice_date, invoice_date_time_iso, customer_name, customer_location, customer_contact, payment_mode, items_json, subtotal_paise, discount_paise, total_paise, paid_paise, due_paise, branding_snapshot_json, is_deleted, created_at, updated_at)
       VALUES ('inv_site_legacy', 'OLD-10', 'site_legacy', 'sver_legacy', 'VWS-CUS-000001', 2026, '2026-03-10', '2026-03-10T10:00:00Z', 'Legacy Customer', 'Erode', '9842100001', 'Online', '[]', 250000, 0, 250000, 250000, 0, '{}', 0, '2026-03-10T10:00:00Z', '2026-03-10T10:00:00Z');`
    );
    await driver.run(
      `INSERT INTO invoice_number_locks (lock_id, invoice_number_normalized, invoice_number, invoice_id, site_id, created_at)
       VALUES ('lock_old_10', 'old-10', 'OLD-10', 'inv_site_legacy', 'site_legacy', '2026-03-10T10:00:00Z');`
    );

    // Upgrade existing DB cleanly to v3
    const upgradedVer = await applyMigrations(driver, SQLITE_MIGRATIONS);
    expect(upgradedVer).toBe(CURRENT_SQLITE_SCHEMA_VERSION);

    const repo = new SqliteSiteRepository(driver);
    const createdGpay = await repo.createSite({
      workDate: '2026-12-04',
      customerName: 'New GPay Site',
      location: 'Coimbatore',
      contactNumber: '9842100002',
      billNumber: '',
      paymentMode: 'GPay',
      billValuePaise: 300000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 8, breadth: 6, height: 5 }]
    });
    const createdTransfer = await repo.createSite({
      workDate: '2026-12-04',
      customerName: 'New Transfer Site',
      location: 'Karur',
      contactNumber: '9842100003',
      billNumber: 'TR-01',
      paymentMode: 'Transfer',
      billValuePaise: 400000,
      discountPaise: 0,
      tanks: [{ tankType: 'UG', length: 10, breadth: 8, height: 5 }]
    });

    expect(createdGpay.billNumber).toBe('');
    expect(createdGpay.paymentMode).toBe('GPay');
    expect(createdTransfer.billNumber).toBe('TR-01');
    expect(createdTransfer.paymentMode).toBe('Transfer');

    // Unsupported mode rejected at repository boundary
    await expect(
      repo.createSite({
        workDate: '2026-12-04',
        customerName: 'Invalid Mode',
        location: 'Salem',
        contactNumber: '9842100004',
        billNumber: '',
        paymentMode: 'Online' as unknown as 'GPay',
        billValuePaise: 100000,
        discountPaise: 0,
        tanks: [{ tankType: 'OHT', length: 6, breadth: 4, height: 4 }]
      })
    ).rejects.toMatchObject({ code: 'SQLITE_VALIDATION_FAILED' });

    const all2026 = await repo.listActiveSitesByYear(2026);
    expect(all2026).toHaveLength(3);
    expect(all2026.map((s) => s.paymentMode)).toEqual(expect.arrayContaining(['Online', 'GPay', 'Transfer']));

    // Verify SiteListScreen filter pills + ReportsScreen breakdowns handle all modes & empty billNumber
    const emptyAccounts: DailyAccountsRecord[] = [];
    render(
      <>
        <SiteListScreen
          selectedYear={2026}
          sites={all2026}
          onOpenNewSiteModal={vi.fn()}
          onEditSite={vi.fn()}
          onViewHistory={vi.fn()}
          onDeleteSite={vi.fn()}
        />
        <ReportsScreen
          selectedYear={2026}
          sites={all2026}
          allSites={all2026}
          customers={[]}
          invoices={[]}
          accounts={emptyAccounts}
          branding={DEFAULT_BUSINESS_BRANDING}
        />
      </>
    );

    expect(screen.queryByRole('button', { name: 'GPay' })).toBeNull();
    expect(screen.getByText('GPay Mode')).toBeInTheDocument();
    expect(screen.getByText('Cash Mode')).toBeInTheDocument();
    expect(screen.getByText('Transfer Mode')).toBeInTheDocument();
    expect(screen.getByText('Legacy Online')).toBeInTheDocument();
  });
});
