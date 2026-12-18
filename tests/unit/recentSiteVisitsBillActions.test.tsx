// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { mockSharePdfToWhatsApp } = vi.hoisted(() => ({
  mockSharePdfToWhatsApp: vi.fn()
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    registerPlugin: vi.fn((name: string) => {
      if (name === 'VwsWhatsAppShare') {
        return { sharePdfToWhatsApp: mockSharePdfToWhatsApp };
      }
      return {};
    })
  },
  registerPlugin: vi.fn((name: string) => {
    if (name === 'VwsWhatsAppShare') {
      return { sharePdfToWhatsApp: mockSharePdfToWhatsApp };
    }
    return {};
  })
}));

vi.mock('@capacitor/filesystem', () => ({
  Directory: { Documents: 'DOCUMENTS', Cache: 'CACHE' },
  Filesystem: {
    stat: vi.fn().mockRejectedValue(new Error('not found')),
    writeFile: vi.fn().mockResolvedValue({ uri: 'file:///storage/VWS_Backups/test.pdf' })
  }
}));

vi.mock('@capacitor/share', () => ({
  Share: {
    canShare: vi.fn().mockResolvedValue({ value: true }),
    share: vi.fn().mockResolvedValue({ activityType: 'com.whatsapp' })
  }
}));

