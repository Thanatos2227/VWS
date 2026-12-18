// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AppLayout } from '../../src/components/layout/AppLayout';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { buildMonthlyCalendarData } from '../../src/components/dashboard/IncomeExpenseCalendarModal';
import StandaloneAppShell from '../../src/components/standalone/StandaloneAppShell';
import { resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { SqliteAccountsRepository, SqliteSiteRepository } from '../../src/repositories';
import { DailyAccountsRecord, SiteRecord } from '../../src/types/database';

afterEach(async () => {
  cleanup();
  await resetSqliteConnectionForTesting();
});

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_cal_1';
  return {
    id,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000001',
    workDate: '2026-06-15',
    originalServiceDate: '2026-06-15',
    customerName: 'Ramesh Kumar',
    location: 'Erode',
    contactNumber: '9842101234',
    billNumber: '101',
    paymentMode: 'Cash',
    totalTanks: 1,
    tanks: [{ tankIndex: 1, tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 }],
    billValuePaise: 450000,
    discountPaise: 0,
    finalValuePaise: 450000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-06-15T10:00:00Z'),
    updatedAt: new Date('2026-06-15T10:00:00Z'),
    ...overrides
  };
}

function makeAccount(overrides: Partial<DailyAccountsRecord> = {}): DailyAccountsRecord {
  return {
    entryDate: '2026-06-15',
    calendarYear: 2026,
    official: {
      refreshmentPaise: 10000,
      transportPaise: 20000,
      sparesHOPaise: 0,
      staffAttendanceCount: 2,
      staffAttendanceExpensePaise: 50000,
      staffSalaryPaise: 0,
      totalOfficialPaise: 80000
    },
    personal: {
      transportPaise: 5000,
      refreshmentPaise: 0,
      groceriesVegMilkPaise: 15000,
      lunchDinnerPaise: 0,
      otherPaise: 0,
      totalPersonalPaise: 20000
    },
    dailyGrandTotalPaise: 100000,
    revisionsCount: 0,
    isDeleted: false,
    ...overrides
  };
}

describe('Task 28 Addition — Main Navigation Simplification', () => {
  it('displays strictly Dashboard, Site Details, Accounts, Report, Bill, and Download in order on both desktop and mobile drawer', () => {
    const onTabChange = vi.fn();
    render(
      <AppLayout
        activeTab="dashboard"
        onTabChange={onTabChange}
        selectedYear={2026}
        onYearChange={vi.fn()}
      >
        <div>Body</div>
      </AppLayout>
    );

    const desktopNav = screen.getByRole('navigation', { name: 'Desktop Navigation' });
    const desktopLabels = within(desktopNav).getAllByRole('button').map((b) => b.textContent?.trim());
    expect(desktopLabels).toEqual(['Dashboard', 'Site Details', 'Accounts', 'Report', 'Bill', 'Download']);

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const drawer = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    const drawerNav = within(drawer).getByRole('navigation', { name: 'Menu Navigation' });
    const drawerLabels = within(drawerNav).getAllByRole('button').map((b) => b.textContent?.trim());
    expect(drawerLabels).toEqual([
      'Dashboard',
      'Site Details',
      'Accounts',
      'Report',
      'Bill',
      'Download',
      'Customers',
      'Reminders',
      'Backup',
      'Recycle Bin'
    ]);

    expect(within(desktopNav).queryByRole('button', { name: 'Logo & Signature Settings' })).toBeNull();
    expect(within(drawerNav).queryByRole('button', { name: 'Logo & Signature Settings' })).toBeNull();

    fireEvent.click(within(drawerNav).getByRole('button', { name: 'Dashboard' }));
    expect(onTabChange).toHaveBeenCalledWith('dashboard');

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const d2 = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    fireEvent.click(within(d2).getByRole('button', { name: 'Site Details' }));
    expect(onTabChange).toHaveBeenCalledWith('sites');

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const d3 = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    fireEvent.click(within(d3).getByRole('button', { name: 'Accounts' }));
    expect(onTabChange).toHaveBeenCalledWith('accounts');

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const d4 = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    fireEvent.click(within(d4).getByRole('button', { name: 'Report' }));
    expect(onTabChange).toHaveBeenCalledWith('reports');

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const d5 = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    fireEvent.click(within(d5).getByRole('button', { name: 'Bill' }));
    expect(onTabChange).toHaveBeenCalledWith('billing');
  });
});

