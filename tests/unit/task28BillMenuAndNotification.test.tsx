// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { buildInvoicePreviewFromSite, generateInvoiceForSite } from '../../src/services/invoiceService';
import { downloadInvoicePdf } from '../../src/services/pdfService';
import {
  resetPdfNotificationDeduplicationForTesting,
  setPdfDownloadNotificationHandlerForTesting,
  verifyAndNotifyInvoicePdfDownloaded
} from '../../src/utils/downloadNotification';
import { resetSqliteConnectionForTesting, initializeStandaloneDatabase } from '../../src/db/sqliteConnection';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { SqliteInvoiceRepository, SqliteSiteRepository } from '../../src/repositories';
import type { SiteRecord } from '../../src/types/database';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    isPluginAvailable: vi.fn(() => false)
  }
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn(),
    stat: vi.fn()
  },
  Directory: {
    Documents: 'DOCUMENTS',
    Cache: 'CACHE'
  }
}));

vi.mock('@capacitor/share', () => ({
  Share: {
    share: vi.fn()
  }
}));

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_bill_notif_1';
  return {
    id,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000011',
    workDate: '2026-10-05',
    originalServiceDate: '2026-10-05',
    customerName: 'Aravindh Paper Mills',
    location: 'Perundurai, Erode',
    contactNumber: '9842100011',
    billNumber: 'INV-0001',
    paymentMode: 'Online',
    totalTanks: 2,
    tanks: [
      { tankIndex: 1, tankType: 'OHT', length: 10, breadth: 10, height: 6, capacityLitres: 16990 },
      { tankIndex: 2, tankType: 'UG', length: 12, breadth: 8, height: 6, capacityLitres: 16310 }
    ],
    billValuePaise: 600000,
    discountPaise: 50000,
    finalValuePaise: 550000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-10-05T10:00:00Z'),
    updatedAt: new Date('2026-10-05T10:00:00Z'),
    ...overrides
  };
}