import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import {
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { generateInvoiceForSite, resolveInvoiceForSite } from '../../src/services/invoiceService';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { formatIndianRupees } from '../../src/utils/money';

describe('Dashboard Recent Site Visits — View Bill Persistence & WhatsApp PDF Sharing', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    await resetSqliteConnectionForTesting();

    if (!URL.createObjectURL) {
      URL.createObjectURL = vi.fn(() => 'blob:vws-test-url');
    } else {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:vws-test-url');
    }
    if (!URL.revokeObjectURL) {
      URL.revokeObjectURL = vi.fn();
    } else {
      vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    }
  });

  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1-5, 7-8: Persists View Bill across app close/reopen, updates after bill edits, matches right customer/bill, and hides actions on unbilled sites', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vws-recent-bill-'));
    const dbFile = path.join(tempDir, 'vws-bills.sqlite');

    try {
      // Session 1: Create billed site + unbilled site + second billed site, generate bills, view immediately
      const boot1 = new NodeSqliteDriver(dbFile);
      await boot1.open();
      await initializeStandaloneDatabase({ driver: boot1 });

      const siteRepo1 = new SqliteSiteRepository(boot1);
      const invRepo1 = new SqliteInvoiceRepository(boot1);

      const billedSite1 = await siteRepo1.createSite({
        workDate: '2026-12-09',
        customerPrefix: 'M/s.',
        customerName: 'Kaveri Spinning Mills',
        location: 'Avinashi, Tiruppur',
        contactNumber: '9842100111',
        billNumber: 'RSV-101',
        paymentMode: 'GPay',
        billValuePaise: 500000,
        discountPaise: 50000,
        extraCharges: [{ id: 'ec_1', description: 'Sludge Pipe', amountPaise: 30000 }],
        initialPaidPaise: 300000,
        nextDueCycle: '6_MONTH',
        tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 500000 }]
      });
      const gen1 = await generateInvoiceForSite(billedSite1, {
        initialPaidPaise: 300000,
        initialPaymentMode: 'GPay',
        initialPaymentDate: '2026-12-09'
      });

      const billedSite2 = await siteRepo1.createSite({
        workDate: '2026-12-09',
        customerPrefix: 'Mrs.',
        customerName: 'Revathi Textiles',
        location: 'Perundurai',
        contactNumber: '9777788888',
        billNumber: 'RSV-102',
        paymentMode: 'Cash',
        billValuePaise: 300000,
        discountPaise: 0,
        nextDueCycle: '1_YEAR',
        tanks: [{ tankType: 'Sintex', measurementMode: 'SINTEX', qty: 3, ratePaise: 100000, length: 0, breadth: 0, height: 0, capacityLitres: 1000 }]
      });
      await generateInvoiceForSite(billedSite2, {
        initialPaidPaise: 300000,
        initialPaymentMode: 'Cash',
        initialPaymentDate: '2026-12-09'
      });

      const unbilledSite = await siteRepo1.createSite({
        workDate: '2026-12-09',
        customerPrefix: 'Mr.',
        customerName: 'Unbilled Site Owner',
        location: 'Erode',
        contactNumber: '9666655555',
        billNumber: 'TMP-999',
        paymentMode: 'Transfer',
        billValuePaise: 250000,
        discountPaise: 0,
        nextDueCycle: '6_MONTH',
        tanks: [{ tankType: 'UG', length: 8, breadth: 6, height: 5 }]
      });

      // Immediately verify View Bill is resolved & displayed before close
      const activeSites1 = await siteRepo1.listAllActiveSites();
      const invoices1 = await invRepo1.listInvoices();
      expect(activeSites1).toHaveLength(3);
      expect(resolveInvoiceForSite(billedSite1, invoices1)?.invoiceId).toBe(gen1.invoiceId);
      expect(resolveInvoiceForSite(unbilledSite, invoices1)).toBeNull();

      // Simulate closing app completely
      await resetSqliteConnectionForTesting();
      await boot1.close();

      // Session 2: Fresh SQLite reopen on same DB file (zero ephemeral React state)
      const boot2 = new NodeSqliteDriver(dbFile);
      await boot2.open();
      await initializeStandaloneDatabase({ driver: boot2 });

      const siteRepo2 = new SqliteSiteRepository(boot2);
      const invRepo2 = new SqliteInvoiceRepository(boot2);
      const custRepo2 = new SqliteCustomerRepository(boot2);

      const reloadedSites = await siteRepo2.listAllActiveSites();
      const reloadedInvoices = await invRepo2.listInvoices();
      const reloadedCustomers = await custRepo2.listCustomers();
      expect(reloadedInvoices).toHaveLength(2);

      const { rerender } = render(
        <DashboardScreen
          selectedYear={2026}
          sites={reloadedSites}
          allSites={reloadedSites}
          accounts={[]}
          invoices={reloadedInvoices}
          customers={reloadedCustomers}
          branding={DEFAULT_BUSINESS_BRANDING}
          referenceDateIso="2026-12-09"
          onOpenNewSiteModal={vi.fn()}
          onOpenAccountsEntry={vi.fn()}
          onNavigateToTab={vi.fn()}
        />
      );

      // Both billed sites show View Bill & Send Bill on WhatsApp; unbilled site shows neither
      const viewBill1Btn = screen.getByTestId(`recent-site-view-bill-${billedSite1.id}`);
      expect(viewBill1Btn).toBeInTheDocument();
      expect(screen.getByTestId(`recent-site-whatsapp-bill-${billedSite1.id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`recent-site-view-bill-${billedSite2.id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`recent-site-whatsapp-bill-${billedSite2.id}`)).toBeInTheDocument();

      expect(screen.queryByTestId(`recent-site-view-bill-${unbilledSite.id}`)).toBeNull();
      expect(screen.queryByTestId(`recent-site-whatsapp-bill-${unbilledSite.id}`)).toBeNull();
      expect(screen.queryByTestId(`recent-site-desktop-view-bill-${unbilledSite.id}`)).toBeNull();

      // Clicking View Bill on Site 2 opens Site 2's saved bill (Mrs. Revathi Textiles / RSV-102)
      fireEvent.click(screen.getByTestId(`recent-site-view-bill-${billedSite2.id}`));
      expect(await screen.findByText(/Service Bill — #RSV-102/i)).toBeInTheDocument();
      expect(screen.getAllByText(/Mrs\. Revathi Textiles/).length).toBeGreaterThanOrEqual(1);
      fireEvent.click(screen.getByRole('button', { name: 'Close invoice preview' }));

      // Clicking View Bill on Site 1 opens Site 1's bill (M/s. Kaveri Spinning Mills / RSV-101, Total ₹4,800)
      fireEvent.click(viewBill1Btn);
      expect(await screen.findByText(/Service Bill — #RSV-101/i)).toBeInTheDocument();
      expect(screen.getByTestId('invoice-grand-total')).toHaveTextContent('4,800.00');
      fireEvent.click(screen.getByRole('button', { name: 'Close invoice preview' }));

      // Edit Site 1 bill via SQLite correction -> latest version reflected on View Bill without duplicates
      await siteRepo2.createSiteCorrection({
        previousVersionId: billedSite1.id,
        expectedPreviousVersion: billedSite1.version,
        workDate: '2026-12-09',
        customerPrefix: 'M/s.',
        customerName: 'Kaveri Spinning Mills',
        location: 'Avinashi, Tiruppur',
        contactNumber: '9842100111',
        billNumber: 'RSV-101',
        paymentMode: 'GPay',
        billValuePaise: 600000,
        discountPaise: 0,
        extraCharges: [{ id: 'ec_1', description: 'Sludge Pipe', amountPaise: 50000 }],
        nextDueCycle: '6_MONTH',
        tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 600000 }],
        correctionReason: 'Updated tank rate and extra sludge charge'
      });

      const editedSites = await siteRepo2.listAllActiveSites();
      const editedInvoices = await invRepo2.listInvoices();
      expect(editedInvoices).toHaveLength(2); // No duplicate bills created

      rerender(
        <DashboardScreen
          selectedYear={2026}
          sites={editedSites}
          allSites={editedSites}
          accounts={[]}
          invoices={editedInvoices}
          customers={reloadedCustomers}
          branding={DEFAULT_BUSINESS_BRANDING}
          referenceDateIso="2026-12-09"
          onOpenNewSiteModal={vi.fn()}
          onOpenAccountsEntry={vi.fn()}
          onNavigateToTab={vi.fn()}
        />
      );

      fireEvent.click(screen.getByTestId(`recent-site-desktop-view-bill-${billedSite1.id}`));
      expect(await screen.findByText(/Service Bill — #RSV-101/i)).toBeInTheDocument();
      expect(screen.getByTestId('invoice-grand-total')).toHaveTextContent(formatIndianRupees(6500));

      await resetSqliteConnectionForTesting();
      await boot2.close();
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
      } catch {
        // Ignore transient Windows handle lock release
      }
    }
  });

  it('6-7: Shares saved bill PDF via WhatsApp review flow on Android, prepopulates phone, falls back when WhatsApp unavailable, and never claims delivery', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });
    const siteRepo = new SqliteSiteRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);

    const site = await siteRepo.createSite({
      workDate: '2026-12-09',
      customerPrefix: 'M/s.',
      customerName: 'Lakshmi Dairy',
      location: 'Gobichettipalayam',
      contactNumber: '9842144556',
      billNumber: 'WA-777',
      paymentMode: 'Cash',
      billValuePaise: 400000,
      discountPaise: 0,
      initialPaidPaise: 250000,
      nextDueCycle: '6_MONTH',
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 1, ratePaise: 400000 }]
    });
    const gen = await generateInvoiceForSite(site, {
      initialPaidPaise: 250000,
      initialPaymentMode: 'Cash',
      initialPaymentDate: '2026-12-09'
    });

    render(
      <DashboardScreen
        selectedYear={2026}
        sites={[site]}
        allSites={[site]}
        accounts={[]}
        invoices={[gen.invoice]}
        branding={DEFAULT_BUSINESS_BRANDING}
        referenceDateIso="2026-12-09"
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    // Owner opens Send Bill on WhatsApp for review & confirmation before sending
    fireEvent.click(screen.getByTestId(`recent-site-whatsapp-bill-${site.id}`));
    const modal = await screen.findByTestId('whatsapp-bill-share-modal');
    expect(within(modal).getByTestId('whatsapp-bill-phone-input')).toHaveValue('9842144556');
    const msgTextarea = within(modal).getByTestId('whatsapp-bill-message-input') as HTMLTextAreaElement;
    expect(msgTextarea.value).toContain('Receipt No.: WA-777');
    expect(msgTextarea.value).toContain('M/s. Lakshmi Dairy');
    // Customer-facing privacy rule: Due Amount / Balance Due must never appear
    expect(msgTextarea.value).not.toMatch(/Due Amount|Balance Due|Outstanding/i);

    // Case A: Native Android with WhatsApp installed -> direct WhatsApp PDF share with prefilled JID/phone
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    mockSharePdfToWhatsApp.mockResolvedValueOnce({
      opened: true,
      whatsappAvailable: true,
      method: 'WHATSAPP_DIRECT',
      targetPackage: 'com.whatsapp',
      fileUri: 'content://com.vetri.watersolutions.fileprovider/my_cache_images/VWS_Bills/VWS_Invoice_WA-777.pdf'
    });

    fireEvent.click(within(modal).getByTestId('whatsapp-bill-confirm-send-btn'));
    await waitFor(() => expect(mockSharePdfToWhatsApp).toHaveBeenCalledTimes(1), {
      timeout: 8000
    });
    expect(mockSharePdfToWhatsApp.mock.calls[0][0]).toMatchObject({
      fileName: 'VWS_Invoice_WA-777.pdf',
      phoneDigits: '919842144556'
    });
    expect(mockSharePdfToWhatsApp.mock.calls[0][0].base64Pdf.length).toBeGreaterThan(100);
    const statusBanner = await screen.findByTestId('whatsapp-bill-share-status');
    expect(statusBanner).toHaveTextContent(/review and tap Send/i);
    expect(statusBanner).toHaveTextContent(/does not auto-send or claim delivery/i);

    // Case B: WhatsApp unavailable -> falls back to standard Android Share chooser (or Download + WhatsApp Chat)
    mockSharePdfToWhatsApp.mockResolvedValueOnce({
      opened: true,
      whatsappAvailable: false,
      method: 'ANDROID_SHARE_CHOOSER'
    });
    fireEvent.click(within(modal).getByTestId('whatsapp-bill-confirm-send-btn'));
    await waitFor(
      () =>
        expect(screen.getByTestId('whatsapp-bill-share-status')).toHaveTextContent(
          /standard Android Share options/i
        ),
      { timeout: 8000 }
    );

    // Case C: Non-native web fallback -> downloads PDF and exposes Open WhatsApp Chat without claiming delivered
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(Share.share).mockClear();
    fireEvent.click(within(modal).getByTestId('whatsapp-bill-confirm-send-btn'));
    await waitFor(
      () => expect(screen.getByTestId('whatsapp-bill-open-chat-fallback-btn')).toBeInTheDocument(),
      { timeout: 8000 }
    );

    // Sharing never created duplicate invoices in SQLite
    expect(await invRepo.listInvoices()).toHaveLength(1);
    await driver.close();
  });
});