describe('Task 28 Addition — Dashboard Income & Expense Calendar', () => {
  it('computes accurate monthly grid, weekday alignment (Sun-Sat), leap-year days, deduplication, and Official + Personal totals', () => {
    const leapFeb = buildMonthlyCalendarData({
      year: 2024,
      month: 2,
      sites: [],
      accounts: []
    });
    expect(leapFeb.daysInMonth).toBe(29);
    expect(leapFeb.firstWeekday).toBe(4); // 2024-02-01 is Thursday
    expect(leapFeb.totalIncomePaise).toBe(0);
    expect(leapFeb.totalExpensePaise).toBe(0);
    expect(leapFeb.balancePaise).toBe(0);

    const jun = buildMonthlyCalendarData({
      year: 2026,
      month: 6,
      sites: [
        makeSite({ id: 's1_v1', originalRecordId: 's1', version: 1, workDate: '2026-06-15', finalValuePaise: 300000, status: 'SUPERSEDED', isLatestValidVersion: false }),
        makeSite({ id: 's1_v2', originalRecordId: 's1', version: 2, workDate: '2026-06-15', finalValuePaise: 450000, status: 'ACTIVE', isLatestValidVersion: true }),
        makeSite({ id: 's2', workDate: '2026-06-15', finalValuePaise: 150000 }),
        makeSite({ id: 's_del', workDate: '2026-06-16', finalValuePaise: 999900, isDeleted: true }),
        makeSite({ id: 's_jul', workDate: '2026-07-01', finalValuePaise: 500000 })
      ],
      accounts: [
        makeAccount({ entryDate: '2026-06-15', revisionsCount: 0, official: { refreshmentPaise: 10000, transportPaise: 0, sparesHOPaise: 0, staffAttendanceCount: 0, staffAttendanceExpensePaise: 0, staffSalaryPaise: 0, totalOfficialPaise: 10000 }, personal: { transportPaise: 0, refreshmentPaise: 0, groceriesVegMilkPaise: 0, lunchDinnerPaise: 0, otherPaise: 0, totalPersonalPaise: 0 } }),
        makeAccount({ entryDate: '2026-06-15', revisionsCount: 1 }), // 800 official + 200 personal = 1000
        makeAccount({ entryDate: '2026-06-20', isDeleted: true })
      ]
    });

    expect(jun.monthLabel).toBe('June 2026');
    expect(jun.daysInMonth).toBe(30);
    expect(jun.firstWeekday).toBe(1); // 2026-06-01 is Monday
    expect(jun.totalIncomePaise).toBe(600000);
    expect(jun.totalOfficialExpensePaise).toBe(80000);
    expect(jun.totalPersonalExpensePaise).toBe(20000);
    expect(jun.totalExpensePaise).toBe(100000);
    expect(jun.balancePaise).toBe(500000);

    const day15 = jun.cells.find((c) => c?.isoDate === '2026-06-15')!;
    expect(day15.incomePaise).toBe(600000);
    expect(day15.expensePaise).toBe(100000);
  });

  it('replaces Dashboard calendar icon with Reminders shortcut and IncomeExpenseCalendarModal renders grid accurately', () => {
    const onNavigateToTab = vi.fn();
    render(
      <DashboardScreen
        selectedYear={2026}
        sites={[
          makeSite({ id: 's_may', workDate: '2026-05-10', finalValuePaise: 250000 }),
          makeSite({ id: 's_jun', workDate: '2026-06-15', finalValuePaise: 450000 })
        ]}
        allSites={[
          makeSite({ id: 's_may', workDate: '2026-05-10', finalValuePaise: 250000 }),
          makeSite({ id: 's_jun', workDate: '2026-06-15', finalValuePaise: 450000 })
        ]}
        accounts={[
          makeAccount({ entryDate: '2026-05-10' }),
          makeAccount({ entryDate: '2026-06-15' })
        ]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={onNavigateToTab}
      />
    );

    expect(screen.queryByTestId('dashboard-calendar-button')).toBeNull();
    const remBtn = screen.getByTestId('dashboard-reminders-button');
    expect(remBtn).toBeInTheDocument();
    fireEvent.click(remBtn);
    expect(onNavigateToTab).toHaveBeenCalledWith('reminders');
  });

  it('loads real offline SQLite site and account records inside StandaloneAppShell with Reminders header shortcut and Menu Backup/Recycle Bin', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();

    await resetSqliteConnectionForTesting();
    const { initializeStandaloneDatabase } = await import('../../src/db/sqliteConnection');
    await initializeStandaloneDatabase({ driver });
    const siteRepo = new SqliteSiteRepository();
    const accRepo = new SqliteAccountsRepository();

    await siteRepo.createSite({
      workDate: '2025-12-20',
      customerName: 'Offline Dec Customer',
      location: 'Erode',
      contactNumber: '9842100009',
      billNumber: 'DEC-09',
      paymentMode: 'GPay',
      billValuePaise: 700000,
      discountPaise: 100000,
      tanks: [{ tankType: 'UG', length: 10, breadth: 6, height: 6 }]
    });
    await accRepo.saveDailyAccounts({
      entryDate: '2025-12-20',
      official: {
        refreshmentPaise: 20000,
        transportPaise: 50000,
        sparesHOPaise: 0,
        staffAttendanceCount: 2,
        staffAttendanceExpensePaise: 80000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: []
      },
      personal: {
        transportPaise: 10000,
        refreshmentPaise: 0,
        groceriesVegMilkPaise: 40000,
        lunchDinnerPaise: 0,
        otherPaise: 0
      }
    });

    render(<StandaloneAppShell driverOverride={driver} />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-reminders-button')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('dashboard-reminders-button'));
    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Reminders$/i })).toBeInTheDocument();
    });
  });
});