describe('Task 28 Addition — Bill Screen Actions & Android Download Notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetPdfNotificationDeduplicationForTesting();
    setPdfDownloadNotificationHandlerForTesting(null);
  });

  afterEach(async () => {
    cleanup();
    setPdfDownloadNotificationHandlerForTesting(null);
    await resetSqliteConnectionForTesting();
  });

  it('supports Bill Screen Preview, Save to SQLite, Duplicate Lock, Share truthfulness, and Download PDF', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const createdSite = await siteRepo.createSite({
      workDate: '2026-10-05',
      customerName: 'Aravindh Paper Mills',
      location: 'Perundurai, Erode',
      contactNumber: '9842100011',
      billNumber: 'INV-0001',
      paymentMode: 'GPay',
      tanks: [
        { tankType: 'OHT', length: 10, breadth: 10, height: 6 },
        { tankType: 'UG', length: 12, breadth: 8, height: 6 }
      ],
      billValuePaise: 600000,
      discountPaise: 50000
    });

    const site2 = await siteRepo.createSite({
      workDate: '2026-10-06',
      customerName: 'Duplicate Attempt Site',
      location: 'Erode',
      contactNumber: '9842100012',
      billNumber: 'INV-0001', // collides with INV-0001
      paymentMode: 'Cash',
      tanks: [{ tankType: 'OHT', length: 8, breadth: 6, height: 5 }],
      billValuePaise: 200000,
      discountPaise: 0
    });

    render(
      <BillingScreen
        sites={[createdSite, site2]}
        invoices={[]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: /^Bill$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Create from Site/i })).toBeNull();

    // Generate Service Bill directly from Site Entry workflow and verify duplicate prevention
    const genRes = await generateInvoiceForSite(createdSite);
    expect(genRes.invoiceNumber).toBe('INV-0001');
    const invRepo = new SqliteInvoiceRepository(driver);
    const savedList = await invRepo.listInvoices();
    expect(savedList).toHaveLength(1);
    expect(savedList[0].invoiceNumber).toBe('INV-0001');

    // Duplicate invoice number & duplicate per-site bill are blocked cleanly
    await expect(generateInvoiceForSite(createdSite)).rejects.toThrow();
    await expect(generateInvoiceForSite(site2)).rejects.toThrow();

    // Row actions on Bill screen: View Bill, Share, Download PDF
    cleanup();
    const savedInv = savedList[0];
    render(
      <BillingScreen
        sites={[createdSite]}
        invoices={[savedInv]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );

    fireEvent.click(screen.getAllByRole('button', { name: /^View Bill$/i })[0]);
    const table = within(screen.getByRole('article')).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent?.trim())).toEqual([
      'Qty',
      'Details',
      'Measurement',
      'Capacity',
      'Rate per Tank',
      'Total'
    ]);
    expect(screen.getByTestId('invoice-signature-section')).toHaveClass('flex', 'justify-end');
    fireEvent.click(screen.getByRole('button', { name: /Close invoice preview/i }));

    expect(screen.getAllByRole('button', { name: /^View Bill$/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /^Share$/i }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByRole('button', { name: /^Download PDF$/i }).length).toBeGreaterThanOrEqual(1);

    // Truthful share check: cancelling native Share must NOT claim share succeeded
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.stat)
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockResolvedValue({ type: 'file', size: 4200, ctime: 1, mtime: 1, uri: 'file:///docs/VWS_Invoice_INV-0001.pdf' });
    vi.mocked(Filesystem.writeFile).mockResolvedValue({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Invoice_INV-0001.pdf'
    });
    vi.mocked(Share.share).mockRejectedValueOnce(new Error('Share dismissed'));

    fireEvent.click(screen.getAllByRole('button', { name: /^Share$/i })[0]);
    await waitFor(() => {
      expect(screen.getByText(/sharing was cancelled or did not complete/i)).toBeInTheDocument();
    });

    // Native Share success reported accurately when native Share resolves
    vi.mocked(Share.share).mockResolvedValueOnce({ activityType: 'com.whatsapp' });
    fireEvent.click(screen.getAllByRole('button', { name: /^Share$/i })[0]);
    await waitFor(() => {
      expect(screen.getByText(/Shared "VWS_Invoice_INV-0001/i)).toBeInTheDocument();
    });
  });

  it('triggers Android download notification with exact title/body only after verifying saved PDF, respects denied permission, and prevents failure notifications & duplicates', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    const notifSpy = vi.fn().mockResolvedValue({
      notified: true,
      verified: true,
      permissionGranted: true,
      notificationId: 2801
    });
    setPdfDownloadNotificationHandlerForTesting(notifSpy);

    const inv = buildInvoicePreviewFromSite(makeSite(), DEFAULT_BUSINESS_BRANDING);

    // 1. Successful native save + verified file -> triggers exact notification once
    vi.mocked(Filesystem.stat)
      .mockRejectedValueOnce(new Error('ENOENT')) // resolveUniqueNativeFileName check
      .mockResolvedValueOnce({ type: 'file', size: 5120, ctime: 1, mtime: 1, uri: 'file:///docs/VWS_Invoice_INV-0001.pdf' });
    vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Invoice_INV-0001.pdf'
    });

    const okRes = await downloadInvoicePdf(inv);
    expect(okRes.success).toBe(true);
    expect(okRes.fileName).toBe('VWS_Invoice_INV-0001.pdf');
    expect(okRes.notificationShown).toBe(true);
    expect(notifSpy).toHaveBeenCalledTimes(1);
    expect(notifSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Invoice Downloaded Successfully',
        body: 'VWS invoice PDF saved: VWS_Invoice_INV-0001.pdf',
        fileName: 'VWS_Invoice_INV-0001.pdf',
        mimeType: 'application/pdf'
      })
    );

    // 2. Deduplication guard prevents duplicate notifications for same downloadKey
    const dupCheck = await verifyAndNotifyInvoicePdfDownloaded({
      fileName: 'VWS_Invoice_INV-0001.pdf',
      fileUri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Invoice_INV-0001.pdf',
      downloadKey: 'same_download_key_once'
    });
    expect(dupCheck.notified).toBe(true);
    const dupRetry = await verifyAndNotifyInvoicePdfDownloaded({
      fileName: 'VWS_Invoice_INV-0001.pdf',
      fileUri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Invoice_INV-0001.pdf',
      downloadKey: 'same_download_key_once'
    });
    expect(dupRetry.notified).toBe(false);
    expect(dupRetry.deduplicated).toBe(true);
    expect(notifSpy).toHaveBeenCalledTimes(2);

    // 3. Notification permission denied does NOT block PDF download
    notifSpy.mockResolvedValueOnce({
      notified: false,
      verified: true,
      permissionGranted: false,
      permissionDenied: true
    });
    vi.mocked(Filesystem.stat)
      .mockResolvedValueOnce({ type: 'file', size: 1200, ctime: 1, mtime: 1, uri: 'file:///existing.pdf' })
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockResolvedValueOnce({ type: 'file', size: 5120, ctime: 1, mtime: 1, uri: 'file:///docs/VWS_Invoice_INV-0001_(1).pdf' });
    vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Invoice_INV-0001_(1).pdf'
    });

    const deniedRes = await downloadInvoicePdf(inv);
    expect(deniedRes.success).toBe(true);
    expect(deniedRes.fileName).toBe('VWS_Invoice_INV-0001_(1).pdf');
    expect(deniedRes.notificationShown).toBe(false);
    expect(deniedRes.notificationPermissionDenied).toBe(true);

    // 4. Failed PDF save / failed file existence verification NEVER sends a notification
    const countBeforeFailures = notifSpy.mock.calls.length;
    vi.mocked(Filesystem.stat)
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockRejectedValueOnce(new Error('File missing after write'));
    vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Invoice_INV-0001.pdf'
    });
    await expect(downloadInvoicePdf(inv)).rejects.toThrow(/could not be verified/i);

    vi.mocked(Filesystem.stat).mockRejectedValue(new Error('ENOENT'));
    vi.mocked(Filesystem.writeFile).mockRejectedValueOnce(new Error('Storage full'));
    globalThis.URL.createObjectURL = vi.fn(() => {
      throw new Error('Blocked');
    });
    await expect(downloadInvoicePdf(inv)).rejects.toThrow(/Storage full/i);

    expect(notifSpy).toHaveBeenCalledTimes(countBeforeFailures);
  });
});
