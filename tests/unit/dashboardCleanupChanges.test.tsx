// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { DashboardScreen, calculateDashboardFinancialSummary } from '../../src/components/dashboard/DashboardScreen';
import { SiteListScreen } from '../../src/components/sites/SiteListScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository, SqliteInvoiceRepository, SqliteSiteRepository } from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import type { InvoiceRecord } from '../../src/types/database';
import { buildOutstandingPaymentDues } from '../../src/utils/dashboardAnalytics';
import { formatIsoDateToDisplayDDMMYYYY, getKolkataDateString } from '../../src/utils/kolkataDate';
import { formatIndianRupees } from '../../src/utils/money';

describe('VWS — Additional Client Dashboard Changes', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('removes ledger cards/shortcuts and Outstanding Payment Dues from Dashboard while retaining Next Due, date filtering, Filter Metrics, site details, expenses, Income, and underlying records', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const accRepo = new SqliteAccountsRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);

    const todayIst = getKolkataDateString();
    const todayDisplay = formatIsoDateToDisplayDDMMYYYY(todayIst);

    // Seed site with explicit manual 6_MONTH cycle + unpaid/partial invoice + official & personal expenses
    const savedSite = await siteRepo.createSite({
      workDate: todayIst,
      customerPrefix: 'Mr.',
      customerName: 'Aravindh Water Systems',
      location: 'Perundurai Main Road, Erode',
      contactNumber: '9842100777',
      billNumber: 'DC-101',
      paymentMode: 'GPay',
      billValuePaise: 500000,
      discountPaise: 50000,
      nextDueCycle: '6_MONTH',
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 500000 }]
    });

    const savedInvoice = await invRepo.createInvoiceForSite(savedSite.id);
    const partialInvoice: InvoiceRecord = {
      ...savedInvoice,
      paidPaise: 200000,
      duePaise: 250000
    };

    await accRepo.saveDailyAccounts({
      entryDate: todayIst,
      official: {
        refreshmentPaise: 0,
        transportPaise: 0,
        sparesHOPaise: 0,
        customEntries: [{ id: 'off_chemical', categoryName: 'Chlorine Powder', amountPaise: 40000 }],
        staffAttendanceCount: 0,
        staffAttendanceExpensePaise: 0,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: [],
        notes: 'Official today'
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 0,
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 0,
        otherPaise: 0,
        customEntries: [{ id: 'pers_coffee', categoryName: 'Tea & Coffee', amountPaise: 15000 }],
        notes: 'Personal today'
      }
    });

    const activeSites = await siteRepo.listAllActiveSites();
    const yearAccounts = await accRepo.listDailyAccountsForYear(Number(todayIst.slice(0, 4)));

    render(
      <DashboardScreen
        selectedYear={Number(todayIst.slice(0, 4))}
        sites={activeSites}
        allSites={activeSites}
        accounts={yearAccounts}
        invoices={[partialInvoice]}
        branding={DEFAULT_BUSINESS_BRANDING}
        referenceDateIso={todayIst}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    // 1. No ledger cards, ledger shortcuts, or Filter Metrics period selector on Home/Dashboard
    expect(screen.queryByTestId('dashboard-card-sites')).toBeNull();
    expect(screen.queryByTestId('dashboard-card-accounts')).toBeNull();
    expect(screen.queryByText(/Site Details & Customer Ledger/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /View Sites Table/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /View Accounts Ledger/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /Full Year/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^By Month$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^By Date$/i })).toBeNull();
    expect(screen.queryByTestId('filter-metrics-month-controls')).toBeNull();
    expect(screen.queryByTestId('filter-metrics-date-controls')).toBeNull();

    // 2. Consolidated site-wise Pending Dues rendered on Home/Dashboard without duplicate Customer tab
    const pendingCard = screen.getByTestId('dashboard-pending-dues-section');
    expect(pendingCard).toHaveTextContent('Aravindh Water Systems');
    expect(pendingCard).toHaveTextContent(/2,500/);
    expect(screen.queryByTestId('dashboard-pending-tab-customer')).toBeNull();

    // 3. Distant >15-day Next Due reminder is excluded from Dashboard indicator, while full Next Due tab retains 6-Month reminder
    expect(screen.queryByTestId('dashboard-next-due-overview-card')).toBeNull();

    // 6. Retained Financial Summary (Income), Filter Metrics, date nav, Selected Date Summary (sites & expenses), Recent Site Details
    expect(within(screen.getByTestId('summary-card-income')).getByText(formatIndianRupees(4500))).toBeInTheDocument();
    expect(within(screen.getByTestId('summary-card-expense')).getByText(formatIndianRupees(550))).toBeInTheDocument();
    expect(within(screen.getByTestId('summary-card-balance')).getByText(formatIndianRupees(3950))).toBeInTheDocument();

    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent(todayDisplay);
    expect(within(screen.getByTestId('filter-metric-net-bill')).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-amount')).getByText(formatIndianRupees(4500))).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-official-expense')).getByText(formatIndianRupees(400))).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-personal-expense')).getByText(formatIndianRupees(150))).toBeInTheDocument();

    expect(screen.getByTestId('selected-date-sites-card')).toHaveTextContent('Mr. Aravindh Water Systems');
    expect(screen.getByTestId('selected-date-official-expenses-card')).toHaveTextContent('Chlorine Powder');
    expect(screen.getByTestId('selected-date-personal-expenses-card')).toHaveTextContent('Tea & Coffee');
    expect(screen.getByTestId('recent-site-details-section')).toHaveTextContent('Aravindh Water Systems');

    // Navigate into Next Due tab and confirm manual cycle entry renders properly
    fireEvent.click(screen.getByTestId('dashboard-tab-next-due'));
    const nextDuePanel = screen.getByTestId('next-due-panel');
    expect(nextDuePanel).toHaveTextContent('Mr. Aravindh Water Systems');
    expect(nextDuePanel).toHaveTextContent('Six-Month Service');
    expect(nextDuePanel).toHaveTextContent('6-Month: 1');
    expect(nextDuePanel).toHaveTextContent('1-Year: 0');

    // 4 & 5. Verify separate ledger screens, SQLite records, and financial calculations remain completely intact
    expect(await siteRepo.listAllActiveSites()).toHaveLength(1);
    expect(await invRepo.listInvoices()).toHaveLength(1);
    const duesMath = buildOutstandingPaymentDues({ sites: activeSites, invoices: [partialInvoice] });
    expect(duesMath.totalOutstandingPaise).toBe(250000);
    const dashMath = calculateDashboardFinancialSummary(activeSites, yearAccounts);
    expect(dashMath.incomePaise).toBe(450000);
    expect(dashMath.officialExpensePaise).toBe(40000);
    expect(dashMath.personalExpensePaise).toBe(15000);

    cleanup();
    render(
      <AccountsScreen
        selectedYear={Number(todayIst.slice(0, 4))}
        accounts={yearAccounts}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );
    expect(screen.getByRole('heading', { name: /^Daily Accounts$/i })).toBeInTheDocument();

    cleanup();
    render(
      <SiteListScreen
        selectedYear={Number(todayIst.slice(0, 4))}
        sites={activeSites}
        allSites={activeSites}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenNewSiteModal={vi.fn()}
        onEditSite={vi.fn()}
        onViewHistory={vi.fn()}
        onDeleteSite={vi.fn()}
      />
    );
    expect(screen.getByRole('heading', { name: /^Site Details$/i })).toBeInTheDocument();
  });
});
