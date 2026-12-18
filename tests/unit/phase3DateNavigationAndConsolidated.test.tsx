// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { SiteListScreen } from '../../src/components/sites/SiteListScreen';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository, SqliteSiteRepository } from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { formatIndianRupees } from '../../src/utils/money';
import {
  canStepDateForward,
  canStepMonthForward,
  formatIsoDateToDisplayDDMMYYYY,
  formatIsoMonthToDisplayMMYYYY,
  getKolkataDateString,
  shiftIsoDateByDays,
  shiftIsoDateByMonths,
  shiftYearMonthByMonths
} from '../../src/utils/kolkataDate';

describe('Phase 3 — Date Navigation, DD/MM/YYYY Display, Daily Accounts & Consolidated Ledger', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1. Formats DD/MM/YYYY & MM/YYYY accurately and handles leap years, month/year boundaries, and future-date bounds', () => {
    expect(formatIsoDateToDisplayDDMMYYYY('2026-12-09')).toBe('09/12/2026');
    expect(formatIsoDateToDisplayDDMMYYYY('2024-02-29')).toBe('29/02/2024');
    expect(formatIsoMonthToDisplayMMYYYY('2026-12')).toBe('12/2026');

    // Leap year date stepping
    expect(shiftIsoDateByDays('2024-02-28', 1)).toBe('2024-02-29');
    expect(shiftIsoDateByDays('2024-02-29', 1)).toBe('2024-03-01');
    expect(shiftIsoDateByDays('2024-03-01', -1)).toBe('2024-02-29');
    expect(shiftIsoDateByDays('2025-03-01', -1)).toBe('2025-02-28');

    // Month stepping with clamping for leap / non-leap Feb
    expect(shiftIsoDateByMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(shiftIsoDateByMonths('2025-01-31', 1)).toBe('2025-02-28');

    // Dec <-> Jan year boundary transitions
    expect(shiftIsoDateByDays('2025-12-31', 1)).toBe('2026-01-01');
    expect(shiftIsoDateByDays('2026-01-01', -1)).toBe('2025-12-31');
    expect(shiftIsoDateByMonths('2025-12-15', 1)).toBe('2026-01-15');
    expect(shiftIsoDateByMonths('2026-01-15', -1)).toBe('2025-12-15');
    expect(shiftYearMonthByMonths('2025-12', 1)).toBe('2026-01');
    expect(shiftYearMonthByMonths('2026-01', -1)).toBe('2025-12');

    // Future date prevention bounds
    expect(shiftIsoDateByDays('2026-12-09', 1, { maxDate: '2026-12-09' })).toBe('2026-12-09');
    expect(canStepDateForward('2026-12-09', '2026-12-09')).toBe(false);
    expect(canStepDateForward('2026-12-08', '2026-12-09')).toBe(true);
    expect(canStepMonthForward('2026-12', '2026-12')).toBe(false);
    expect(canStepMonthForward('2026-11', '2026-12')).toBe(true);
  });

  it('2. Renders DD/MM/YYYY dates and arrow-based date/month navigation in Recent Site Details & Site Details with historical cross-year retrieval', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    await siteRepo.createSite({
      workDate: '2025-12-31',
      customerName: 'Dec Boundary Site',
      location: 'Erode',
      contactNumber: '9842100011',
      billNumber: 'DEC-31',
      paymentMode: 'GPay',
      billValuePaise: 400000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 8, breadth: 6, height: 5 }]
    });
    await siteRepo.createSite({
      workDate: '2024-02-29',
      customerName: 'Leap Day Site',
      location: 'Salem',
      contactNumber: '9842100022',
      billNumber: 'FEB-29',
      paymentMode: 'Cash',
      billValuePaise: 500000,
      discountPaise: 0,
      tanks: [{ tankType: 'UG', length: 10, breadth: 6, height: 5 }]
    });
    await siteRepo.createSite({
      workDate: '2026-12-09',
      customerName: 'Today Site',
      location: 'Coimbatore',
      contactNumber: '9842100033',
      billNumber: 'DEC-09',
      paymentMode: 'Transfer',
      billValuePaise: 600000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6 }]
    });

    const allSites = [
      ...(await siteRepo.listActiveSitesByYear(2026)),
      ...(await siteRepo.listActiveSitesByYear(2025)),
      ...(await siteRepo.listActiveSitesByYear(2024))
    ];
    const sites2026 = allSites.filter((s) => s.calendarYear === 2026);
    const todayIst = getKolkataDateString();

    render(
      <DashboardScreen
        selectedYear={2026}
        sites={sites2026}
        allSites={allSites}
        accounts={[]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    const recentSection = screen.getByTestId('recent-site-details-section');
    // Shows DD/MM/YYYY instead of raw 2026-12-09
    expect(within(recentSection).getAllByText('09/12/2026').length).toBeGreaterThan(0);
    expect(within(recentSection).queryByText('2026-12-09')).toBeNull();

    // No calendar popup opened; Next date/month disabled when at todayIst
    if (todayIst === '2026-12-09') {
      expect(screen.getByTestId('recent-site-nav-next-date')).toBeDisabled();
      expect(screen.getByTestId('recent-site-nav-next-month')).toBeDisabled();
    }
    expect(screen.queryByRole('dialog')).toBeNull();

    // Step backward across month boundary from Dec 2026 -> Nov 2026 -> ... -> Dec 2025
    for (let i = 0; i < 12; i++) {
      fireEvent.click(screen.getByTestId('recent-site-nav-prev-month'));
    }
    expect(screen.getByTestId('recent-site-nav-month-label')).toHaveTextContent('Dec 2025');
    expect(within(recentSection).getAllByText('Dec Boundary Site').length).toBeGreaterThan(0);
    expect(within(recentSection).getAllByText('31/12/2025').length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).toBeNull();

    // Step next month from Dec 2025 -> Jan 2026 across Dec/Jan boundary
    fireEvent.click(screen.getByTestId('recent-site-nav-next-month'));
    expect(screen.getByTestId('recent-site-nav-month-label')).toHaveTextContent('Jan 2026');

    // Return to All
    fireEvent.click(screen.getByTestId('recent-site-nav-all-button'));
    expect(within(recentSection).getAllByText('Today Site').length).toBeGreaterThan(0);

    cleanup();

    // Also verify SiteListScreen formats DD/MM/YYYY in rows and supports All | Date (DD MMM) | Month (MMM YYYY) navigation
    render(
      <SiteListScreen
        selectedYear={2026}
        sites={sites2026}
        allSites={allSites}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenNewSiteModal={vi.fn()}
        onEditSite={vi.fn()}
        onViewHistory={vi.fn()}
        onDeleteSite={vi.fn()}
      />
    );
    expect(screen.getAllByText('09/12/2026').length).toBeGreaterThan(0);
    expect(screen.queryByText('2026-12-09')).toBeNull();

    // Step back from Dec 9 to Dec 8 via date arrow -> empty, then step forward back to Dec 9
    const currentDateText = screen.getByTestId('site-list-nav-date-label').textContent || '';
    fireEvent.click(screen.getByTestId('site-list-nav-prev-date'));
    expect(screen.getByTestId('site-list-nav-date-label').textContent).not.toBe(currentDateText);
    fireEvent.click(screen.getByTestId('site-list-nav-next-date'));
    expect(screen.getByTestId('site-list-nav-date-label').textContent).toBe(currentDateText);
    fireEvent.click(screen.getByTestId('site-list-nav-all-button'));
    expect(screen.getAllByText('Today Site').length).toBeGreaterThan(0);
  });

  it('3. Replaces date calendar popup with arrows in Daily Accounts, renames Annual Rollup Ledger to Consolidated, and reconciles Official + Personal Expenses', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const accRepo = new SqliteAccountsRepository(driver);
    await accRepo.saveDailyAccounts({
      entryDate: '2025-12-31',
      official: {
        refreshmentPaise: 15000,
        transportPaise: 25000,
        sparesHOPaise: 0,
        staffAttendanceCount: 2,
        staffAttendanceExpensePaise: 80000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 100000,
        salaryEntries: [],
        notes: 'Year end 2025'
      },
      personal: {
        transportPaise: 5000,
        refreshmentPaise: 5000,
        groceriesVegMilkPaise: 10000,
        lunchDinnerPaise: 0,
        otherPaise: 0,
        notes: 'Personal dec 31'
      }
    });

    await accRepo.saveDailyAccounts({
      entryDate: '2026-01-01',
      official: {
        refreshmentPaise: 10000,
        transportPaise: 30000,
        sparesHOPaise: 20000,
        staffAttendanceCount: 1,
        staffAttendanceExpensePaise: 40000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 200000,
        salaryEntries: [],
        notes: 'New year 2026'
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 10000,
        groceriesVegMilkPaise: 20000,
        lunchDinnerPaise: 15000,
        otherPaise: 5000,
        notes: 'Personal jan 01'
      }
    });

    const accounts2025 = await accRepo.listDailyAccountsForYear(2025);
    const accounts2026 = await accRepo.listDailyAccountsForYear(2026);
    const onYearChange = vi.fn();

    const AccountsHarness: React.FC<{ year: number }> = ({ year }) => (
      <AccountsScreen
        selectedYear={year}
        accounts={year === 2025 ? accounts2025 : accounts2026}
        branding={DEFAULT_BUSINESS_BRANDING}
        initialSelectedDate="2026-01-01"
        onYearChange={(nextYear) => {
          onYearChange(nextYear);
        }}
      />
    );

    const { container, rerender } = render(<AccountsHarness year={2026} />);

    // No native <input type="date"> calendar popup exists in Daily Accounts
    expect(container.querySelector('input[type="date"]')).toBeNull();
    expect(screen.getByTestId('accounts-date-nav-date-label')).toHaveTextContent('01/01/2026');
    expect(screen.getByTestId('accounts-date-nav-month-label')).toHaveTextContent('Jan 2026 (01/2026)');
    expect(screen.getByRole('button', { name: /^Save Daily Accounts$/i })).toBeInTheDocument();

    // Step backward across Jan/Dec year boundary: 01/01/2026 -> 31/12/2025
    fireEvent.click(screen.getByTestId('accounts-date-nav-prev-date'));
    expect(screen.getByTestId('accounts-date-nav-date-label')).toHaveTextContent('31/12/2025');
    expect(screen.getByTestId('accounts-date-nav-month-label')).toHaveTextContent('Dec 2025 (12/2025)');
    expect(onYearChange).toHaveBeenCalledWith(2025);
    rerender(<AccountsHarness year={2025} />);

    // SQLite / year switch loads historical 2025-12-31 entry cleanly
    await waitFor(() => {
      expect(screen.getByDisplayValue('Year end 2025')).toBeInTheDocument();
    });

    // Step forward back to 01/01/2026 via Next Date arrow
    fireEvent.click(screen.getByTestId('accounts-date-nav-next-date'));
    expect(screen.getByTestId('accounts-date-nav-date-label')).toHaveTextContent('01/01/2026');
    expect(onYearChange).toHaveBeenCalledWith(2026);
    rerender(<AccountsHarness year={2026} />);

    // Tab renamed from Annual Rollup Ledger -> Consolidated
    expect(screen.queryByRole('button', { name: /Annual Rollup Ledger/i })).toBeNull();
    const consolidatedTab = screen.getByRole('button', { name: /^Consolidated$/i });
    fireEvent.click(consolidatedTab);

    const consolidatedSection = screen.getByTestId('consolidated-ledger-section');
    // Zero "Annual" terminology inside Consolidated
    expect(within(consolidatedSection).queryByText(/Annual/i)).toBeNull();
    expect(within(consolidatedSection).queryByText(/Total Staff Salary/i)).toBeNull();
    expect(within(consolidatedSection).queryByText(/Grand Total/i)).toBeNull();

    // Only Official Expenses and Personal Expenses displayed independently, matching SQLite exact totals
    // 2026-01-01 official: 100 + 300 + 200 + 400(hist attendance) + 2000(salary) = ₹3,000.00
    // 2026-01-01 personal: 100 + 200 + 150 + 50 = ₹500.00
    const offCard = screen.getByTestId('consolidated-official-card');
    const persCard = screen.getByTestId('consolidated-personal-card');
    expect(offCard).toHaveTextContent('Official Expenses');
    expect(offCard).toHaveTextContent(formatIndianRupees(3000));
    expect(persCard).toHaveTextContent('Personal Expenses');
    expect(persCard).toHaveTextContent(formatIndianRupees(500));

    // DD/MM/YYYY date and MM/YYYY month formatting in Consolidated
    expect(within(consolidatedSection).getAllByText('01/01/2026').length).toBeGreaterThan(0);
    expect(within(consolidatedSection).getByText('Jan 2026 (01/2026)')).toBeInTheDocument();
    expect(within(consolidatedSection).queryByText('2026-01-01')).toBeNull();
  });
});
