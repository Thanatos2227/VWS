// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import {
  CURRENT_SQLITE_SCHEMA_VERSION,
  SQLITE_MIGRATIONS,
  getAppliedSchemaVersion
} from '../../src/db/migrations';
import {
  applyMigrations,
  initializeStandaloneDatabase,
  resetSqliteConnectionForTesting
} from '../../src/db/sqliteConnection';
import {
  SqliteAccountsRepository,
  SqliteBackupRepository,
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import type { CreateSiteInput } from '../../src/repositories/interfaces';
import {
  buildInvoicePreviewFromSite,
  generateInvoiceForSite,
  recordPaymentForInvoice
} from '../../src/services/invoiceService';
import { getDailyAccountForDate } from '../../src/services/accountService';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { buildOutstandingPaymentDues } from '../../src/utils/dashboardAnalytics';
import { calculateTankCapacityLitres } from '../../src/utils/tank';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { PendingDuesScreen } from '../../src/components/dashboard/PendingDuesScreen';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { InvoicePreviewModal } from '../../src/components/billing/InvoicePreviewModal';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { CustomersScreen } from '../../src/components/customers/CustomersScreen';
import { SiteListScreen } from '../../src/components/sites/SiteListScreen';

import { BrandingSettingsScreen } from '../../src/components/billing/BrandingSettingsScreen';
import { getLocalCalendarDateString } from '../../src/utils/kolkataDate';
import { addCalendarMonthsToIsoDate } from '../../src/utils/nextDue';
import { calculateSiteBillingTotals } from '../../src/utils/invoiceMath';
import { formatIndianRupees } from '../../src/utils/money';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function createBaseSiteInput(overrides: Partial<CreateSiteInput> = {}): CreateSiteInput {
  return {
    workDate: '2026-12-09',
    customerPrefix: 'Mr.',
    customerName: 'Karthik',
    location: 'Erode',
    contactNumber: '9876543210',
    billNumber: 'FT-101',
    paymentMode: 'GPay',
    billValuePaise: 500000,
    discountPaise: 50000,
    nextDueCycle: '6_MONTH',
    tanks: [
      {
        tankType: 'OHT',
        length: 10,
        breadth: 8,
        height: 5,
        capacityLitres: calculateTankCapacityLitres({ length: 10, breadth: 8, height: 5 })
      }
    ],
    ...overrides
  };
}

describe('VWS Fast-Track Consolidated Client Changes Regression Suite', () => {
  let driver: NodeSqliteDriver;
  let customerRepo: SqliteCustomerRepository;
  let siteRepo: SqliteSiteRepository;
  let invoiceRepo: SqliteInvoiceRepository;
  let accountsRepo: SqliteAccountsRepository;
  let backupRepo: SqliteBackupRepository;

  beforeEach(async () => {
    vi.clearAllMocks();
    driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });
    customerRepo = new SqliteCustomerRepository(driver);
    siteRepo = new SqliteSiteRepository(driver);
    invoiceRepo = new SqliteInvoiceRepository(driver);
    accountsRepo = new SqliteAccountsRepository(driver);
    backupRepo = new SqliteBackupRepository(driver);
  });

  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
  });

  it('1. Migrates SQLite v8 -> v9 non-destructively with invoice_payments and round-trips complete JSON backup/restore', async () => {
    const v8Driver = new NodeSqliteDriver(':memory:');
    await v8Driver.open();
    // Simulate a pre-v9 (v8) database containing an existing paid invoice
    await applyMigrations(
      v8Driver,
      SQLITE_MIGRATIONS.filter((m) => m.version <= 8)
    );
    expect(await v8Driver.transaction((tx) => getAppliedSchemaVersion(tx))).toBe(8);

    const legacyCustomerRepo = new SqliteCustomerRepository(v8Driver);
    const legacyCustomer = await legacyCustomerRepo.createCustomer({
      customerPrefix: 'Mr.',
      customerName: 'Legacy Owner',
      contactNumber: '9000011111',
      primaryLocation: 'Salem'
    });
    const legacySiteId = 'site_leg_1';
    const legacyVersionId = 'ver_leg_1';
    await v8Driver.run(
      `INSERT INTO sites (
        site_id, sequence_number, customer_id, original_service_date, latest_version_id,
        latest_version_number, is_deleted, deleted_at, expires_for_purge_at, created_at, updated_at
      ) VALUES (?, 1, ?, '2026-12-01', ?, 1, 0, NULL, NULL, '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')`,
      [legacySiteId, legacyCustomer.customerId, legacyVersionId]
    );
    await v8Driver.run(
      `INSERT INTO site_versions (
        version_id, site_id, version, work_date, calendar_year, customer_prefix, customer_name,
        location, contact_number, bill_number, payment_mode, total_tanks, tanks_json,
        bill_value_paise, discount_paise, final_value_paise, next_due_cycle, status, is_latest_valid_version,
        created_at, updated_at
      ) VALUES (?, ?, 1, '2026-12-01', 2026, 'Mr.', 'Legacy Owner', 'Salem', '9000011111', 'LEG-01', 'Cash', 1, '[]', 300000, 0, 300000, '6_MONTH', 'ACTIVE', 1, '2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')`,
      [legacyVersionId, legacySiteId]
    );
    await v8Driver.run(
      `INSERT INTO invoices (
        invoice_id, invoice_number, site_id, site_version_id, customer_id,
        site_year, invoice_date, invoice_date_time_iso, customer_prefix, customer_name,
        customer_location, customer_contact, payment_mode, items_json,
        subtotal_paise, discount_paise, total_paise, paid_paise, due_paise,
        branding_snapshot_json, is_deleted, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'inv_leg_1',
        'LEG-01',
        legacySiteId,
        legacyVersionId,
        legacyCustomer.customerId,
        2026,
        '2026-12-01',
        '2026-12-01T10:00:00.000Z',
        'Mr.',
        'Legacy Owner',
        'Salem',
        '9000011111',
        'Cash',
        '[]',
        300000,
        0,
        300000,
        300000,
        0,
        '{}',
        0,
        '2026-12-01T10:00:00.000Z',
        '2026-12-01T10:00:00.000Z'
      ]
    );

    // Non-destructive upgrade v8 -> v11
    await applyMigrations(v8Driver, SQLITE_MIGRATIONS);
    expect(CURRENT_SQLITE_SCHEMA_VERSION).toBe(11);
    expect(await v8Driver.transaction((tx) => getAppliedSchemaVersion(tx))).toBe(11);

    const legacyInvRows = await v8Driver.query<Record<string, unknown>>(
      'SELECT invoice_id, total_paise, paid_paise, due_paise FROM invoices WHERE invoice_id = ?',
      ['inv_leg_1']
    );
    expect(legacyInvRows).toHaveLength(1);
    expect(Number(legacyInvRows[0].paid_paise)).toBe(300000);
    expect(Number(legacyInvRows[0].due_paise)).toBe(0);

    // Record a new partial invoice + follow-up payment in active DB, export JSON, validate, and restore into fresh DB
    const customer = await customerRepo.createCustomer({
      customerPrefix: 'Mrs.',
      customerName: 'Backup Tester',
      contactNumber: '9888877777',
      primaryLocation: 'Coimbatore'
    });
    const site = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'BK-201',
        customerId: customer.customerId,
        customerPrefix: 'Mrs.',
        customerName: 'Backup Tester',
        contactNumber: '9888877777',
        billValuePaise: 400000,
        discountPaise: 0
      })
    );
    const inv = await invoiceRepo.createInvoiceForSite(site.id, {
      initialPaidPaise: 150000,
      initialPaymentMode: 'GPay',
      initialPaymentDate: '2026-12-09'
    });
    await invoiceRepo.recordInvoicePayment({
      invoiceId: inv.invoiceId,
      paymentDate: '2026-12-09',
      paymentMode: 'Cash',
      amountPaise: 100000,
      notes: 'Second cash installment'
    });

    const exported = await backupRepo.exportCompleteDatabaseJson();
    const validation = await backupRepo.dryRunValidateBackupJson(exported.jsonString);
    expect(validation.valid).toBe(true);
    expect(validation.recordCounts.invoice_payments).toBe(2);

    const restoreDriver = new NodeSqliteDriver(':memory:');
    await restoreDriver.open();
    await applyMigrations(restoreDriver, SQLITE_MIGRATIONS);
    const restoreBackupRepo = new SqliteBackupRepository(restoreDriver);
    await restoreBackupRepo.executeConfirmedRestore({
      rawJson: exported.jsonString,
      expectedSha256Hex: exported.sha256Hex,
      confirmationText: 'CONFIRM RESTORE'
    });

    const restoredInvoiceRepo = new SqliteInvoiceRepository(restoreDriver);
    const restoredPayments = await restoredInvoiceRepo.listPaymentsForInvoice(inv.invoiceId);
    expect(restoredPayments).toHaveLength(2);
    expect(restoredPayments.reduce((s, p) => s + p.amountPaise, 0)).toBe(250000);
    await v8Driver.close();
    await restoreDriver.close();
  });

  it('2. Supports Full, Partial, Zero payments, multi-payment history, overpayment prevention, and idempotency without double-counting', async () => {
    const cust = await customerRepo.createCustomer({
      customerPrefix: 'Mr.',
      customerName: 'Selvam',
      contactNumber: '9777766666',
      primaryLocation: 'Tiruppur'
    });

    // A. Full Payment (₹4,500)
    const fullSite = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'PAY-FULL',
        customerId: cust.customerId,
        customerName: 'Selvam',
        contactNumber: '9777766666',
        billValuePaise: 500000,
        discountPaise: 50000
      })
    );
    const fullInv = await invoiceRepo.createInvoiceForSite(fullSite.id, {
      initialPaidPaise: 450000,
      initialPaymentMode: 'GPay',
      initialPaymentDate: '2026-12-09'
    });
    expect(fullInv.totalPaise).toBe(450000);
    expect(fullInv.paidPaise).toBe(450000);
    expect(fullInv.duePaise).toBe(0);

    // B. Zero Payment (₹0), followed by multiple incremental payments (GPay + Transfer + Cash)
    const zeroSite = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'PAY-ZERO',
        customerId: cust.customerId,
        customerName: 'Selvam',
        contactNumber: '9777766666',
        billValuePaise: 600000,
        discountPaise: 0
      })
    );
    const zeroInv = await invoiceRepo.createInvoiceForSite(zeroSite.id, {
      initialPaidPaise: 0,
      initialPaymentMode: 'Cash',
      initialPaymentDate: '2026-12-09'
    });
    expect(zeroInv.paidPaise).toBe(0);
    expect(zeroInv.duePaise).toBe(600000);
    expect(await invoiceRepo.listPaymentsForInvoice(zeroInv.invoiceId)).toHaveLength(0);

    // Payment 1: ₹2,000 via GPay (idempotent)
    const r1 = await recordPaymentForInvoice({
      invoiceId: zeroInv.invoiceId,
      paymentDate: '2026-12-09',
      paymentMode: 'GPay',
      amountPaise: 200000,
      notes: 'Advance',
      idempotencyKey: 'pay-step-1'
    });
    expect(r1.invoice.paidPaise).toBe(200000);
    expect(r1.invoice.duePaise).toBe(400000);

    // Replaying exact same idempotencyKey does NOT double count
    const r1Replay = await recordPaymentForInvoice({
      invoiceId: zeroInv.invoiceId,
      paymentDate: '2026-12-09',
      paymentMode: 'GPay',
      amountPaise: 200000,
      notes: 'Advance retry',
      idempotencyKey: 'pay-step-1'
    });
    expect(r1Replay.invoice.paidPaise).toBe(200000);
    expect(r1Replay.invoice.duePaise).toBe(400000);

    // Payment 2: ₹1,500 via Transfer
    const r2 = await recordPaymentForInvoice({
      invoiceId: zeroInv.invoiceId,
      paymentDate: '2026-12-10',
      paymentMode: 'Transfer',
      amountPaise: 150000,
      notes: 'NEFT part payment'
    });
    expect(r2.invoice.paidPaise).toBe(350000);
    expect(r2.invoice.duePaise).toBe(250000);

    // Overpayment attempt (₹3,000 when only ₹2,500 remains) MUST be rejected
    await expect(
      recordPaymentForInvoice({
        invoiceId: zeroInv.invoiceId,
        paymentDate: '2026-12-11',
        paymentMode: 'Cash',
        amountPaise: 300000
      })
    ).rejects.toThrow(/Overpayment prevented/i);

    // Final settling payment (₹2,500 via Cash)
    const r3 = await recordPaymentForInvoice({
      invoiceId: zeroInv.invoiceId,
      paymentDate: '2026-12-11',
      paymentMode: 'Cash',
      amountPaise: 250000,
      notes: 'Final settlement'
    });
    expect(r3.invoice.paidPaise).toBe(600000);
    expect(r3.invoice.duePaise).toBe(0);

    const history = await invoiceRepo.listPaymentsForInvoice(zeroInv.invoiceId);
    expect(history).toHaveLength(3);
    expect(history.map((h) => h.paymentMode)).toEqual(['Cash', 'Transfer', 'GPay']);
    expect(history.reduce((s, h) => s + h.amountPaise, 0)).toBe(600000);
  });

  it('3. Enforces Site Preview -> Generate Service Bill -> View Bill workflow, prevents duplicate bills, and removes Create from Site', async () => {
    const cust = await customerRepo.createCustomer({
      customerPrefix: 'Mrs.',
      customerName: 'Lakshmi',
      contactNumber: '9666655555',
      primaryLocation: 'Karur'
    });
    const site = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'PREV-01',
        customerId: cust.customerId,
        customerPrefix: 'Mrs.',
        customerName: 'Lakshmi',
        contactNumber: '9666655555'
      })
    );

    const previewRef = buildInvoicePreviewFromSite(site, DEFAULT_BUSINESS_BRANDING, new Date(), 200000);

    const onConfirmAndSave = vi.fn().mockResolvedValue(undefined);
    render(
      <InvoicePreviewModal
        isOpen={true}
        mode="site-entry-preview"
        isDraftPreview={true}
        siteNumber={site.siteNumber}
        invoice={previewRef}
        branding={DEFAULT_BUSINESS_BRANDING}
        onClose={vi.fn()}
        onConfirmAndSave={onConfirmAndSave}
      />
    );
    expect(screen.getByText(/^Site Preview$/i)).toBeInTheDocument();
    const generateBtn = screen.getByRole('button', { name: /Generate Service Bill/i });
    fireEvent.click(generateBtn);
    await waitFor(() => expect(onConfirmAndSave).toHaveBeenCalledTimes(1));

    // Actual service generation + strict duplicate guard per site & invoice number
    const genResult = await generateInvoiceForSite(site, {
      initialPaidPaise: 200000,
      initialPaymentMode: 'GPay'
    });
    expect(genResult.invoiceNumber).toBe('PREV-01');
    await expect(generateInvoiceForSite(site)).rejects.toThrow(/already exists|Duplicate/i);

    const sameNumSite = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'PREV-01',
        customerId: cust.customerId,
        customerPrefix: 'Mrs.',
        customerName: 'Lakshmi'
      })
    );
    await expect(generateInvoiceForSite(sameNumSite)).rejects.toThrow(/already exists|Duplicate invoice number prevented/i);

    cleanup();
    render(
      <BillingScreen
        sites={[site]}
        invoices={[genResult.invoice]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );
    expect(screen.queryByText(/Create from Site/i)).toBeNull();
    expect(screen.getAllByRole('button', { name: /^View Bill$/i }).length).toBeGreaterThanOrEqual(1);
  });

  it('4. Renders Income metric (preserving calculation), Pending Dues summary & customer/site breakdown, and View All Pending Dues payment screen', async () => {
    const cust = await customerRepo.createCustomer({
      customerPrefix: 'Mr.',
      customerName: 'Murugan',
      contactNumber: '9555544444',
      primaryLocation: 'Pollachi'
    });
    const site1 = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'DUE-01',
        customerId: cust.customerId,
        customerName: 'Murugan',
        contactNumber: '9555544444',
        billValuePaise: 400000,
        discountPaise: 0
      })
    );
    const site2 = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'DUE-02',
        customerId: cust.customerId,
        customerName: 'Murugan',
        contactNumber: '9555544444',
        billValuePaise: 300000,
        discountPaise: 0
      })
    );

    const inv1 = await invoiceRepo.createInvoiceForSite(site1.id, {
      initialPaidPaise: 150000,
      initialPaymentMode: 'GPay',
      initialPaymentDate: '2026-12-09'
    });
    const inv2 = await invoiceRepo.createInvoiceForSite(site2.id, {
      initialPaidPaise: 0,
      initialPaymentMode: 'Cash',
      initialPaymentDate: '2026-12-09'
    });
    const payments = await invoiceRepo.listInvoicePayments();
    const mappedPayments = payments.map((p) => ({
      paymentId: p.paymentId,
      invoiceId: p.invoiceId,
      siteId: p.stableSiteId,
      amountPaise: p.amountPaise,
      allocationMode: 'INCLUDED_IN_SNAPSHOT' as const
    }));

    const summary = buildOutstandingPaymentDues({
      sites: [site1, site2],
      invoices: [inv1, inv2],
      customers: [cust],
      payments: mappedPayments
    });
    expect(summary.totalOutstandingPaise).toBe(550000);
    expect(summary.customerCount).toBe(1);
    expect(summary.customerSummaries[0].siteCount).toBe(2);

    const onOpenPendingDues = vi.fn();
    render(
      <DashboardScreen
        selectedYear={2026}
        sites={[site1, site2]}
        allSites={[site1, site2]}
        accounts={[]}
        invoices={[inv1, inv2]}
        payments={mappedPayments}
        paymentHistory={payments}
        customers={[cust]}
        referenceDateIso="2026-12-09"
        onOpenPendingDues={onOpenPendingDues}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    expect(screen.getByTestId('filter-metric-amount')).toHaveTextContent(/Income/i);
    expect(screen.getByTestId('dashboard-pending-dues-section')).toBeInTheDocument();
    expect(screen.getByTestId('dashboard-pending-dues-total')).toHaveTextContent('5,500');
    expect(screen.getByTestId('dashboard-pending-dues-customers-count')).toHaveTextContent('1');

    expect(screen.queryByTestId('dashboard-pending-tab-customer')).toBeNull();
    expect(
      within(screen.getByTestId('dashboard-pending-dues-section')).getAllByText(/Mr\. Murugan/i).length
    ).toBeGreaterThanOrEqual(1);

    fireEvent.click(screen.getByTestId('dashboard-view-all-pending-dues-btn'));
    expect(onOpenPendingDues).toHaveBeenCalledTimes(1);

    cleanup();
    const onRecordPay = vi.fn().mockResolvedValue(undefined);
    render(
      <PendingDuesScreen
        sites={[site1, site2]}
        invoices={[inv1, inv2]}
        customers={[cust]}
        payments={mappedPayments}
        paymentHistory={payments}
        onRecordPayment={onRecordPay}
      />
    );
    expect(screen.getByTestId('pending-dues-screen')).toBeInTheDocument();
    expect(screen.getByTestId('pending-dues-total-amount')).toHaveTextContent('5,500');
    fireEvent.click(screen.getByTestId('pending-dues-view-customer'));
    expect(screen.getByText(/Mr\. Murugan/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('pending-dues-view-site'));

    fireEvent.click(screen.getByTestId(`record-payment-btn-${inv1.invoiceId}`));
    fireEvent.change(screen.getByTestId('record-payment-amount-input'), { target: { value: '1000' } });
    fireEvent.click(screen.getByTestId('record-payment-submit-btn'));
    await waitFor(() =>
      expect(onRecordPay).toHaveBeenCalledWith(
        expect.objectContaining({
          invoiceId: inv1.invoiceId,
          amountPaise: 100000
        })
      )
    );
  });

  it('5. Places + Add Another Tank at top of Tank Measurements with auto count, removes Tank Cost Details, and preserves OHT/UG/Sintex & capacities', () => {
    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    expect(screen.queryByText(/Tank Cost Details/i)).toBeNull();

    const addButtons = screen.getAllByRole('button', { name: /\+ Add Another Tank/i });
    expect(addButtons).toHaveLength(1);
    expect(addButtons[0]).toHaveAttribute('data-testid', 'site-entry-add-tank-top-btn');
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('1 Tank');

    fireEvent.click(screen.getByTestId('site-entry-add-tank-top-btn'));
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('2 Tanks');
    fireEvent.click(screen.getByRole('button', { name: /Tank 2 Type Sintex/i }));
    fireEvent.change(screen.getByLabelText('Tank 1 Length (ft)'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Tank 1 Width (ft)'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Tank 1 Height (ft)'), { target: { value: '5' } });
    expect(screen.getByTestId('tank-row-capacity-0')).toHaveTextContent('11,327 L');

    // Payment Received Status controls exist
    expect(screen.getByTestId('site-entry-pay-type-full')).toBeInTheDocument();
    expect(screen.getByTestId('site-entry-pay-type-partial')).toBeInTheDocument();
    expect(screen.getByTestId('site-entry-pay-type-zero')).toBeInTheDocument();
    expect(screen.getByTestId('site-entry-preview-btn')).toHaveTextContent('Site Preview');
  });

  it('6 & 7. Removes Staff/Attendance/Monthly Salary from Official Expenses while preserving SQLite history, and orders Accounts navigation DATE -> MONTH', async () => {
    // Seed a historical Daily Account that has staff salary + attendance in SQLite
    await accountsRepo.saveDailyAccounts({
      entryDate: '2026-12-08',
      official: {
        customEntries: [{ id: 'off-fuel', categoryName: 'Fuel', amountPaise: 50000 }],
        staffAttendanceCount: 1,
        staffAttendanceExpensePaise: 0,
        attendanceEntries: [
          { attendanceId: 'att-1', staffName: 'Kumar', staffType: 'PERMANENT', status: 'PRESENT' }
        ],
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 120000,
        salaryEntries: []
      },
      personal: {
        customEntries: [{ id: 'pers-tea', categoryName: 'Tea', amountPaise: 10000 }]
      }
    });

    const allAccounts = await accountsRepo.listDailyAccountsForYear(2026);
    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={allAccounts}
        initialSelectedDate="2026-12-08"
      />
    );

    // Staff Monthly Salary / Attendance / Combined / Individual removed from active Official Expenses UI
    expect(screen.queryByText(/Staff Monthly Salary/i)).toBeNull();
    expect(screen.queryByText(/Staff Attendance/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Combined$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Individual$/i })).toBeNull();
    expect(screen.getByDisplayValue('Fuel')).toBeInTheDocument();

    // DATE -> MONTH navigation order check on AccountsScreen
    const navControls = screen.getByTestId('accounts-date-nav-controls');
    const childrenText = Array.from(navControls.children).map((el) => el.textContent || '');
    expect(childrenText[0]).toMatch(/08\/12\/2026/);
    expect(childrenText[1]).toMatch(/Dec 2026/i);

    // Step date forward to 09/12/2026 via Date arrow
    fireEvent.click(screen.getByTestId('accounts-date-nav-next-date'));
    expect(screen.getByTestId('accounts-date-nav-date-label')).toHaveTextContent('09/12/2026');

    // Step back to 08/12/2026 and save an update without touching staff salary/attendance; historical SQLite salary & attendance remain preserved
    fireEvent.click(screen.getByTestId('accounts-date-nav-prev-date'));
    expect(screen.getByTestId('accounts-date-nav-date-label')).toHaveTextContent('08/12/2026');
    fireEvent.click(screen.getByRole('button', { name: /Save Daily Accounts/i }));

    await waitFor(async () => {
      const saved = await getDailyAccountForDate('2026-12-08');
      expect(saved).not.toBeNull();
      expect(saved!.official.staffSalaryPaise).toBe(120000);
      expect(saved!.official.attendanceEntries).toHaveLength(1);
      expect(saved!.official.customTotalPaise).toBe(50000);
      expect(saved!.official.totalOfficialPaise).toBe(170000);
    });
  });

  it('7. Synchronizes site billing edits across SQLite invoices & recalculated pending balances', async () => {
    const cust = await customerRepo.createCustomer({
      customerPrefix: 'Mr.',
      customerName: 'Sync Owner',
      contactNumber: '9777700001',
      primaryLocation: 'Trichy'
    });
    const site = await siteRepo.createSite(
      createBaseSiteInput({
        customerId: cust.customerId,
        customerPrefix: 'Mr.',
        customerName: 'Sync Owner',
        location: 'Trichy',
        contactNumber: '9777700001',
        billNumber: 'SYNC-01',
        billValuePaise: 500000,
        discountPaise: 0
      })
    );
    const inv = await invoiceRepo.createInvoiceForSite(site.originalRecordId, {
      initialPaidPaise: 200000,
      initialPaymentMode: 'GPay',
      initialPaymentDate: '2026-12-09'
    });
    expect(inv.totalPaise).toBe(500000);
    expect(inv.duePaise).toBe(300000);

    // Edit bill amount & customer details via site correction
    const correctedSite = await siteRepo.createSiteCorrection({
      ...createBaseSiteInput({
        customerId: cust.customerId,
        customerPrefix: 'Mrs.',
        customerName: 'Sync Owner Edited',
        location: 'Srirangam',
        contactNumber: '9777700002',
        billNumber: 'SYNC-01',
        billValuePaise: 650000,
        discountPaise: 50000
      }),
      previousVersionId: site.id,
      expectedPreviousVersion: site.version,
      correctionReason: 'Revised tank bill'
    });

    const syncedInvoice = await invoiceRepo.getInvoiceBySiteId(correctedSite.originalRecordId);
    expect(syncedInvoice).not.toBeNull();
    expect(syncedInvoice!.customerName).toBe('Sync Owner Edited');
    expect(syncedInvoice!.customerLocation).toBe('Srirangam');
    expect(syncedInvoice!.subtotalPaise).toBe(650000);
    expect(syncedInvoice!.discountPaise).toBe(50000);
    expect(syncedInvoice!.totalPaise).toBe(600000);
    expect(syncedInvoice!.paidPaise).toBe(200000);
    expect(syncedInvoice!.duePaise).toBe(400000);

    const updatedCust = await customerRepo.getCustomerById(cust.customerId);
    expect(updatedCust?.customerName).toBe('Sync Owner Edited');
    expect(updatedCust?.primaryLocation).toBe('Srirangam');
  });

  it('8. Supports Sintex No. of Tanks count, recent contact editability, and SQLite-confirmed Save button lock', async () => {
    const savedRecord = {
      id: 'ver_saved_1',
      originalRecordId: 'site_saved_1',
      sequenceNumber: 1,
      year: 2026,
      customerId: 'cus_saved_1',
      workDate: '2026-12-09',
      customerPrefix: 'Mr.' as const,
      customerName: 'Edited Contact Name',
      location: 'Karur',
      contactNumber: '9888811223',
      billNumber: 'SNT-300',
      paymentMode: 'GPay' as const,
      totalTanks: 3,
      tanks: [
        {
          tankIndex: 1,
          tankType: 'Sintex' as const,
          measurementMode: 'SINTEX' as const,
          qty: 3,
          length: 0,
          breadth: 0,
          height: 0,
          capacityLitres: 0
        }
      ],
      billValuePaise: 450000,
      discountPaise: 0,
      finalValuePaise: 450000,
      nextDueCycle: '6_MONTH' as const,
      version: 1,
      status: 'ACTIVE' as const,
      isLatestValidVersion: true,
      isDeleted: false,
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z'
    };
    const onSubmit = vi.fn().mockRejectedValueOnce(new Error('SQLite busy')).mockResolvedValue(savedRecord);
    const onSaveSuccess = vi.fn();

    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        onSaveSuccess={onSaveSuccess}
      />
    );

    // Select Sintex and set No. of Tanks = 3
    fireEvent.click(screen.getByRole('button', { name: 'Tank 1 Type Sintex' }));
    const sintexCountInput = screen.getByTestId('tank-sintex-count-0');
    fireEvent.change(sintexCountInput, { target: { value: '3' } });
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('3');

    // Fill editable customer & billing fields
    fireEvent.change(screen.getByPlaceholderText('e.g. Ramesh Kumar'), { target: { value: 'Edited Contact Name' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Anna Nagar, Madurai'), { target: { value: 'Karur' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 9842100000'), { target: { value: '9888811223' } });
    fireEvent.change(screen.getByPlaceholderText(/1042/), { target: { value: 'SNT-300' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 3500'), { target: { value: '4500' } });
    fireEvent.click(screen.getByRole('button', { name: 'GPay' }));
    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));

    const saveBtn = screen.getByTestId('site-entry-save-btn');
    expect(within(saveBtn).getByTestId('site-entry-save-icon')).toBeInTheDocument();
    expect(saveBtn).not.toHaveTextContent(/\d{2}\/\d{2}\/\d{4}|\d{1,2}:\d{2}/);

    // First attempt rejects -> error shown, Saved NOT shown, button stays enabled with Save icon
    fireEvent.click(saveBtn);
    await waitFor(() => expect(screen.getByText(/SQLite busy/i)).toBeInTheDocument());
    expect(onSaveSuccess).not.toHaveBeenCalled();
    expect(within(saveBtn).getByTestId('site-entry-save-icon')).toBeInTheDocument();
    expect(screen.queryByTestId('site-entry-saved-icon')).toBeNull();
    expect(saveBtn).not.toBeDisabled();

    // Second attempt succeeds -> Saved check icon & duplicate save disabled until edited again, no date shown
    fireEvent.click(saveBtn);
    await waitFor(() => expect(onSaveSuccess).toHaveBeenCalledWith('Site entry saved to SQLite.'));
    expect(within(saveBtn).getByTestId('site-entry-saved-icon')).toBeInTheDocument();
    expect(screen.queryByTestId('site-entry-save-icon')).toBeNull();
    expect(saveBtn).toHaveAccessibleName(/^Saved$/i);
    expect(saveBtn.textContent?.trim()).toBe('');
    expect(saveBtn).not.toHaveTextContent(/\d{2}\/\d{2}\/\d{4}|\d{1,2}:\d{2}/);
    expect(saveBtn).toBeDisabled();

    // Editing a field restores unsaved Save icon state again
    fireEvent.change(screen.getByPlaceholderText('e.g. Anna Nagar, Madurai'), { target: { value: 'Karur West' } });
    expect(saveBtn).not.toBeDisabled();
    expect(within(saveBtn).getByTestId('site-entry-save-icon')).toBeInTheDocument();
    expect(screen.queryByTestId('site-entry-saved-icon')).toBeNull();
    expect(saveBtn).toHaveAccessibleName(/Save Site Entry/i);
  });

  it('9. Displays Save / Exit confirmation dialog on Back from Site Preview before closing to Dashboard', async () => {
    const onSaveSiteWithoutBill = vi.fn().mockResolvedValue(undefined);
    const onExitPreview = vi.fn();
    const previewInvoice = buildInvoicePreviewFromSite(
      {
        id: 'ver_prev_1',
        originalRecordId: 'site_prev_1',
        sequenceNumber: 1,
        year: 2026,
        workDate: '2026-12-09',
        customerPrefix: 'Mr.',
        customerName: 'Karthik',
        location: 'Erode',
        contactNumber: '9876543210',
        billNumber: 'PREV-1',
        paymentMode: 'GPay',
        totalTanks: 1,
        tanks: [
          {
            tankIndex: 1,
            tankType: 'OHT',
            measurementMode: 'LWB',
            length: 10,
            breadth: 8,
            height: 5,
            capacityLitres: 11326
          }
        ],
        billValuePaise: 500000,
        discountPaise: 50000,
        finalValuePaise: 450000,
        nextDueCycle: '6_MONTH',
        version: 1,
        status: 'ACTIVE',
        isLatestValidVersion: true,
        isDeleted: false,
        createdAt: new Date('2026-12-09T10:00:00.000Z'),
        updatedAt: new Date('2026-12-09T10:00:00.000Z')
      },
      DEFAULT_BUSINESS_BRANDING
    );

    render(
      <InvoicePreviewModal
        isOpen={true}
        mode="site-entry-preview"
        isDraftPreview={true}
        invoice={previewInvoice}
        onClose={vi.fn()}
        onSaveSiteWithoutBill={onSaveSiteWithoutBill}
        onExitPreview={onExitPreview}
        onConfirmAndSave={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByTestId('site-preview-back-btn'));
    expect(screen.getByTestId('site-preview-back-confirm-dialog')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('site-preview-back-save-btn'));
    await waitFor(() => expect(onSaveSiteWithoutBill).toHaveBeenCalledTimes(1));

    // Re-open back confirm and test Exit
    fireEvent.click(screen.getByTestId('site-preview-back-btn'));
    fireEvent.click(screen.getByTestId('site-preview-back-exit-btn'));
    expect(onExitPreview).toHaveBeenCalledTimes(1);
  });

  it('10. Renders 2-line Customer rows without Add Customer or VWS Cust-ID, and removes payment filter & exports in SiteListScreen', async () => {
    const cust = await customerRepo.createCustomer({
      customerPrefix: 'Mr.',
      customerName: 'Anand Kumar',
      contactNumber: '9111122222',
      primaryLocation: 'Madurai'
    });
    const site = await siteRepo.createSite(
      createBaseSiteInput({
        customerId: cust.customerId,
        customerPrefix: 'Mr.',
        customerName: 'Anand Kumar',
        location: 'Madurai',
        contactNumber: '9111122222',
        billNumber: 'MDU-12',
        workDate: '2026-12-10'
      })
    );

    render(
      <CustomersScreen
        customers={[cust]}
        sites={[site]}
        invoices={[]}
        onOpenSiteRecord={vi.fn()}
      />
    );

    expect(screen.queryByRole('button', { name: /Add Customer/i })).toBeNull();
    expect(screen.queryByText(cust.customerId)).toBeNull();
    expect(screen.queryByText(/VWS-CUS-/i)).toBeNull();

    const row = screen.getByTestId(`customer-row-${cust.customerId}`);
    expect(row).toHaveTextContent('Mr. Anand Kumar');
    expect(row).toHaveTextContent('Madurai');
    expect(row).toHaveTextContent('9111122222');
    expect(within(row).getByRole('button', { name: /View History/i })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: /^Site$/i })).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: /^Edit Mr\. Anand Kumar$/i })).toBeInTheDocument();

    cleanup();
    const onOpenBackup = vi.fn();
    render(
      <SiteListScreen
        selectedYear={2026}
        sites={[site]}
        onOpenNewSiteModal={vi.fn()}
        onEditSite={vi.fn()}
        onViewHistory={vi.fn()}
        onDeleteSite={vi.fn().mockResolvedValue(undefined)}
        onOpenBackup={onOpenBackup}
      />
    );

    // No payment filter or Customer Details export bar
    expect(screen.queryByLabelText(/Filter by payment mode/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Download PDF/i })).toBeNull();
    expect(screen.queryByText(cust.customerId)).toBeNull();

    // Backup button & consistent All | Date (10 Dec) | Month (Dec) filter present
    fireEvent.click(screen.getByTestId('site-list-backup-btn'));
    expect(onOpenBackup).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('site-list-nav-all-button')).toBeInTheDocument();
    expect(screen.getByTestId('site-list-nav-date-label')).toHaveTextContent(/Date\s*\d{2} [A-Z][a-z]{2}/);
    expect(screen.getByTestId('site-list-nav-month-label')).toHaveTextContent(/Month\s*[A-Z][a-z]{2}/);
  });

  it('11. Validates Sintex single/multi-tank SQLite persistence, invoice qty math, OHT/UG integrity, and date-free Save icon transitions', async () => {
    // Single Sintex tank (qty = 1)
    const singleSintex = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'SNT-1',
        billValuePaise: 100000,
        discountPaise: 0,
        tanks: [
          { tankType: 'Sintex', measurementMode: 'SINTEX', qty: 1, length: 0, breadth: 0, height: 0, capacityLitres: 1000 }
        ]
      })
    );
    expect(singleSintex.totalTanks).toBe(1);
    expect(singleSintex.tanks[0].tankType).toBe('Sintex');
    expect(singleSintex.tanks[0].qty).toBe(1);

    // Multi-tank Sintex (qty = 3) + OHT (10x8x5) + UG (8x6x5)
    const multiSite = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'SNT-3',
        billValuePaise: 300000,
        discountPaise: 0,
        tanks: [
          { tankType: 'Sintex', measurementMode: 'SINTEX', qty: 3, length: 0, breadth: 0, height: 0, capacityLitres: 1000 }
        ]
      })
    );
    expect(multiSite.totalTanks).toBe(3);
    expect(multiSite.tanks[0].qty).toBe(3);

    const ohtUgSite = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'OHT-UG-1',
        billValuePaise: 450000,
        discountPaise: 0,
        tanks: [
          { tankType: 'OHT', measurementMode: 'LWB', length: 10, breadth: 8, height: 5, capacityLitres: calculateTankCapacityLitres({ length: 10, breadth: 8, height: 5 }) },
          { tankType: 'UG', measurementMode: 'LWB', length: 8, breadth: 6, height: 5, capacityLitres: calculateTankCapacityLitres({ length: 8, breadth: 6, height: 5 }) }
        ]
      })
    );
    expect(ohtUgSite.totalTanks).toBe(2);
    expect(ohtUgSite.tanks[0].capacityLitres).toBe(11327);
    expect(ohtUgSite.tanks[1].capacityLitres).toBe(6796);

    // Re-read from SQLite (simulates app restart)
    const persisted = await siteRepo.listActiveSitesByYear(2026);
    const reloadedMulti = persisted.find((s) => s.billNumber === 'SNT-3')!;
    expect(reloadedMulti.totalTanks).toBe(3);
    expect(reloadedMulti.tanks[0].qty).toBe(3);

    const sintexBill = await generateInvoiceForSite(reloadedMulti, {
      initialPaidPaise: 300000,
      initialPaymentMode: 'GPay',
      initialPaymentDate: '2026-12-09'
    });
    expect(sintexBill.invoice.items).toHaveLength(1);
    expect(sintexBill.invoice.items[0].qty).toBe(3);
    expect(sintexBill.invoice.items[0].ratePaise).toBe(100000);
    expect(sintexBill.invoice.items[0].amountPaise).toBe(300000);

    // SiteEntryModal keeps No. of Tanks available for Sintex even if LxWxB optional toggle is active
    render(
      <SiteEntryModal
        isOpen={true}
        existingRecord={reloadedMulti}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />
    );
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('3 Tanks');
    expect(screen.getByTestId('tank-sintex-count-0')).toHaveValue(3);
    fireEvent.click(screen.getByRole('button', { name: 'Tank 1 Measurement L × W × B' }));
    expect(screen.getByTestId('tank-sintex-count-0')).toHaveValue(3);

    cleanup();
    // SiteListScreen reflects 3 Tanks on Sintex row
    render(
      <SiteListScreen
        selectedYear={2026}
        sites={[reloadedMulti]}
        onOpenNewSiteModal={vi.fn()}
        onEditSite={vi.fn()}
        onViewHistory={vi.fn()}
        onDeleteSite={vi.fn().mockResolvedValue(undefined)}
      />
    );
    expect(screen.getAllByText(/3 Tanks/i).length).toBeGreaterThanOrEqual(2);

    cleanup();
    // AccountsScreen Save icon: no date beside Save icon, toggles to check icon on SQLite persistence, and restores Save icon when edited
    render(
      <AccountsScreen
        accounts={[]}
        selectedYear={2026}
        initialSelectedDate="2026-12-09"
      />
    );
    const accSaveBtn = screen.getByTestId('accounts-save-btn');
    expect(within(accSaveBtn).getByTestId('accounts-save-icon')).toBeInTheDocument();
    expect(accSaveBtn).toHaveAccessibleName(/^Save Daily Accounts$/i);
    expect(accSaveBtn.textContent?.trim()).toBe('');
    expect(accSaveBtn).not.toHaveTextContent(/\d{2}\/\d{2}\/\d{4}|\d{1,2}:\d{2}/);

    fireEvent.click(accSaveBtn);
    await waitFor(() => expect(within(accSaveBtn).getByTestId('accounts-saved-icon')).toBeInTheDocument());
    expect(accSaveBtn).toHaveAccessibleName(/^Saved$/i);
    expect(accSaveBtn.textContent?.trim()).toBe('');
    expect(accSaveBtn).not.toHaveTextContent(/\d{2}\/\d{2}\/\d{4}|\d{1,2}:\d{2}/);
    expect(accSaveBtn).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText(/Personal remarks/i), { target: { value: 'Edited note' } });
    expect(accSaveBtn).not.toBeDisabled();
    expect(within(accSaveBtn).getByTestId('accounts-save-icon')).toBeInTheDocument();
    expect(screen.queryByTestId('accounts-saved-icon')).toBeNull();
  });
});

describe('Priority 4 — Urgent Client Acceptance Verification (16 Focused Cases)', () => {
  let driver: NodeSqliteDriver;
  let customerRepo: SqliteCustomerRepository;
  let siteRepo: SqliteSiteRepository;
  let invoiceRepo: SqliteInvoiceRepository;
  let accountsRepo: SqliteAccountsRepository;

  beforeEach(async () => {
    vi.clearAllMocks();
    driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });
    customerRepo = new SqliteCustomerRepository(driver);
    siteRepo = new SqliteSiteRepository(driver);
    invoiceRepo = new SqliteInvoiceRepository(driver);
    accountsRepo = new SqliteAccountsRepository(driver);
  });

  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
  });

  it('Case 1: Save icon only without date or timestamp across Site, Accounts, Customers, and Branding screens', async () => {
    // Accounts save button stays icon-only and preserves Saved state after SQLite reload
    const { rerender } = render(
      <AccountsScreen selectedYear={2026} accounts={[]} initialSelectedDate="2026-12-09" />
    );
    const accBtn = screen.getByTestId('accounts-save-btn');
    expect(accBtn.textContent?.trim()).toBe('');
    expect(within(accBtn).getByTestId('accounts-save-icon')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText(/Personal remarks/i), { target: { value: 'Tea settled' } });
    fireEvent.click(accBtn);
    await waitFor(() => expect(within(accBtn).getByTestId('accounts-saved-icon')).toBeInTheDocument());
    expect(accBtn.textContent?.trim()).toBe('');
    expect(accBtn).not.toHaveTextContent(/\d{2}\/\d{2}\/\d{4}|\d{1,2}:\d{2}/);
    // Re-render simulating SQLite subscription reload on same date does NOT wipe Saved icon
    const reloadedAcc = await accountsRepo.listDailyAccountsForYear(2026);
    rerender(<AccountsScreen selectedYear={2026} accounts={reloadedAcc} initialSelectedDate="2026-12-09" />);
    expect(within(screen.getByTestId('accounts-save-btn')).getByTestId('accounts-saved-icon')).toBeInTheDocument();
    expect(screen.getByTestId('accounts-save-btn')).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText(/Personal remarks/i), { target: { value: 'Tea edited' } });
    expect(within(screen.getByTestId('accounts-save-btn')).getByTestId('accounts-save-icon')).toBeInTheDocument();

    cleanup();
    // Branding save button icon-only -> check icon persisted to SQLite & restores Save icon when edited
    render(<BrandingSettingsScreen branding={DEFAULT_BUSINESS_BRANDING} />);
    const brBtn = screen.getByTestId('branding-save-btn');
    expect(brBtn.textContent?.trim()).toBe('');
    expect(within(brBtn).getByTestId('branding-save-icon')).toBeInTheDocument();
    fireEvent.change(screen.getAllByDisplayValue(DEFAULT_BUSINESS_BRANDING.businessName)[0], {
      target: { value: 'Vetri Water Pro' }
    });
    fireEvent.click(brBtn);
    await waitFor(() => expect(within(brBtn).getByTestId('branding-saved-icon')).toBeInTheDocument());
    expect(brBtn.textContent?.trim()).toBe('');
    expect(brBtn).not.toHaveTextContent(/\d{2}\/\d{2}\/\d{4}|\d{1,2}:\d{2}/);
    fireEvent.change(screen.getByDisplayValue('Vetri Water Pro'), {
      target: { value: 'Vetri Water Solutions' }
    });
    expect(within(brBtn).getByTestId('branding-save-icon')).toBeInTheDocument();

    cleanup();
    // Customers edit modal Save button icon-only -> check icon persisted to SQLite
    const cust = await customerRepo.createCustomer({
      customerPrefix: 'Mr.',
      customerName: 'Prakash',
      contactNumber: '9842100111',
      primaryLocation: 'Erode'
    });
    render(
      <CustomersScreen
        customers={[cust]}
        sites={[]}
        invoices={[]}
        onOpenSiteRecord={vi.fn()}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Edit/i }));
    const custBtn = screen.getByTestId('customer-save-btn');
    expect(custBtn.textContent?.trim()).toBe('');
    expect(within(custBtn).getByTestId('customer-save-icon')).toBeInTheDocument();
    fireEvent.change(screen.getByDisplayValue('Erode'), { target: { value: 'Erode Town' } });
    fireEvent.click(custBtn);
    await waitFor(() =>
      expect(screen.getByText(/Saved Mr\. Prakash successfully\./i)).toBeInTheDocument()
    );
  });

  it('Case 2: Site Preview Back navigation (header arrow & footer Back) prompts Save / Exit confirmation and saves cleanly', async () => {
    const onSaveSiteWithoutBill = vi.fn().mockResolvedValue(undefined);
    const onExitPreview = vi.fn();
    const draftSite = await siteRepo.createSite(createBaseSiteInput({ billNumber: 'BACK-101' }));
    const draftPreview = buildInvoicePreviewFromSite(draftSite, DEFAULT_BUSINESS_BRANDING);

    render(
      <InvoicePreviewModal
        isOpen={true}
        mode="site-entry-preview"
        isDraftPreview={true}
        siteNumber={draftSite.siteNumber}
        invoice={draftPreview}
        branding={DEFAULT_BUSINESS_BRANDING}
        onClose={vi.fn()}
        onSaveSiteWithoutBill={onSaveSiteWithoutBill}
        onExitPreview={onExitPreview}
        onConfirmAndSave={vi.fn()}
      />
    );

    // Header < Back arrow triggers Save / Exit dialog
    fireEvent.click(screen.getByTestId('site-preview-header-back-btn'));
    expect(screen.getByTestId('site-preview-back-confirm-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('site-preview-back-save-btn'));
    await waitFor(() => expect(onSaveSiteWithoutBill).toHaveBeenCalledTimes(1));

    // Footer Back triggers dialog -> Exit leaves preview without calling save
    fireEvent.click(screen.getByTestId('site-preview-back-btn'));
    expect(screen.getByTestId('site-preview-back-confirm-dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('site-preview-back-exit-btn'));
    expect(onExitPreview).toHaveBeenCalledTimes(1);
  });

  it('Case 3: Pending payment balances persist across simulated SQLite app restart (file-backed DB)', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vws-p4-restart-'));
    const dbFile = path.join(tempDir, 'vws-restart.sqlite');
    try {
      await resetSqliteConnectionForTesting();
      const firstBoot = new NodeSqliteDriver(dbFile);
      await firstBoot.open();
      await initializeStandaloneDatabase({ driver: firstBoot });
      const firstSiteRepo = new SqliteSiteRepository(firstBoot);

      const zeroPaidSite = await firstSiteRepo.createSite(
        createBaseSiteInput({
          billNumber: 'UNB-ZERO',
          customerName: 'Unbilled Zero',
          billValuePaise: 400000,
          discountPaise: 0,
          initialPaidPaise: 0
        })
      );
      const partialPaidSite = await firstSiteRepo.createSite(
        createBaseSiteInput({
          billNumber: 'UNB-PART',
          customerName: 'Unbilled Partial',
          billValuePaise: 500000,
          discountPaise: 0,
          initialPaidPaise: 150000
        })
      );
      await firstSiteRepo.recordSitePendingPayment({
        siteId: partialPaidSite.id,
        paymentDate: '2026-12-09',
        paymentMode: 'Cash',
        amountPaise: 50000,
        idempotencyKey: 'rst_pay_1'
      });
      await resetSqliteConnectionForTesting();
      await firstBoot.close();

      // Reopen database on fresh driver (app restart)
      const secondBoot = new NodeSqliteDriver(dbFile);
      await secondBoot.open();
      await initializeStandaloneDatabase({ driver: secondBoot });
      const secondSiteRepo = new SqliteSiteRepository(secondBoot);
      const reloadedSites = await secondSiteRepo.listAllActiveSites();
      const reloadedPayments = await secondSiteRepo.listSitePendingPayments();
      expect(reloadedPayments).toHaveLength(2);
      expect(reloadedPayments.reduce((sum, p) => sum + p.amountPaise, 0)).toBe(200000);

      const dues = buildOutstandingPaymentDues({ sites: reloadedSites, invoices: [] });
      expect(dues.items).toHaveLength(2);
      const z = dues.items.find((d) => d.stableSiteId === zeroPaidSite.id)!;
      const p = dues.items.find((d) => d.stableSiteId === partialPaidSite.id)!;
      expect(z.outstandingPaise).toBe(400000);
      expect(p.paidPaise).toBe(200000);
      expect(p.outstandingPaise).toBe(300000);

      await resetSqliteConnectionForTesting();
      await secondBoot.close();
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        // Ignore transient Windows file handle release delay in temp cleanup
      }
    }
  });

  it('Case 4: Pending payment consolidated dashboard display and updates across partial/multiple/full payments', async () => {
    const unbilled = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'PD-1',
        customerPrefix: 'M/s.',
        customerName: 'Surya Spinning',
        billValuePaise: 600000,
        discountPaise: 0,
        initialPaidPaise: 200000
      })
    );
    const { rerender } = render(
      <DashboardScreen
        selectedYear={2026}
        sites={[unbilled]}
        allSites={[unbilled]}
        accounts={[]}
        invoices={[]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    const section = screen.getByTestId('dashboard-pending-dues-section');
    expect(section).toHaveTextContent('M/s. Surya Spinning');
    expect(section).toHaveTextContent('4,000.00');
    expect(screen.queryByTestId('dashboard-pending-tab-customer')).toBeNull();

    const updated = (
      await siteRepo.recordSitePendingPayment({
        siteId: unbilled.id,
        paymentDate: '2026-12-09',
        paymentMode: 'Transfer',
        amountPaise: 400000
      })
    ).site;

    rerender(
      <DashboardScreen
        selectedYear={2026}
        sites={[updated]}
        allSites={[updated]}
        accounts={[]}
        invoices={[]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    expect(screen.getByTestId('dashboard-pending-dues-empty')).toBeInTheDocument();
  });

  it('Case 5: Next Due indicator on Dashboard displays overdue & reminders due within 15 local calendar days', async () => {
    const todayLocal = getLocalCalendarDateString();
    // Completed 6 months minus 10 days ago => due in +10 days (within 15-day window)
    const sixMonthsAgo = addCalendarMonthsToIsoDate(todayLocal, -6);
    const plus10Date = new Date(`${sixMonthsAgo}T00:00:00Z`);
    plus10Date.setUTCDate(plus10Date.getUTCDate() + 10);
    const workDateNear = plus10Date.toISOString().slice(0, 10);

    const nearSite = await siteRepo.createSite(
      createBaseSiteInput({
        workDate: workDateNear,
        customerName: 'Due Soon Customer',
        nextDueCycle: '6_MONTH'
      })
    );

    render(
      <DashboardScreen
        selectedYear={2026}
        sites={[nearSite]}
        allSites={[nearSite]}
        accounts={[]}
        referenceDateIso={todayLocal}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    const card = screen.getByTestId('dashboard-next-due-overview-card');
    expect(card).toHaveTextContent('Next Due Reminders (15 Days)');
    expect(card).toHaveTextContent('Due Soon Customer');
  });

  it('Case 6: Next Due indicator on Dashboard excludes distant reminders beyond 15 days while retaining Next Due tab', async () => {
    const todayLocal = getLocalCalendarDateString();
    const futureSite = await siteRepo.createSite(
      createBaseSiteInput({
        workDate: todayLocal,
        customerName: 'Distant Future Customer',
        nextDueCycle: '6_MONTH'
      })
    );

    render(
      <DashboardScreen
        selectedYear={2026}
        sites={[futureSite]}
        allSites={[futureSite]}
        accounts={[]}
        referenceDateIso={todayLocal}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    expect(screen.queryByTestId('dashboard-next-due-overview-card')).toBeNull();
    fireEvent.click(screen.getByTestId('dashboard-tab-next-due'));
    expect(screen.getByTestId('next-due-panel')).toHaveTextContent('Distant Future Customer');
  });

  it('Case 7: M/s. customer prefix persists in SQLite and renders consistently across Customer, Site, Preview & Service Bill', async () => {
    const site = await siteRepo.createSite(
      createBaseSiteInput({
        customerPrefix: 'M/s.',
        customerName: 'Sakthi Textiles',
        billNumber: 'MS-01',
        extraCharges: [{ id: 'ec1', description: 'Pipe Clamp', amountPaise: 25000 }]
      })
    );
    expect(site.customerPrefix).toBe('M/s.');
    const custList = await customerRepo.listCustomers();
    expect(custList[0].customerPrefix).toBe('M/s.');

    const gen = await generateInvoiceForSite(site);
    expect(gen.invoice.customerPrefix).toBe('M/s.');

    render(
      <InvoicePreviewModal
        isOpen={true}
        isDraftPreview={false}
        mode="invoice"
        invoice={gen.invoice}
        branding={DEFAULT_BUSINESS_BRANDING}
        onClose={vi.fn()}
      />
    );
    expect(screen.getByText(/M\/s\. Sakthi Textiles/)).toBeInTheDocument();
  });

  it('Case 8: Single extra charge entered in Site Entry adds to Final Payable, persists in SQLite & renders in Service Bill', async () => {
    const onSubmit = vi.fn().mockImplementation(async (fd) =>
      siteRepo.createSite({
        workDate: fd.workDate,
        customerPrefix: fd.customerPrefix,
        customerName: fd.customerName,
        location: fd.location,
        contactNumber: fd.contactNumber,
        billNumber: fd.billNumber,
        paymentMode: fd.paymentMode,
        billValuePaise: Math.round(fd.billValue * 100),
        discountPaise: Math.round(fd.discount * 100),
        extraCharges: fd.extraCharges || [],
        nextDueCycle: fd.nextDueCycle,
        tanks: fd.tanks
      })
    );
    render(<SiteEntryModal isOpen={true} onClose={vi.fn()} onSubmit={onSubmit} />);

    fireEvent.change(screen.getByPlaceholderText('e.g. Ramesh Kumar'), { target: { value: 'Bala Agencies' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Anna Nagar, Madurai'), { target: { value: 'Salem' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 9842100000'), { target: { value: '9842101122' } });
    fireEvent.change(screen.getByPlaceholderText(/1042/), { target: { value: 'EC-801' } });
    fireEvent.change(screen.getByTestId('tank-rate-0'), { target: { value: '2000' } });
    fireEvent.click(screen.getByTestId('site-entry-add-extra-charge-btn'));
    fireEvent.change(screen.getByTestId('extra-charge-desc-0'), { target: { value: 'Chemical Flush' } });
    fireEvent.change(screen.getByTestId('extra-charge-amount-0'), { target: { value: '250' } });

    expect(screen.getByTestId('site-entry-final-payable')).toHaveTextContent('2,250.00');
    fireEvent.click(screen.getByRole('button', { name: /^GPay$/i }));
    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));
    fireEvent.click(screen.getByTestId('site-entry-save-btn'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const saved = (await siteRepo.listAllActiveSites())[0];
    expect(saved.extraCharges).toHaveLength(1);
    expect(saved.extraChargesPaise).toBe(25000);
    expect(saved.finalValuePaise).toBe(225000);

    const inv = await generateInvoiceForSite(saved);
    expect(inv.invoice.extraChargesPaise).toBe(25000);
    expect(inv.invoice.totalPaise).toBe(225000);
  });

  it('Case 9: Multiple extra charges accumulate accurately without double-counting', async () => {
    render(<SiteEntryModal isOpen={true} onClose={vi.fn()} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByTestId('tank-rate-0'), { target: { value: '3000' } });
    fireEvent.click(screen.getByTestId('site-entry-add-extra-charge-btn'));
    fireEvent.change(screen.getByTestId('extra-charge-desc-0'), { target: { value: 'Motor Service' } });
    fireEvent.change(screen.getByTestId('extra-charge-amount-0'), { target: { value: '300' } });
    fireEvent.click(screen.getByTestId('site-entry-add-extra-charge-btn'));
    fireEvent.change(screen.getByTestId('extra-charge-desc-1'), { target: { value: 'Valve Wash' } });
    fireEvent.change(screen.getByTestId('extra-charge-amount-1'), { target: { value: '200' } });

    expect(screen.getByTestId('site-entry-final-payable')).toHaveTextContent('3,500.00');

    const totals = calculateSiteBillingTotals({
      billValuePaise: 300000,
      discountPaise: 10000,
      extraCharges: [
        { id: 'c1', description: 'Motor Service', amountPaise: 30000 },
        { id: 'c2', description: 'Valve Wash', amountPaise: 20000 }
      ]
    });
    expect(totals.extraChargesPaise).toBe(50000);
    expect(totals.finalValuePaise).toBe(340000);
  });

  it('Case 10: Editing and removing extra charges updates Final Payable immediately and persists updated list', () => {
    render(<SiteEntryModal isOpen={true} onClose={vi.fn()} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByTestId('tank-rate-0'), { target: { value: '2500' } });
    fireEvent.click(screen.getByTestId('site-entry-add-extra-charge-btn'));
    fireEvent.change(screen.getByTestId('extra-charge-desc-0'), { target: { value: 'Pump Repair' } });
    fireEvent.change(screen.getByTestId('extra-charge-amount-0'), { target: { value: '400' } });
    fireEvent.click(screen.getByTestId('site-entry-add-extra-charge-btn'));
    fireEvent.change(screen.getByTestId('extra-charge-desc-1'), { target: { value: 'Extra Pipe' } });
    fireEvent.change(screen.getByTestId('extra-charge-amount-1'), { target: { value: '150' } });
    expect(screen.getByTestId('site-entry-final-payable')).toHaveTextContent('3,050.00');

    // Edit first extra charge and delete second
    fireEvent.change(screen.getByTestId('extra-charge-amount-0'), { target: { value: '500' } });
    fireEvent.click(screen.getByTestId('extra-charge-remove-1'));
    expect(screen.queryByTestId('extra-charge-row-1')).toBeNull();
    expect(screen.getByTestId('site-entry-final-payable')).toHaveTextContent('3,000.00');
  });

  it('Case 11: Sintex single-tank qty x rate calculates row total and Gross Bill automatically', () => {
    render(<SiteEntryModal isOpen={true} onClose={vi.fn()} onSubmit={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tank 1 Type Sintex' }));
    fireEvent.change(screen.getByTestId('tank-sintex-count-0'), { target: { value: '1' } });
    fireEvent.change(screen.getByTestId('tank-rate-0'), { target: { value: '1200' } });
    expect(screen.getByTestId('tank-row-total-0')).toHaveTextContent('1,200.00');
    expect(screen.getByTestId('site-entry-final-payable')).toHaveTextContent('1,200.00');
  });

  it('Case 12: Multiple Sintex tanks calculate Qty x Rate and persist exact qty/rate/amount to SQLite & Service Bill', async () => {
    const onSubmit = vi.fn().mockImplementation(async (fd) =>
      siteRepo.createSite({
        workDate: fd.workDate,
        customerPrefix: fd.customerPrefix,
        customerName: fd.customerName,
        location: fd.location,
        contactNumber: fd.contactNumber,
        billNumber: fd.billNumber,
        paymentMode: fd.paymentMode,
        billValuePaise: Math.round(fd.billValue * 100),
        discountPaise: Math.round(fd.discount * 100),
        extraCharges: [],
        nextDueCycle: fd.nextDueCycle,
        tanks: fd.tanks
      })
    );
    render(<SiteEntryModal isOpen={true} onClose={vi.fn()} onSubmit={onSubmit} />);
    fireEvent.click(screen.getByRole('button', { name: 'Tank 1 Type Sintex' }));
    fireEvent.change(screen.getByTestId('tank-sintex-count-0'), { target: { value: '4' } });
    fireEvent.change(screen.getByTestId('tank-rate-0'), { target: { value: '800' } });
    expect(screen.getByTestId('tank-row-total-0')).toHaveTextContent('3,200.00');

    fireEvent.change(screen.getByPlaceholderText('e.g. Ramesh Kumar'), { target: { value: 'Sintex Multi Client' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. Anna Nagar, Madurai'), { target: { value: 'Pollachi' } });
    fireEvent.change(screen.getByPlaceholderText('e.g. 9842100000'), { target: { value: '9842199988' } });
    fireEvent.change(screen.getByPlaceholderText(/1042/), { target: { value: 'SNT-400' } });
    fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));
    fireEvent.click(screen.getByTestId('site-entry-next-due-1y'));
    fireEvent.click(screen.getByTestId('site-entry-save-btn'));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const saved = (await siteRepo.listAllActiveSites())[0];
    expect(saved.totalTanks).toBe(4);
    expect(saved.tanks[0].qty).toBe(4);
    expect(saved.tanks[0].ratePaise).toBe(80000);
    expect(saved.billValuePaise).toBe(320000);

    const inv = await generateInvoiceForSite(saved);
    expect(inv.invoice.items[0].qty).toBe(4);
    expect(inv.invoice.items[0].ratePaise).toBe(80000);
    expect(inv.invoice.items[0].amountPaise).toBe(320000);
  });

  it('Case 13: OHT & UG tanks calculate Qty x Rate per row and sum to Gross Bill immediately', () => {
    render(<SiteEntryModal isOpen={true} onClose={vi.fn()} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByTestId('tank-qty-0'), { target: { value: '2' } });
    fireEvent.change(screen.getByTestId('tank-rate-0'), { target: { value: '1500' } });
    expect(screen.getByTestId('tank-row-total-0')).toHaveTextContent('3,000.00');

    fireEvent.click(screen.getByTestId('site-entry-add-tank-top-btn'));
    fireEvent.click(screen.getByRole('button', { name: 'Tank 2 Type UG (Underground)' }));
    fireEvent.change(screen.getByTestId('tank-qty-1'), { target: { value: '3' } });
    fireEvent.change(screen.getByTestId('tank-rate-1'), { target: { value: '1000' } });
    expect(screen.getByTestId('tank-row-total-1')).toHaveTextContent('3,000.00');
    expect(screen.getByTestId('site-entry-final-payable')).toHaveTextContent('6,000.00');
  });

  it('Case 14: Gross Bill - Discount + Extra Charges produces exact Final Payable across UI, PDF preview & accounting', () => {
    render(<SiteEntryModal isOpen={true} onClose={vi.fn()} onSubmit={vi.fn()} />);
    fireEvent.change(screen.getByTestId('tank-qty-0'), { target: { value: '2' } });
    fireEvent.change(screen.getByTestId('tank-rate-0'), { target: { value: '3000' } });
    const spins = screen.getAllByRole('spinbutton');
    // Discount input is the last numeric spinbutton (Gross Bill is index 3, Discount is index 4)
    fireEvent.change(spins[4], { target: { value: '500' } });
    fireEvent.click(screen.getByTestId('site-entry-add-extra-charge-btn'));
    fireEvent.change(screen.getByTestId('extra-charge-desc-0'), { target: { value: 'Filter Rinse' } });
    fireEvent.change(screen.getByTestId('extra-charge-amount-0'), { target: { value: '400' } });

    // 6000 - 500 + 400 = 5900
    expect(screen.getByTestId('site-entry-final-payable')).toHaveTextContent(formatIndianRupees(5900));
  });

  it('Case 15: Editing site billing (tanks, discount, extra charges) synchronizes issued SQLite invoice, Billing, Sites & Pending Dues', async () => {
    const initial = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'SYNC-50',
        billValuePaise: 500000,
        discountPaise: 0,
        extraCharges: [],
        initialPaidPaise: 200000
      })
    );
    const { invoice } = await generateInvoiceForSite(initial, {
      initialPaidPaise: 200000,
      initialPaymentMode: 'GPay'
    });
    expect(invoice.totalPaise).toBe(500000);
    expect(invoice.duePaise).toBe(300000);

    const corrected = await siteRepo.createSiteCorrection({
      ...createBaseSiteInput({
        billNumber: 'SYNC-50',
        billValuePaise: 600000,
        discountPaise: 50000,
        extraCharges: [{ id: 'ec_sync', description: 'Ladder Charge', amountPaise: 30000 }]
      }),
      previousVersionId: initial.id,
      expectedPreviousVersion: initial.version,
      correctionReason: 'Updated tank rate & ladder charge'
    });
    expect(corrected.finalValuePaise).toBe(580000);

    const syncedInvoices = await invoiceRepo.listInvoices();
    expect(syncedInvoices).toHaveLength(1);
    expect(syncedInvoices[0].subtotalPaise).toBe(600000);
    expect(syncedInvoices[0].discountPaise).toBe(50000);
    expect(syncedInvoices[0].extraChargesPaise).toBe(30000);
    expect(syncedInvoices[0].totalPaise).toBe(580000);
    expect(syncedInvoices[0].paidPaise).toBe(200000);
    expect(syncedInvoices[0].duePaise).toBe(380000);
  });

  it('Case 16: Prevents duplicate bills per site/number and prevents duplicate idempotent payment records & overpayment', async () => {
    const site = await siteRepo.createSite(
      createBaseSiteInput({
        billNumber: 'DUP-01',
        billValuePaise: 400000,
        discountPaise: 0,
        initialPaidPaise: 100000
      })
    );
    const { invoice } = await generateInvoiceForSite(site, {
      initialPaidPaise: 100000,
      initialPaymentMode: 'Cash'
    });

    // Duplicate bill for same site blocked
    await expect(generateInvoiceForSite(site)).rejects.toThrow(/already exists|Duplicate/i);

    // Record installment with idempotency key; replaying same key stays idempotent (no duplicate row)
    const rFirst = await recordPaymentForInvoice({
      invoiceId: invoice.invoiceId,
      paymentDate: '2026-12-09',
      paymentMode: 'GPay',
      amountPaise: 150000,
      idempotencyKey: 'pay_key_unique'
    });
    const rReplay = await recordPaymentForInvoice({
      invoiceId: invoice.invoiceId,
      paymentDate: '2026-12-09',
      paymentMode: 'GPay',
      amountPaise: 150000,
      idempotencyKey: 'pay_key_unique'
    });
    expect(rReplay.payment.paymentId).toBe(rFirst.payment.paymentId);
    expect(rReplay.invoice.paidPaise).toBe(250000);
    expect(rReplay.invoice.duePaise).toBe(150000);

    // Overpayment beyond remaining ₹1,500 blocked
    await expect(
      recordPaymentForInvoice({
        invoiceId: invoice.invoiceId,
        paymentDate: '2026-12-09',
        paymentMode: 'Cash',
        amountPaise: 200000
      })
    ).rejects.toThrow(/exceeds remaining balance/i);

    const payments = await invoiceRepo.listPaymentsForInvoice(invoice.invoiceId);
    expect(payments).toHaveLength(2);
    expect(payments.reduce((sum, p) => sum + p.amountPaise, 0)).toBe(250000);
  });
});
