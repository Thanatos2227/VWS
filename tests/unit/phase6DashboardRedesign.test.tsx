// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository, SqliteSiteRepository } from '../../src/repositories';
import type { InvoiceRecord, SiteRecord } from '../../src/types/database';
import { buildOutstandingPaymentDues, type PaymentRecordInput } from '../../src/utils/dashboardAnalytics';
import { formatIsoDateToDisplayDDMMYYYY, getKolkataDateString } from '../../src/utils/kolkataDate';
import { formatIndianRupees } from '../../src/utils/money';

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_p6_default';
  return {
    id,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000001',
    workDate: '2026-12-09',
    originalServiceDate: '2026-12-09',
    customerPrefix: 'Mr.',
    customerName: 'Aravindhan',
    location: 'Perundurai Road, Erode',
    contactNumber: '9842100001',
    billNumber: 'P6-001',
    paymentMode: 'GPay',
    totalTanks: 1,
    tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, capacityLitres: 11327 }],
    billValuePaise: 300000,
    discountPaise: 0,
    finalValuePaise: 300000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-12-09T09:00:00Z'),
    updatedAt: new Date('2026-12-09T09:00:00Z'),
    ...overrides
  };
}

function makeInvoice(overrides: Partial<InvoiceRecord> = {}): InvoiceRecord {
  const stableSiteId = overrides.stableSiteId || overrides.siteId || 'site_p6_default';
  return {
    invoiceId: overrides.invoiceId || `inv_${stableSiteId}`,
    invoiceNumber: overrides.invoiceNumber || 'P6-001',
    customerId: 'VWS-CUS-000001',
    stableSiteId,
    siteId: stableSiteId,
    siteYear: 2026,
    invoiceDate: '2026-12-09',
    invoiceDateTimeIso: '2026-12-09T09:00:00Z',
    customerPrefix: 'Mr.',
    customerName: 'Aravindhan',
    customerLocation: 'Perundurai Road, Erode',
    customerContact: '9842100001',
    paymentMode: 'GPay',
    items: [],
    subtotalPaise: 300000,
    discountPaise: 0,
    totalPaise: 300000,
    paidPaise: 300000,
    duePaise: 0,
    brandingSnapshot: {
      businessName: 'Vetri Water Solutions',
      brandTagline: 'Vetri Water Solutions',
      franchiseLabel: '',
      serviceAreas: 'Erode',
      phoneNumber: '9994233342',
      servicesList: ['Water Tank Cleaning'],
      thankYouMessage: 'Thank you for choosing Vetri Water Solutions.',
      authorizedSignatoryLabel: 'Authorized Signatory',
      logoDataUrl: null,
      signatureDataUrl: null
    },
    isDeleted: false,
    createdAt: new Date('2026-12-09T09:00:00Z'),
    updatedAt: new Date('2026-12-09T09:00:00Z'),
    ...overrides
  };
}

