// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { StandaloneAppShell } from '../../src/components/standalone/StandaloneAppShell';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { CustomersScreen } from '../../src/components/customers/CustomersScreen';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import {
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { createSiteCorrection } from '../../src/services/siteService';
import { generateInvoiceForSite } from '../../src/services/invoiceService';
import * as whatsappBillShare from '../../src/utils/whatsappBillShare';
import { formatIndianRupees } from '../../src/utils/money';

describe('VWS — Generated Bills Visible in Billing Across Site Preview, Unpaid/Partial, Edits & App Restart', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await resetSqliteConnectionForTesting();
    Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn()
    });
  });

  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
  });

  it('Tests 1-7: Generates bill from Site Preview (including blank optional Physical Bill Book No.), inserts into SQLite, shows immediately in Billing (paid, unpaid, partial), and persists after app close & restart', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vws-bill-e2e-'));
    const dbFile = path.join(tempDir, 'vws-app.sqlite');

    try {
      // Boot #1 — launch real StandaloneAppShell on fresh file-backed SQLite DB
      const driver1 = new NodeSqliteDriver(dbFile);
      await driver1.open();
      render(<StandaloneAppShell driverOverride={driver1} />);

      await waitFor(() => {
        expect(screen.queryByTestId('standalone-db-loading')).toBeNull();
      });

      // Helper to complete New Site Entry -> Site Preview -> Generate Service Bill via live UI
      const createBillViaSitePreview = async (params: {
        name: string;
        location: string;
        phone: string;
        tankRate: string;
        tankQty?: string;
        billBookNo?: string;
        payType: 'full' | 'partial' | 'zero';
        partialRupees?: string;
        extraDesc?: string;
        extraAmount?: string;
        discountRupees?: string;
      }) => {
        const newSiteButtons = screen.getAllByRole('button', { name: /New Site Entry/i });
        fireEvent.click(newSiteButtons[0]);

        await screen.findByText(/1\. Customer & Location Details/i);

        fireEvent.change(screen.getByTestId('customer-prefix-select'), { target: { value: 'M/s.' } });
        fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), { target: { value: params.name } });
        fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), { target: { value: params.location } });
        fireEvent.change(screen.getByPlaceholderText(/9842100000/i), { target: { value: params.phone } });

        fireEvent.change(screen.getByTestId('tank-rate-0'), { target: { value: params.tankRate } });
        if (params.tankQty) {
          fireEvent.change(screen.getByTestId('tank-qty-0'), { target: { value: params.tankQty } });
        }

        if (params.discountRupees) {
          const spins = screen.getAllByRole('spinbutton');
          // Discount input is the spinbutton immediately after Gross Bill input
          fireEvent.change(spins[spins.length - 1], { target: { value: params.discountRupees } });
        }

        if (params.extraDesc && params.extraAmount) {
          fireEvent.click(screen.getByTestId('site-entry-add-extra-charge-btn'));
          fireEvent.change(screen.getByTestId('extra-charge-desc-0'), { target: { value: params.extraDesc } });
          fireEvent.change(screen.getByTestId('extra-charge-amount-0'), { target: { value: params.extraAmount } });
        }

        fireEvent.click(screen.getByTestId(`site-entry-pay-type-${params.payType}`));
        if (params.payType === 'partial' && params.partialRupees) {
          fireEvent.change(screen.getByTestId('site-entry-partial-paid-input'), {
            target: { value: params.partialRupees }
          });
        }

        if (params.billBookNo !== undefined) {
          fireEvent.change(screen.getByPlaceholderText(/Optional \(e\.g\./i), {
            target: { value: params.billBookNo }
          });
        }

        fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));
        fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));

        // Open Site Preview
        fireEvent.click(screen.getByTestId('site-entry-preview-btn'));
        await screen.findByRole('heading', { name: /^Site Preview$/i });

        // Generate Service Bill from Site Preview
        fireEvent.click(screen.getByRole('button', { name: /^Generate Service Bill$/i }));

        // Wait for saved Service Bill view modal to appear
        await screen.findByRole('button', { name: /Open Site Record/i });
        fireEvent.click(screen.getByRole('button', { name: /Close invoice preview/i }));
      };

      // Test 1 & 2: Unpaid bill WITHOUT optional Physical Bill Book No. -> auto-assigns VWS-0001
      await createBillViaSitePreview({
        name: 'Zero Due Plastics',
        location: 'Peelamedu, Coimbatore',
        phone: '9842101111',
        tankRate: '2500',
        tankQty: '2',
        discountRupees: '500',
        extraDesc: 'Ladder Fee',
        extraAmount: '300',
        payType: 'zero'
      });

      // Test 7: Partially paid bill WITH explicit Bill Book No. 'MAN-702'
      await createBillViaSitePreview({
        name: 'Partial Pumps Pvt Ltd',
        location: 'Ganapathy, Coimbatore',
        phone: '9842102222',
        tankRate: '3000',
        tankQty: '1',
        billBookNo: 'MAN-702',
        payType: 'partial',
        partialRupees: '1200'
      });

      // Check SQLite directly (Test 2)
      const invRepo1 = new SqliteInvoiceRepository(driver1);
      const savedInvoicesBoot1 = await invRepo1.listInvoices();
      expect(savedInvoicesBoot1).toHaveLength(2);

      const unpaidInv = savedInvoicesBoot1.find((i) => i.customerName === 'Zero Due Plastics');
      const partialInv = savedInvoicesBoot1.find((i) => i.customerName === 'Partial Pumps Pvt Ltd');
      expect(unpaidInv).toBeDefined();
      expect(partialInv).toBeDefined();

      expect(unpaidInv!.invoiceNumber).toBe('VWS-0001');
      expect(unpaidInv!.siteId).toBeTruthy();
      expect(unpaidInv!.customerId).toBeTruthy();
      expect(unpaidInv!.invoiceId).toBe(`inv_${unpaidInv!.siteId}`);
      // 2 * 2500 - 500 + 300 = 4800
      expect(unpaidInv!.subtotalPaise).toBe(500000);
      expect(unpaidInv!.discountPaise).toBe(50000);
      expect(unpaidInv!.extraChargesPaise).toBe(30000);
      expect(unpaidInv!.totalPaise).toBe(480000);
      expect(unpaidInv!.paidPaise).toBe(0);
      expect(unpaidInv!.duePaise).toBe(480000);

      expect(partialInv!.invoiceNumber).toBe('MAN-702');
      expect(partialInv!.totalPaise).toBe(300000);
      expect(partialInv!.paidPaise).toBe(120000);
      expect(partialInv!.duePaise).toBe(180000);

      // Test 3, 6 & 7: Open Billing tab immediately and confirm BOTH unpaid and partially paid bills appear with full details
      const billNavButtons = screen.getAllByRole('button', { name: /^Bill$/i });
      fireEvent.click(billNavButtons[0]);

      await screen.findByPlaceholderText(/Search receipt no/i);
      const desktopRowUnpaid = screen.getByTestId(`billing-invoice-row-${unpaidInv!.invoiceId}`);
      expect(desktopRowUnpaid).toHaveTextContent('VWS-0001');
      expect(desktopRowUnpaid).toHaveTextContent('M/s. Zero Due Plastics');
      expect(desktopRowUnpaid).toHaveTextContent('9842101111');
      expect(desktopRowUnpaid).toHaveTextContent('Peelamedu, Coimbatore');
      expect(desktopRowUnpaid).toHaveTextContent('2× OHT @ ₹2,500.00');
      expect(desktopRowUnpaid).toHaveTextContent('Discount: ₹500.00');
      expect(desktopRowUnpaid).toHaveTextContent('Incl. Extra: ₹300.00');
      expect(desktopRowUnpaid).toHaveTextContent('₹4,800.00');
      expect(desktopRowUnpaid).toHaveTextContent('Unpaid');

      const desktopRowPartial = screen.getByTestId(`billing-invoice-row-${partialInv!.invoiceId}`);
      expect(desktopRowPartial).toHaveTextContent('MAN-702');
      expect(desktopRowPartial).toHaveTextContent('M/s. Partial Pumps Pvt Ltd');
      expect(desktopRowPartial).toHaveTextContent('Paid: ₹1,200.00');
      expect(desktopRowPartial).toHaveTextContent('Due: ₹1,800.00');
      expect(desktopRowPartial).toHaveTextContent('Partial');

      // Test 4 & 5: Simulate complete app close and restart (unmount React, close SQLite, reopen fresh driver)
      cleanup();
      await resetSqliteConnectionForTesting();

      const driver2 = new NodeSqliteDriver(dbFile);
      await driver2.open();
      render(<StandaloneAppShell driverOverride={driver2} />);

      await waitFor(() => {
        expect(screen.queryByTestId('standalone-db-loading')).toBeNull();
      });

      // Open Billing after restart (zero in-memory state from boot #1)
      fireEvent.click(screen.getAllByRole('button', { name: /^Bill$/i })[0]);
      await screen.findByPlaceholderText(/Search receipt no/i);

      const restartedUnpaid = await screen.findByTestId(`billing-invoice-row-${unpaidInv!.invoiceId}`);
      expect(restartedUnpaid).toHaveTextContent('VWS-0001');
      expect(restartedUnpaid).toHaveTextContent('M/s. Zero Due Plastics');
      expect(restartedUnpaid).toHaveTextContent('₹4,800.00');

      const restartedPartial = await screen.findByTestId(`billing-invoice-row-${partialInv!.invoiceId}`);
      expect(restartedPartial).toHaveTextContent('MAN-702');
      expect(restartedPartial).toHaveTextContent('₹3,000.00');
      expect(restartedPartial).toHaveTextContent('Due: ₹1,800.00');
    } finally {
      await resetSqliteConnectionForTesting();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('Tests 8-10: Synchronizes bill edits across Billing, Recent Site Visits View Bill, Customer History, Accounts, and Pending Payment Details; shares on WhatsApp without duplicating bills; prevents duplicate generation', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vws-bill-sync-'));
    const dbFile = path.join(tempDir, 'vws-sync.sqlite');

    try {
      const driver = new NodeSqliteDriver(dbFile);
      await driver.open();
      await resetSqliteConnectionForTesting();
      const { initializeStandaloneDatabase } = await import('../../src/db/sqliteConnection');
      await initializeStandaloneDatabase({ driver });

      const siteRepo = new SqliteSiteRepository(driver);
      const invRepo = new SqliteInvoiceRepository(driver);
      const custRepo = new SqliteCustomerRepository(driver);

      // Create site without manual billNumber and generate sequential bill -> auto VWS-0001
      const site = await siteRepo.createSite({
        workDate: '2026-12-12',
        customerPrefix: 'Mr.',
        customerName: 'Senthil Kumar',
        location: 'RS Puram, Coimbatore',
        contactNumber: '9894098940',
        billNumber: '',
        paymentMode: 'GPay',
        billValuePaise: 300000,
        discountPaise: 0,
        extraCharges: [],
        initialPaidPaise: 100000,
        nextDueCycle: '6_MONTH',
        tanks: [{ tankType: 'OHT', qty: 1, ratePaise: 300000, length: 10, breadth: 8, height: 5 }]
      });

      const gen1 = await generateInvoiceForSite(site, {
        initialPaidPaise: 100000,
        initialPaymentMode: 'GPay',
        initialPaymentDate: '2026-12-12'
      });
      expect(gen1.invoiceNumber).toBe('VWS-0001');

      // Test 10: Duplicate bill generation prevented for same site
      const refreshedSite = (await siteRepo.listAllActiveSites())[0];
      expect(refreshedSite.billNumber).toBe('VWS-0001');
      await expect(generateInvoiceForSite(refreshedSite)).rejects.toThrow(/already has generated invoice|Duplicate/i);

      // Same physical bill-book number across a second site is also blocked
      const site2 = await siteRepo.createSite({
        workDate: '2026-12-12',
        customerPrefix: 'Mrs.',
        customerName: 'Revathi',
        location: 'Ukkadam',
        contactNumber: '9842109999',
        billNumber: 'VWS-0001',
        paymentMode: 'Cash',
        billValuePaise: 200000,
        discountPaise: 0,
        extraCharges: [],
        tanks: [{ tankType: 'UG', qty: 1, ratePaise: 200000, length: 8, breadth: 6, height: 5 }]
      });
      await expect(generateInvoiceForSite(site2)).rejects.toThrow(/Duplicate invoice number prevented/i);

      // Test 8: Edit bill (add extra charge + update tank rate + discount)
      const corrected = await createSiteCorrection(refreshedSite, {
        workDate: '2026-12-12',
        customerId: refreshedSite.customerId,
        customerPrefix: 'Mr.',
        customerName: 'Senthil Kumar',
        location: 'RS Puram, Coimbatore',
        contactNumber: '9894098940',
        billNumber: 'VWS-0001',
        paymentMode: 'GPay',
        billValue: 4000,
        discount: 200,
        extraCharges: [{ id: 'ec_1', description: 'Enzyme Wash', amountPaise: 50000 }],
        nextDueCycle: '6_MONTH',
        tanks: [{ tankType: 'OHT', qty: 2, ratePaise: 200000, length: 10, breadth: 8, height: 5 }]
      });
      // 4000 - 200 + 500 = 4300; paid 1000 -> due 3300
      expect(corrected.finalValuePaise).toBe(430000);

      const allSites = await siteRepo.listAllActiveSites();
      const allCustomers = await custRepo.listCustomers();
      const allInvoices = await invRepo.listInvoices();
      const allPayments = await invRepo.listInvoicePayments();

      expect(allInvoices).toHaveLength(1);
      const updatedInv = allInvoices[0];
      expect(updatedInv.totalPaise).toBe(430000);
      expect(updatedInv.paidPaise).toBe(100000);
      expect(updatedInv.duePaise).toBe(330000);

      // BillingScreen reflects edited bill
      render(
        <BillingScreen
          sites={allSites}
          invoices={allInvoices}
          paymentHistory={allPayments}
          branding={DEFAULT_BUSINESS_BRANDING}
          onOpenSiteRecord={vi.fn()}
          onOpenBrandingSettings={vi.fn()}
        />
      );
      const billingRow = screen.getByTestId(`billing-invoice-row-${updatedInv.invoiceId}`);
      expect(billingRow).toHaveTextContent('VWS-0001');
      expect(billingRow).toHaveTextContent('2× OHT @ ₹2,000.00');
      expect(billingRow).toHaveTextContent('Discount: ₹200.00');
      expect(billingRow).toHaveTextContent('Incl. Extra: ₹500.00');
      expect(billingRow).toHaveTextContent(formatIndianRupees(4300));
      expect(billingRow).toHaveTextContent('Due: ₹3,300.00');

      // Test 9: Dashboard Recent Site Visits View Bill + WhatsApp Share do NOT create duplicate bills
      cleanup();
      const shareSpy = vi.spyOn(whatsappBillShare, 'shareInvoicePdfViaWhatsApp').mockResolvedValue({
        status: 'WHATSAPP_OPENED',
        shareInitiated: true,
        whatsappAvailable: true,
        fileName: 'VWS_VWS-0001.pdf',
        fallbackWhatsAppUrl: 'https://wa.me/919894098940',
        message: 'WhatsApp opened.'
      });

      render(
        <DashboardScreen
          selectedYear={2026}
          sites={allSites}
          allSites={allSites}
          deletedSites={[]}
          accounts={[]}
          invoices={allInvoices}
          paymentHistory={allPayments}
          customers={allCustomers}
          branding={DEFAULT_BUSINESS_BRANDING}
          onOpenSiteRecord={vi.fn()}
          onOpenNewSiteModal={vi.fn()}
          onOpenAccountsEntry={vi.fn()}
          onNavigateToTab={vi.fn()}
        />
      );
      fireEvent.click(screen.getByTestId('recent-site-nav-all-button'));
      fireEvent.click(screen.getAllByTestId(`recent-site-view-bill-${corrected.id}`)[0]);
      await screen.findByText(/Enzyme Wash/i);
      fireEvent.click(screen.getByRole('button', { name: /Close invoice preview/i }));

      fireEvent.click(screen.getAllByTestId(`recent-site-whatsapp-bill-${corrected.id}`)[0]);
      await screen.findByTestId('whatsapp-bill-share-modal');
      fireEvent.click(screen.getByTestId('whatsapp-bill-confirm-send-btn'));
      await waitFor(() => expect(shareSpy).toHaveBeenCalledTimes(1));
      expect(shareSpy.mock.calls[0][0].invoice.totalPaise).toBe(430000);
      expect(await invRepo.listInvoices()).toHaveLength(1);
      shareSpy.mockRestore();

      cleanup();

      const { PendingDuesScreen } = await import('../../src/components/dashboard/PendingDuesScreen');

      // PendingDuesScreen reflects edited balance
      render(
        <PendingDuesScreen
          sites={allSites}
          invoices={allInvoices}
          customers={allCustomers}
          paymentHistory={allPayments}
          onBackToDashboard={vi.fn()}
          onOpenSiteRecord={vi.fn()}
        />
      );
      expect(screen.getByTestId('pending-dues-total-amount')).toHaveTextContent('3,300');

      cleanup();

      // CustomersScreen reflects edited invoice in Customer History
      render(
        <CustomersScreen
          customers={allCustomers}
          sites={allSites}
          invoices={allInvoices}
          paymentHistory={allPayments}
          initialSelectedCustomerId={corrected.customerId}
          onOpenSiteRecord={vi.fn()}
          onOpenBillingForCustomer={vi.fn()}
        />
      );
      expect(screen.getByText(/Receipt #VWS-0001/i)).toBeInTheDocument();
      expect(screen.getAllByText(/4,300\.00/).length).toBeGreaterThanOrEqual(1);

      cleanup();

      // AccountsScreen reflects Daily Collections payment
      render(
        <AccountsScreen
          selectedYear={2026}
          accounts={[]}
          paymentHistory={allPayments}
          branding={DEFAULT_BUSINESS_BRANDING}
          initialSelectedDate="2026-12-12"
        />
      );
      const dailyCollections = screen.getByTestId('accounts-daily-collections-card');
      expect(dailyCollections).toHaveTextContent('1,000.00');
    } finally {
      await resetSqliteConnectionForTesting();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
