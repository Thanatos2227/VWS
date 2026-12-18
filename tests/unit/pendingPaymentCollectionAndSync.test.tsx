// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import {
  SqliteAccountsRepository,
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import type { CreateInvoicePaymentInput } from '../../src/repositories/interfaces';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { generateInvoiceForSite, recordPaymentForInvoice } from '../../src/services/invoiceService';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { CustomersScreen } from '../../src/components/customers/CustomersScreen';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { formatIndianRupees } from '../../src/utils/money';

describe('VWS — Pending Payment Details, Collection Modes & Cross-Screen Synchronization', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await resetSqliteConnectionForTesting();
  });

  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
  });

  it('1-13: Displays Dashboard Pending Payments icon (total & site count), opens Pending Payment Details, collects Cash/Online partial & full payments, prevents duplicates, persists across restart, syncs all screens, and updates after bill edits', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vws-pending-collect-'));
    const dbFile = path.join(tempDir, 'vws-pending.sqlite');

    try {
      const boot1 = new NodeSqliteDriver(dbFile);
      await boot1.open();
      await initializeStandaloneDatabase({ driver: boot1 });

      const siteRepo1 = new SqliteSiteRepository(boot1);
      const invRepo1 = new SqliteInvoiceRepository(boot1);
      const custRepo1 = new SqliteCustomerRepository(boot1);
      const accRepo1 = new SqliteAccountsRepository(boot1);

      // Site 1: ₹5,000 bill with ₹1,000 initial payment -> ₹4,000 outstanding
      const site1 = await siteRepo1.createSite({
        workDate: '2026-12-09',
        customerPrefix: 'M/s.',
        customerName: 'Coimbatore Dyeing Works',
        location: 'RS Puram, Coimbatore',
        contactNumber: '9842100555',
        billNumber: 'PP-501',
        paymentMode: 'Cash',
        billValuePaise: 500000,
        discountPaise: 0,
        initialPaidPaise: 100000,
        nextDueCycle: '6_MONTH',
        tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 500000 }]
      });
      const gen1 = await generateInvoiceForSite(site1, {
        initialPaidPaise: 100000,
        initialPaymentMode: 'Cash',
        initialPaymentDate: '2026-12-09'
      });

      // Site 2: Unbilled site ₹3,000 with Zero paid -> ₹3,000 outstanding
      const site2 = await siteRepo1.createSite({
        workDate: '2026-12-09',
        customerPrefix: 'Mr.',
        customerName: 'Mahesh Kumar',
        location: 'Erode Bypass',
        contactNumber: '9888877666',
        billNumber: 'PP-502',
        paymentMode: 'GPay',
        billValuePaise: 300000,
        discountPaise: 0,
        initialPaidPaise: 0,
        nextDueCycle: '1_YEAR',
        tanks: [{ tankType: 'UG', length: 8, breadth: 6, height: 5, qty: 1, ratePaise: 300000 }]
      });

      const handleRecordPayment = async (input: CreateInvoicePaymentInput & { siteId?: string }) => {
        if (input.invoiceId) {
          await recordPaymentForInvoice(input);
        } else if (input.siteId) {
          await siteRepo1.recordSitePendingPayment({
            siteId: input.siteId,
            paymentDate: input.paymentDate,
            paymentMode: input.paymentMode,
            amountPaise: input.amountPaise,
            notes: input.notes,
            idempotencyKey: input.idempotencyKey
          });
        }
      };

      const renderDashboard = async (repoSet: {
        siteRepo: SqliteSiteRepository;
        invRepo: SqliteInvoiceRepository;
        custRepo: SqliteCustomerRepository;
      }) => {
        const sites = await repoSet.siteRepo.listAllActiveSites();
        const invoices = await repoSet.invRepo.listInvoices();
        const customers = await repoSet.custRepo.listCustomers();
        const invPays = await repoSet.invRepo.listInvoicePayments();
        const sitePays = await repoSet.siteRepo.listSitePendingPayments();
        const allPay = [...invPays, ...sitePays];
        return { sites, invoices, customers, allPay };
      };

      let snap = await renderDashboard({ siteRepo: siteRepo1, invRepo: invRepo1, custRepo: custRepo1 });
      const { rerender } = render(
        <DashboardScreen
          selectedYear={2026}
          sites={snap.sites}
          allSites={snap.sites}
          accounts={[]}
          invoices={snap.invoices}
          customers={snap.customers}
          paymentHistory={snap.allPay}
          branding={DEFAULT_BUSINESS_BRANDING}
          referenceDateIso="2026-12-09"
          onRecordPayment={handleRecordPayment}
          onOpenNewSiteModal={vi.fn()}
          onOpenAccountsEntry={vi.fn()}
          onNavigateToTab={vi.fn()}
        />
      );

      // 1-2. Dedicated Pending Payments icon shows ₹7,000.00 total and 2 Sites Pending (matches Pending Dues total)
      const pendingIconBtn = screen.getByTestId('dashboard-pending-payments-button');
      expect(within(pendingIconBtn).getByTestId('dashboard-pending-payments-total')).toHaveTextContent(
        formatIndianRupees(7000)
      );
      expect(within(pendingIconBtn).getByTestId('dashboard-pending-payments-site-count')).toHaveTextContent(
        '2 Sites Pending'
      );
      expect(screen.getByTestId('dashboard-pending-dues-total')).toHaveTextContent(formatIndianRupees(7000));
      expect(screen.getByTestId('dashboard-pending-dues-section')).toHaveTextContent('PENDING AMOUNT');
      expect(screen.getByTestId('dashboard-pending-dues-total')).toHaveTextContent('PENDING AMOUNT:');

      // 3-4. Tapping icon opens PENDING AMOUNT screen with all 8 required fields per site/bill
      fireEvent.click(pendingIconBtn);
      const pendingDialog = await screen.findByTestId('pending-dues-screen');
      expect(pendingDialog).toHaveTextContent('PENDING AMOUNT');
      expect(within(pendingDialog).getByTestId('pending-dues-site-count')).toHaveTextContent('2');

      const site1Card = within(pendingDialog).getByTestId(`pending-due-site-card-due_${site1.id}`);
      expect(site1Card).toHaveTextContent('M/s. Coimbatore Dyeing Works');
      expect(site1Card).toHaveTextContent('9842100555');
      expect(site1Card).toHaveTextContent(`Site #${site1.sequenceNumber}`);
      expect(site1Card).toHaveTextContent('RS Puram, Coimbatore');
      expect(site1Card).toHaveTextContent('Bill #PP-501');
      expect(site1Card).toHaveTextContent('09/12/2026');
      expect(site1Card).toHaveTextContent(formatIndianRupees(5000)); // Original bill
      expect(site1Card).toHaveTextContent(formatIndianRupees(1000)); // Total received
      expect(site1Card).toHaveTextContent(formatIndianRupees(4000)); // Outstanding balance

      // 5-9. Collect partial payment of ₹1,500 via Online for Site 1
      fireEvent.click(within(site1Card).getByTestId(`record-payment-btn-${gen1.invoiceId}`));
      const form = screen.getByTestId('record-payment-form');
      expect(within(form).getByTestId('collect-payment-mode-cash')).toBeInTheDocument();
      expect(within(form).getByTestId('collect-payment-mode-online')).toBeInTheDocument();

      fireEvent.change(within(form).getByTestId('record-payment-amount-input'), {
        target: { value: '1500' }
      });
      fireEvent.click(within(form).getByTestId('collect-payment-mode-online'));
      fireEvent.change(within(form).getByTestId('record-payment-date-input'), {
        target: { value: '2026-12-09' }
      });
      fireEvent.click(within(form).getByTestId('record-payment-submit-btn'));
      // Immediate second click while saving or duplicate check does not double count
      fireEvent.click(within(form).getByTestId('record-payment-submit-btn'));

      await waitFor(async () => {
        const list = await invRepo1.listPaymentsForInvoice(gen1.invoiceId);
        expect(list).toHaveLength(2);
      });

      // Duplicate idempotencyKey replay blocked safely in repository too
      await recordPaymentForInvoice({
        invoiceId: gen1.invoiceId,
        paymentDate: '2026-12-09',
        paymentMode: 'Online',
        amountPaise: 50000,
        idempotencyKey: 'dup_collect_key'
      });
      await recordPaymentForInvoice({
        invoiceId: gen1.invoiceId,
        paymentDate: '2026-12-09',
        paymentMode: 'Online',
        amountPaise: 50000,
        idempotencyKey: 'dup_collect_key'
      });
      expect(await invRepo1.listPaymentsForInvoice(gen1.invoiceId)).toHaveLength(3); // 1000 + 1500 + 500 = 3000 paid

      // Collect FULL settlement on unbilled Site 2 (₹3,000) via Cash
      await handleRecordPayment({
        invoiceId: '',
        siteId: site2.id,
        paymentDate: '2026-12-09',
        paymentMode: 'Cash',
        amountPaise: 300000,
        notes: 'Full cash settlement'
      });

      // 10. Reload & confirm Dashboard icon and list drop to ₹2,000.00 and 1 Site Pending (5000 - 3000 = 2000)
      snap = await renderDashboard({ siteRepo: siteRepo1, invRepo: invRepo1, custRepo: custRepo1 });
      rerender(
        <DashboardScreen
          selectedYear={2026}
          sites={snap.sites}
          allSites={snap.sites}
          accounts={[]}
          invoices={snap.invoices}
          customers={snap.customers}
          paymentHistory={snap.allPay}
          branding={DEFAULT_BUSINESS_BRANDING}
          referenceDateIso="2026-12-09"
          onRecordPayment={handleRecordPayment}
          onOpenNewSiteModal={vi.fn()}
          onOpenAccountsEntry={vi.fn()}
          onNavigateToTab={vi.fn()}
        />
      );
      expect(screen.getByTestId('dashboard-pending-payments-total')).toHaveTextContent(formatIndianRupees(2000));
      expect(screen.getByTestId('dashboard-pending-payments-site-count')).toHaveTextContent('1 Site Pending');

      // 12-13. Simulate app restart on file-backed DB and confirm transactions + balances persist intact
      await resetSqliteConnectionForTesting();
      await boot1.close();

      const boot2 = new NodeSqliteDriver(dbFile);
      await boot2.open();
      await initializeStandaloneDatabase({ driver: boot2 });
      const siteRepo2 = new SqliteSiteRepository(boot2);
      const invRepo2 = new SqliteInvoiceRepository(boot2);
      const custRepo2 = new SqliteCustomerRepository(boot2);
      const accRepo2 = new SqliteAccountsRepository(boot2);

      // Edit Site 1 bill upward from ₹5,000 to ₹5,500 -> balance automatically becomes 5,500 - 3,000 = ₹2,500
      await siteRepo2.createSiteCorrection({
        previousVersionId: site1.id,
        expectedPreviousVersion: site1.version,
        workDate: '2026-12-09',
        customerPrefix: 'M/s.',
        customerName: 'Coimbatore Dyeing Works',
        location: 'RS Puram, Coimbatore',
        contactNumber: '9842100555',
        billNumber: 'PP-501',
        paymentMode: 'Cash',
        billValuePaise: 550000,
        discountPaise: 0,
        extraCharges: [],
        nextDueCycle: '6_MONTH',
        tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 550000 }],
        correctionReason: 'Additional pump cleaning charge'
      });

      const snap2 = await renderDashboard({ siteRepo: siteRepo2, invRepo: invRepo2, custRepo: custRepo2 });
      const yearAcc = await accRepo2.listDailyAccountsForYear(2026);
      cleanup();

      // Verify Dashboard reflects updated ₹2,500 outstanding after restart & bill edit
      render(
        <DashboardScreen
          selectedYear={2026}
          sites={snap2.sites}
          allSites={snap2.sites}
          accounts={yearAcc}
          invoices={snap2.invoices}
          customers={snap2.customers}
          paymentHistory={snap2.allPay}
          branding={DEFAULT_BUSINESS_BRANDING}
          referenceDateIso="2026-12-09"
          onOpenNewSiteModal={vi.fn()}
          onOpenAccountsEntry={vi.fn()}
          onNavigateToTab={vi.fn()}
        />
      );
      expect(screen.getByTestId('dashboard-pending-payments-total')).toHaveTextContent(formatIndianRupees(2500));
      expect(screen.getByTestId('dashboard-pending-payments-site-count')).toHaveTextContent('1 Site Pending');

      // 11. Verify AccountsScreen, CustomersScreen (Customer History), and BillingScreen stay synchronized
      cleanup();
      render(
        <AccountsScreen
          selectedYear={2026}
          accounts={yearAcc}
          paymentHistory={snap2.allPay}
          initialSelectedDate="2026-12-09"
        />
      );
      const colCard = screen.getByTestId('accounts-daily-collections-card');
      expect(colCard).toHaveTextContent('Cash: ₹4,000.00'); // 1000 init + 3000 Site 2 cash
      expect(colCard).toHaveTextContent('Online: ₹2,000.00'); // 1500 + 500 Site 1 Online
      expect(colCard).toHaveTextContent('Total: ₹6,000.00');

      cleanup();
      render(
        <CustomersScreen
          customers={snap2.customers}
          sites={snap2.sites}
          invoices={snap2.invoices}
          paymentHistory={snap2.allPay}
          initialSelectedCustomerId={gen1.invoice.customerId}
          onOpenSiteRecord={vi.fn()}
        />
      );
      expect(screen.getByTestId(`customer-invoice-history-${gen1.invoiceId}`)).toHaveTextContent('Due: ₹2,500.00');
      expect(screen.getByTestId('customer-payment-collections-history')).toHaveTextContent('Online');

      cleanup();
      render(
        <BillingScreen
          sites={snap2.sites}
          invoices={snap2.invoices}
          paymentHistory={snap2.allPay}
          branding={DEFAULT_BUSINESS_BRANDING}
          onOpenSiteRecord={vi.fn()}
          onOpenBrandingSettings={vi.fn()}
        />
      );
      expect(screen.getByText(/Partial \(₹2,500\.00 due\)/)).toBeInTheDocument();

      void accRepo1;
      await resetSqliteConnectionForTesting();
      await boot2.close();
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        // Ignore transient Windows handle lock
      }
    }
  });
});