describe('Phase 6 — Dashboard Shared Date Filtering, Expenses, Colour Scheme & Payment Dues', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1. Defaults to Kolkata/IST today in DD/MM/YYYY, navigates with < and > arrows without future dates, refreshes sites & expenses together, and applies colour scheme', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const accRepo = new SqliteAccountsRepository(driver);

    const todayIst = getKolkataDateString();
    const expectedTodayDisplay = formatIsoDateToDisplayDDMMYYYY(todayIst);

    // Compute previous day ("yesterday") purely in Kolkata date arithmetic
    const yUtc = Date.UTC(
      Number(todayIst.slice(0, 4)),
      Number(todayIst.slice(5, 7)) - 1,
      Number(todayIst.slice(8, 10)) - 1
    );
    const yesterdayIso = new Date(yUtc).toISOString().slice(0, 10);
    const yesterdayDisplay = formatIsoDateToDisplayDDMMYYYY(yesterdayIso);

    const twoDaysAgoUtc = Date.UTC(
      Number(todayIst.slice(0, 4)),
      Number(todayIst.slice(5, 7)) - 1,
      Number(todayIst.slice(8, 10)) - 2
    );
    const emptyDayIso = new Date(twoDaysAgoUtc).toISOString().slice(0, 10);
    const emptyDayDisplay = formatIsoDateToDisplayDDMMYYYY(emptyDayIso);

    // Seed 2 site entries & Official + Personal expenses on yesterday, 1 site on today, and 0 entries on emptyDay
    await siteRepo.createSite({
      workDate: todayIst,
      customerPrefix: 'Mrs.',
      customerName: 'Kavitha Devi',
      location: 'Avinashi Road',
      contactNumber: '9842100111',
      billNumber: 'P6-T1',
      paymentMode: 'GPay',
      billValuePaise: 250000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5 }]
    });

    await siteRepo.createSite({
      workDate: yesterdayIso,
      customerPrefix: 'Mr.',
      customerName: 'Senthil Kumar',
      location: 'Erode Town',
      contactNumber: '9842100222',
      billNumber: 'P6-Y1',
      paymentMode: 'Cash',
      billValuePaise: 300000,
      discountPaise: 0,
      tanks: [{ tankType: 'UG', length: 8, breadth: 6, height: 5 }]
    });
    await siteRepo.createSite({
      workDate: yesterdayIso,
      customerPrefix: 'Ms.',
      customerName: 'Priya Menon',
      location: 'Tiruppur',
      contactNumber: '9842100333',
      billNumber: 'P6-Y2',
      paymentMode: 'Transfer',
      billValuePaise: 200000,
      discountPaise: 0,
      tanks: [{ tankType: 'Sintex', measurementMode: 'SINTEX', length: 0, breadth: 0, height: 0, capacityLitres: 1000 }]
    });

    await accRepo.saveDailyAccounts({
      entryDate: yesterdayIso,
      official: {
        refreshmentPaise: 0,
        transportPaise: 0,
        sparesHOPaise: 0,
        customEntries: [
          { id: 'off_fuel', categoryName: 'Diesel & Van Fuel', amountPaise: 45000 },
          { id: 'off_pump', categoryName: 'Pump Seal Spares', amountPaise: 30000 }
        ],
        staffAttendanceCount: 0,
        staffAttendanceExpensePaise: 0,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 50000,
        salaryEntries: [],
        notes: 'Yesterday official'
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 0,
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 0,
        otherPaise: 0,
        customEntries: [
          { id: 'pers_milk', categoryName: 'Milk & Groceries', amountPaise: 18000 },
          { id: 'pers_tiffin', categoryName: 'Evening Snacks', amountPaise: 12000 }
        ],
        notes: 'Yesterday personal'
      }
    });

    const activeSites = await siteRepo.listAllActiveSites();
    const accounts2026 = await accRepo.listDailyAccountsForYear(Number(todayIst.slice(0, 4)));

    render(
      <DashboardScreen
        selectedYear={Number(todayIst.slice(0, 4))}
        sites={activeSites}
        allSites={activeSites}
        accounts={accounts2026}
        invoices={[]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    // Defaults to today's Kolkata/IST date formatted as DD/MM/YYYY, with Next arrow disabled
    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent(expectedTodayDisplay);
    expect(screen.getByTestId('dashboard-shared-next-date')).toBeDisabled();
    expect(within(screen.getByTestId('filter-metric-net-bill')).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-amount')).getByText(formatIndianRupees(2500))).toBeInTheDocument();

    // Colour scheme verification: Daily Accounts & Expenses = light blue (sky-50), Site Details = light orange (orange-50), Income = light green (emerald-50)
    expect(screen.getByTestId('filter-metric-official-expense').className).toContain('bg-sky-50');
    expect(screen.getByTestId('filter-metric-personal-expense').className).toContain('bg-sky-50');
    expect(screen.getByTestId('selected-date-official-expenses-card').className).toContain('bg-sky-50');
    expect(screen.getByTestId('selected-date-personal-expenses-card').className).toContain('bg-sky-50');

    expect(screen.getByTestId('filter-metric-net-bill').className).toContain('bg-orange-50');
    expect(screen.getByTestId('selected-date-sites-card').className).toContain('bg-orange-50');
    expect(screen.getByTestId('recent-site-details-section').className).toContain('bg-orange-50');

    expect(screen.getByTestId('summary-card-income').className).toContain('bg-emerald-50');
    expect(screen.getByTestId('filter-metric-amount').className).toContain('bg-emerald-50');

    // Step backward to yesterday via shared < arrow -> Next arrow re-enables, Filter Metrics + Site Entries + Official/Personal expenses all update together!
    fireEvent.click(screen.getByTestId('dashboard-shared-prev-date'));
    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent(yesterdayDisplay);
    expect(screen.getByTestId('dashboard-shared-next-date')).not.toBeDisabled();

    // Filter Metrics row totals for yesterday (2 sites = ₹5,000, Official = ₹1,250, Personal = ₹300)
    expect(within(screen.getByTestId('filter-metric-net-bill')).getByText('2')).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-amount')).getByText(formatIndianRupees(5000))).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-official-expense')).getByText(formatIndianRupees(1250))).toBeInTheDocument();
    expect(within(screen.getByTestId('filter-metric-personal-expense')).getByText(formatIndianRupees(300))).toBeInTheDocument();

    // Shared Selected Date Activity shows BOTH multiple site entries AND Official + Personal descriptions & amounts
    const sitesCard = screen.getByTestId('selected-date-sites-card');
    expect(sitesCard).toHaveTextContent('Mr. Senthil Kumar');
    expect(sitesCard).toHaveTextContent('Ms. Priya Menon');
    expect(sitesCard).toHaveTextContent(formatIndianRupees(5000));

    const offCard = screen.getByTestId('selected-date-official-expenses-card');
    expect(offCard).toHaveTextContent('Diesel & Van Fuel');
    expect(offCard).toHaveTextContent(formatIndianRupees(450));
    expect(offCard).toHaveTextContent('Pump Seal Spares');
    expect(offCard).toHaveTextContent(formatIndianRupees(300));
    expect(offCard).toHaveTextContent('Staff Monthly Salary');
    expect(offCard).toHaveTextContent(formatIndianRupees(500));

    const persCard = screen.getByTestId('selected-date-personal-expenses-card');
    expect(persCard).toHaveTextContent('Milk & Groceries');
    expect(persCard).toHaveTextContent(formatIndianRupees(180));
    expect(persCard).toHaveTextContent('Evening Snacks');
    expect(persCard).toHaveTextContent(formatIndianRupees(120));

    // Step backward to emptyDay -> empty states display for sites, official expenses, and personal expenses
    fireEvent.click(screen.getByTestId('dashboard-shared-prev-date'));
    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent(emptyDayDisplay);
    expect(screen.getByTestId('selected-date-sites-card')).toHaveTextContent(
      `No site entries recorded for ${emptyDayDisplay}.`
    );
    expect(screen.getByTestId('selected-date-official-expenses-card')).toHaveTextContent(
      `No official expenses recorded for ${emptyDayDisplay}.`
    );
    expect(screen.getByTestId('selected-date-personal-expenses-card')).toHaveTextContent(
      `No personal expenses recorded for ${emptyDayDisplay}.`
    );

    // Step forward twice via > arrow returns to today and prevents stepping further into future
    fireEvent.click(screen.getByTestId('dashboard-shared-next-date'));
    fireEvent.click(screen.getByTestId('dashboard-shared-next-date'));
    expect(screen.getByTestId('filter-metrics-date-display')).toHaveTextContent(expectedTodayDisplay);
    expect(screen.getByTestId('dashboard-shared-next-date')).toBeDisabled();
  });

  it('2. Calculates authoritative payment dues: excludes fully paid & superseded records, aggregates partial/multiple payments, and renders empty state when settled', () => {
    const sites: SiteRecord[] = [
      // Fully paid site (with completed service due today 2026-12-09 so 15-day Next Due indicator renders distinctly)
      makeSite({ id: 's_paid', sequenceNumber: 1, siteNumber: 1, customerId: 'VWS-CUS-000010', workDate: '2026-06-09', originalServiceDate: '2026-06-09', nextDueCycle: '6_MONTH', customerName: 'Settled Owner', billValuePaise: 200000, finalValuePaise: 200000 }),
      // Partially paid site (total 5000, paid 2000 + 1000 via payments = 3000 -> due 2000)
      makeSite({ id: 's_partial', sequenceNumber: 2, siteNumber: 2, customerPrefix: 'Mrs.', customerName: 'Anitha Rao', billValuePaise: 500000, finalValuePaise: 500000, contactNumber: '9842100022' }),
      // Unpaid site (total 3500, paid 0 -> due 3500)
      makeSite({ id: 's_unpaid', sequenceNumber: 3, siteNumber: 3, customerPrefix: 'Mr.', customerName: 'Velmurugan', billValuePaise: 350000, finalValuePaise: 350000, contactNumber: '9842100033' }),
      // Superseded version only (never active) -> invoice must not create due
      makeSite({ id: 's_sup', originalRecordId: 's_sup', sequenceNumber: 4, siteNumber: 4, version: 1, status: 'SUPERSEDED', isLatestValidVersion: false, billValuePaise: 900000, finalValuePaise: 900000 })
    ];

    const invoices: InvoiceRecord[] = [
      makeInvoice({ invoiceId: 'inv_1', invoiceNumber: 'R-101', stableSiteId: 's_paid', siteId: 's_paid', customerName: 'Settled Owner', totalPaise: 200000, paidPaise: 200000, duePaise: 0 }),
      makeInvoice({ invoiceId: 'inv_2', invoiceNumber: 'R-102', stableSiteId: 's_partial', siteId: 's_partial', customerPrefix: 'Mrs.', customerName: 'Anitha Rao', customerContact: '9842100022', totalPaise: 500000, paidPaise: 200000, duePaise: 300000 }),
      makeInvoice({ invoiceId: 'inv_3', invoiceNumber: 'R-103', stableSiteId: 's_unpaid', siteId: 's_unpaid', customerPrefix: 'Mr.', customerName: 'Velmurugan', customerContact: '9842100033', totalPaise: 350000, paidPaise: 0, duePaise: 350000 }),
      makeInvoice({ invoiceId: 'inv_4', invoiceNumber: 'R-104', stableSiteId: 's_sup', siteId: 's_sup', customerName: 'Superseded Record', totalPaise: 900000, paidPaise: 0, duePaise: 900000 })
    ];

    // Second installment of ₹1,000 (100000 paise) explicitly marked INCREMENTAL + duplicate paymentId safeguard
    const payments: PaymentRecordInput[] = [
      { paymentId: 'pay_1', invoiceId: 'inv_2', stableSiteId: 's_partial', amountPaise: 100000, allocation: 'INCREMENTAL' },
      { paymentId: 'pay_1', invoiceId: 'inv_2', stableSiteId: 's_partial', amountPaise: 100000, allocation: 'INCREMENTAL' }
    ];

    const dues = buildOutstandingPaymentDues({ sites, invoices, payments });
    expect(dues.items).toHaveLength(2);
    expect(dues.partiallyPaidCount).toBe(1);
    expect(dues.unpaidCount).toBe(1);
    expect(dues.totalOutstandingPaise).toBe(200000 + 350000);

    const partialItem = dues.items.find((d) => d.stableSiteId === 's_partial')!;
    expect(partialItem.billTotalPaise).toBe(500000);
    expect(partialItem.paidPaise).toBe(300000);
    expect(partialItem.outstandingPaise).toBe(200000);
    expect(partialItem.statusLabel).toBe('Partially Paid');

    const unpaidItem = dues.items.find((d) => d.stableSiteId === 's_unpaid')!;
    expect(unpaidItem.billTotalPaise).toBe(350000);
    expect(unpaidItem.paidPaise).toBe(0);
    expect(unpaidItem.outstandingPaise).toBe(350000);
    expect(unpaidItem.statusLabel).toBe('Unpaid');

    // Dashboard omits removed ledger cards/shortcuts and Outstanding Payment Dues while preserving Next Due
    const { rerender } = render(
      <DashboardScreen
        selectedYear={2026}
        sites={sites}
        allSites={sites}
        accounts={[]}
        invoices={invoices}
        payments={payments}
        referenceDateIso="2026-12-09"
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
        onOpenSiteRecord={vi.fn()}
      />
    );

    expect(screen.queryByTestId('dashboard-payment-dues-section')).toBeNull();
    expect(screen.queryByTestId('dashboard-card-sites')).toBeNull();
    expect(screen.queryByTestId('dashboard-card-accounts')).toBeNull();
    expect(screen.queryByText(/Site Details & Customer Ledger/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /View Accounts Ledger/i })).toBeNull();
    expect(screen.queryByText(/Outstanding Payment Dues/i)).toBeNull();

    // Next Due card remains distinct and visible on Dashboard
    expect(screen.getByTestId('dashboard-next-due-overview-card')).not.toHaveTextContent('R-102');

    rerender(
      <DashboardScreen
        selectedYear={2026}
        sites={[sites[0]]}
        allSites={[sites[0]]}
        accounts={[]}
        invoices={[invoices[0]]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    expect(screen.queryByTestId('dashboard-payment-dues-empty')).toBeNull();
  });
});
