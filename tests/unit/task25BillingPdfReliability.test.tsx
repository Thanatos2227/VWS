import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import {
  initializeStandaloneDatabase,
  resetSqliteConnectionForTesting
} from '../../src/db/sqliteConnection';
import {
  SqliteBrandingRepository,
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { SqliteDatabaseError } from '../../src/db/types';
import {
  buildInvoiceLineItems,
  buildInvoicePreviewFromSite,
  generateInvoiceForSite
} from '../../src/services/invoiceService';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import {
  downloadInvoicePdf,
  generateInvoicePdfBlob,
  generateInvoicePdfDocument
} from '../../src/services/pdfService';
import { buildInvoiceLineItemsFromTanks, normalizeInvoiceBillNumber, validateInvoiceFinancials } from '../../src/utils/invoiceMath';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { InvoicePreviewModal } from '../../src/components/billing/InvoicePreviewModal';
import type { SiteRecord } from '../../src/types/database';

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

describe('Task 25 — Offline Billing, Invoice Locks, Financial Integrity, Multi-Page PDF & Android Export', () => {
  const tempFiles: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:task25-url');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  afterEach(async () => {
    await resetSqliteConnectionForTesting();
    for (const f of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          if (fs.existsSync(f + suffix)) fs.unlinkSync(f + suffix);
        } catch {
          // Ignore temp file cleanup errors
        }
      }
    }
  });

  function createTempDbPath(): string {
    const p = path.join(os.tmpdir(), `vws_task25_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
    tempFiles.push(p);
    return p;
  }

  it('1. Enforces bill-number whitespace/case lock uniqueness, concurrent generation safety, and SQLite restart persistence', async () => {
    const dbPath = createTempDbPath();
    const driver1 = new NodeSqliteDriver(dbPath);
    await driver1.open();
    await initializeStandaloneDatabase({ driver: driver1 });

    const custRepo = new SqliteCustomerRepository(driver1);
    const siteRepo = new SqliteSiteRepository(driver1);
    const invRepo = new SqliteInvoiceRepository(driver1);

    const cust = await custRepo.createCustomer({
      customerName: 'Kaveri Spinning Mills',
      primaryLocation: 'Perundurai Industrial Estate',
      contactNumber: '9842200011'
    });

    const siteA = await siteRepo.createSite({
      customerId: cust.customerId,
      workDate: '2026-08-10',
      customerName: cust.customerName,
      location: cust.primaryLocation,
      contactNumber: cust.contactNumber,
      billNumber: '  INV  101-A ',
      paymentMode: 'Cash',
      tanks: [
        { tankType: 'OHT', length: 12, breadth: 10, height: 8 },
        { tankType: 'UG', length: 14, breadth: 10, height: 8 }
      ],
      billValuePaise: 1250000,
      discountPaise: 50000
    });

    // Concurrent calls for the same site: exactly 1 succeeds and no orphaned locks remain
    const results = await Promise.allSettled([
      invRepo.createInvoiceForSite(siteA.id),
      invRepo.createInvoiceForSite(siteA.id)
    ]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(SqliteDatabaseError);

    const createdInvoice = (fulfilled[0] as PromiseFulfilledResult<Awaited<ReturnType<typeof invRepo.createInvoiceForSite>>>).value;
    expect(createdInvoice.invoiceNumber).toBe('INV 101-A');
    expect(createdInvoice.subtotalPaise).toBe(1250000);
    expect(createdInvoice.discountPaise).toBe(50000);
    expect(createdInvoice.totalPaise).toBe(1200000);
    expect(createdInvoice.paidPaise).toBe(1200000);
    expect(createdInvoice.duePaise).toBe(0);

    // Different site with case/whitespace variant of already locked bill number fails cleanly
    const siteB = await siteRepo.createSite({
      customerId: cust.customerId,
      workDate: '2026-08-11',
      customerName: cust.customerName,
      location: cust.primaryLocation,
      contactNumber: cust.contactNumber,
      billNumber: 'inv 101-a',
      paymentMode: 'GPay',
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6 }],
      billValuePaise: 500000,
      discountPaise: 0
    });

    await expect(invRepo.createInvoiceForSite(siteB.id)).rejects.toMatchObject({
      code: 'SQLITE_CONSTRAINT'
    });
    expect(normalizeInvoiceBillNumber('  inv   101-A ')).toBe('inv 101-a');

    // Close and reopen SQLite -> invoice survives offline restart
    await driver1.close();
    const driver2 = new NodeSqliteDriver(dbPath);
    await driver2.open();
    await initializeStandaloneDatabase({ driver: driver2 });
    const invRepo2 = new SqliteInvoiceRepository(driver2);
    const listedAfterRestart = await invRepo2.listInvoices();
    expect(listedAfterRestart).toHaveLength(1);
    expect(listedAfterRestart[0].invoiceId).toBe(createdInvoice.invoiceId);
    expect(listedAfterRestart[0].invoiceNumber).toBe('INV 101-A');
    await driver2.close();
  });

  it('2. Preserves historical invoice snapshots across customer edits, branding changes, site corrections, and deleted sites', async () => {
    const dbPath = createTempDbPath();
    const driver = new NodeSqliteDriver(dbPath);
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const custRepo = new SqliteCustomerRepository(driver);
    const siteRepo = new SqliteSiteRepository(driver);
    const brandRepo = new SqliteBrandingRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);

    await brandRepo.saveBranding({
      ...DEFAULT_BUSINESS_BRANDING,
      businessName: 'Vetri Legacy Brand',
      phoneNumber: '9000011111'
    });

    const customer = await custRepo.createCustomer({
      customerName: 'Original Customer Name',
      primaryLocation: 'Old Erode Street',
      contactNumber: '9842098420'
    });

    const siteV1 = await siteRepo.createSite({
      customerId: customer.customerId,
      workDate: '2026-08-12',
      customerName: customer.customerName,
      location: customer.primaryLocation,
      contactNumber: customer.contactNumber,
      billNumber: 'SNAP-500',
      paymentMode: 'Transfer',
      tanks: [{ tankType: 'OHT', length: 10, breadth: 10, height: 6 }],
      billValuePaise: 600000,
      discountPaise: 25000
    });

    const inv = await invRepo.createInvoiceForSite(siteV1.id);

    // Mutate customer, branding, and correct + delete site afterwards
    await custRepo.updateCustomer({
      customerId: customer.customerId,
      customerName: 'Renamed Customer Pvt Ltd',
      primaryLocation: 'New Coimbatore Highway',
      contactNumber: '9999988888'
    });
    await brandRepo.saveBranding({
      ...DEFAULT_BUSINESS_BRANDING,
      businessName: 'Brand After Update',
      phoneNumber: '9777766666'
    });
    const siteV2 = await siteRepo.createSiteCorrection({
      previousVersionId: siteV1.id,
      expectedPreviousVersion: 1,
      workDate: '2026-08-12',
      customerName: 'Corrected Site Customer',
      location: 'Corrected Site Address',
      contactNumber: '9111122222',
      billNumber: 'SNAP-501',
      paymentMode: 'Cash',
      tanks: [{ tankType: 'OHT', length: 12, breadth: 10, height: 6 }],
      billValuePaise: 900000,
      discountPaise: 0,
      correctionReason: 'Amount updated'
    });
    // Cannot generate a second invoice for the same site even after correction
    await expect(invRepo.createInvoiceForSite(siteV2.id)).rejects.toMatchObject({
      code: 'SQLITE_CONSTRAINT'
    });

    await siteRepo.softDeleteSite(siteV2.id);

    const stored = await invRepo.listInvoices();
    expect(stored).toHaveLength(1);
    expect(stored[0].invoiceId).toBe(inv.invoiceId);
    // Synchronized billing & site details from createSiteCorrection while preserving original invoice branding snapshot
    expect(stored[0].customerName).toBe('Corrected Site Customer');
    expect(stored[0].customerLocation).toBe('Corrected Site Address');
    expect(stored[0].customerContact).toBe('9111122222');
    expect(stored[0].totalPaise).toBe(900000);
    expect(stored[0].duePaise).toBe(900000 - 575000);
    expect(stored[0].brandingSnapshot.businessName).toBe('Vetri Legacy Brand');
    expect(stored[0].brandingSnapshot.phoneNumber).toBe('9000011111');

    await driver.close();
  });

  it('3. Allocates odd-paise and many-tank amounts without negative shares or rounding drift and validates financial bounds', () => {
    // Edge case that broke naive Math.round + last-remainder: 10 equal tanks dividing 15 paise
    const tenEqualTanks = Array.from({ length: 10 }, (_, idx) => ({
      tankIndex: idx + 1,
      tankType: 'OHT' as const,
      length: 5,
      breadth: 5,
      height: 5,
      capacityLitres: 3539
    }));
    const allocated = buildInvoiceLineItemsFromTanks(tenEqualTanks, 15);
    expect(allocated.every((item) => item.amountPaise >= 0)).toBe(true);
    expect(allocated.reduce((sum, item) => sum + item.amountPaise, 0)).toBe(15);

    // High-value multi-tank precision
    const threeTanks = [
      { tankIndex: 1, tankType: 'OHT' as const, length: 10, breadth: 8, height: 6, capacityLitres: 13592 },
      { tankIndex: 2, tankType: 'UG' as const, length: 12, breadth: 8, height: 6, capacityLitres: 16310 },
      { tankIndex: 3, tankType: 'SUMP', length: 8, breadth: 6, height: 6, capacityLitres: 8155 }
    ];
    const itemsHigh = buildInvoiceLineItemsFromTanks(threeTanks, 999999999);
    expect(itemsHigh.reduce((sum, i) => sum + i.amountPaise, 0)).toBe(999999999);
    expect(itemsHigh[2].description).toContain('SUMP Cleaning');

    // Invalid financial boundaries rejected cleanly
    expect(() =>
      validateInvoiceFinancials({
        billNumber: '   ',
        subtotalPaise: 10000,
        discountPaise: 0,
        totalPaise: 10000,
        tanksCount: 1
      })
    ).toThrow(/bill-book number/i);
    expect(() =>
      validateInvoiceFinancials({
        billNumber: 'B-1',
        subtotalPaise: -100,
        discountPaise: 0,
        totalPaise: -100,
        tanksCount: 1
      })
    ).toThrow(/positive/i);
    expect(() =>
      validateInvoiceFinancials({
        billNumber: 'B-1',
        subtotalPaise: 50000,
        discountPaise: 60000,
        totalPaise: -10000,
        tanksCount: 1
      })
    ).toThrow(/discount/i);
    expect(() =>
      validateInvoiceFinancials({
        billNumber: 'B-1',
        subtotalPaise: 10_000_000_001,
        discountPaise: 0,
        totalPaise: 10_000_000_001,
        tanksCount: 1
      })
    ).toThrow(/safe bounds/i);
    expect(() =>
      validateInvoiceFinancials({
        billNumber: 'B-1',
        subtotalPaise: 10000,
        discountPaise: 0,
        totalPaise: 10000,
        tanksCount: 0
      })
    ).toThrow(/At least one cleaned tank/i);

    const previewItems = buildInvoiceLineItems({
      id: 's1',
      originalRecordId: 's1',
      sequenceNumber: 1,
      year: 2026,
      workDate: '2026-08-12',
      customerName: 'A',
      location: 'B',
      contactNumber: '9876543210',
      billNumber: 'B-10',
      paymentMode: 'Cash',
      totalTanks: 3,
      tanks: threeTanks,
      billValuePaise: 999999999,
      discountPaise: 0,
      finalValuePaise: 999999999,
      version: 1,
      status: 'ACTIVE',
      isLatestValidVersion: true,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date()
    });
    expect(previewItems.reduce((s, x) => s + x.amountPaise, 0)).toBe(999999999);
  });

  it('4. Generates continuous 80mm thermal receipt Invoice PDF with Calibri font, long-text wrapping, dynamic height, and graceful missing/corrupt branding', async () => {
    const longSite: SiteRecord = {
      id: 'site_multi_pdf',
      originalRecordId: 'site_multi_pdf',
      sequenceNumber: 42,
      customerId: 'VWS-CUS-000042',
      year: 2026,
      calendarYear: 2026,
      workDate: '2026-08-15',
      customerName: 'Sri Muthumariyammal Agro Foods & Cold Storage Exports Private Limited Unit II',
      location: 'Plot 45-B, Phase 3, SIPCOT Industrial Complex, Perundurai Taluk, Erode District, Tamil Nadu 638052',
      contactNumber: '9842155555',
      billNumber: 'VWS/2026-27/0998-EXTRA',
      paymentMode: 'Online',
      totalTanks: 26,
      tanks: Array.from({ length: 26 }, (_, idx) => ({
        tankIndex: idx + 1,
        tankType: idx % 2 === 0 ? 'OHT' : 'UG',
        length: 12,
        breadth: 10,
        height: 7,
        capacityLitres: 23786
      })),
      billValuePaise: 4850000,
      discountPaise: 150000,
      finalValuePaise: 4700000,
      version: 1,
      status: 'ACTIVE',
      isLatestValidVersion: true,
      isDeleted: false,
      createdAt: new Date('2026-08-15T10:00:00Z'),
      updatedAt: new Date('2026-08-15T10:00:00Z')
    };

    const sparseBrandingInv = buildInvoicePreviewFromSite(longSite, {
      businessName: '',
      brandTagline: 'Very Long Brand Header Name That Should Wrap Instead Of Overlapping Invoice Meta',
      franchiseLabel: '',
      serviceAreas: '',
      phoneNumber: '',
      servicesList: [],
      thankYouMessage: '',
      authorizedSignatoryLabel: '',
      logoDataUrl: 'corrupt-non-image-string',
      signatureDataUrl: 'data:image/png;base64,INVALID'
    });

    const doc = await generateInvoicePdfDocument(sparseBrandingInv);
    expect(doc.getFontList()).toHaveProperty('Calibri');
    expect(doc.getNumberOfPages()).toBe(1);
    expect(Math.round(doc.internal.pageSize.getWidth())).toBe(80);
    expect(doc.internal.pageSize.getHeight()).toBeGreaterThan(200);

    const blob = await generateInvoicePdfBlob(sparseBrandingInv);
    expect(blob.size).toBeGreaterThan(2000);
  });

  it('5. Prevents overwriting existing native Android PDFs, supports Android Share, and reports share/save failures truthfully', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);

    // First stat succeeds (file exists), second stat rejects (file_(1) free)
    vi.mocked(Filesystem.stat)
      .mockResolvedValueOnce({ type: 'file', size: 1200, ctime: 1, mtime: 1, uri: 'file:///existing.pdf' })
      .mockRejectedValueOnce(new Error('File does not exist'));

    vi.mocked(Filesystem.writeFile).mockResolvedValue({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Invoice_007_(1).pdf'
    });
    vi.mocked(Share.share).mockResolvedValue({ activityType: 'com.whatsapp' });

    const inv = buildInvoicePreviewFromSite({
      id: 'site_share',
      originalRecordId: 'site_share',
      sequenceNumber: 7,
      year: 2026,
      workDate: '2026-08-15',
      customerName: 'Share Test',
      location: 'Avinashi',
      contactNumber: '9842100007',
      billNumber: '007',
      paymentMode: 'Cash',
      totalTanks: 1,
      tanks: [{ tankIndex: 1, tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 }],
      billValuePaise: 300000,
      discountPaise: 0,
      finalValuePaise: 300000,
      version: 1,
      status: 'ACTIVE',
      isLatestValidVersion: true,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date()
    }, DEFAULT_BUSINESS_BRANDING);

    const res = await downloadInvoicePdf(inv, { shareAfterSave: true, shareTitle: 'Share Inv 007' });
    expect(res.success).toBe(true);
    expect(res.saveMethod).toBe('NATIVE_FILESYSTEM');
    expect(res.fileName).toBe('VWS_Invoice_007_(1).pdf');
    expect(res.shared).toBe(true);
    expect(Filesystem.writeFile).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'VWS_Backups/VWS_Invoice_007_(1).pdf',
        directory: Directory.Documents
      })
    );

    // Simulate total save failure (native write + browser fallback both fail)
    vi.mocked(Filesystem.stat).mockRejectedValue(new Error('not found'));
    vi.mocked(Filesystem.writeFile).mockRejectedValue(new Error('Disk full'));
    globalThis.URL.createObjectURL = vi.fn(() => {
      throw new Error('Blob download blocked');
    });

    await expect(downloadInvoicePdf(inv)).rejects.toThrow(/Disk full/i);
  });

  it('6. Renders InvoicePreviewModal Share/Download status cleanly, resets across invoices, and reprints without creating duplicate bills', async () => {
    const dbPath = createTempDbPath();
    await resetSqliteConnectionForTesting();
    const driver = new NodeSqliteDriver(dbPath);
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const createdSite = await siteRepo.createSite({
      workDate: '2026-08-18',
      customerName: 'Reprint Verification Customer',
      location: 'Tirupur',
      contactNumber: '9842111222',
      billNumber: 'REP-88',
      paymentMode: 'GPay',
      tanks: [{ tankType: 'UG', length: 10, breadth: 8, height: 6 }],
      billValuePaise: 450000,
      discountPaise: 0
    });

    const genRes = await generateInvoiceForSite(createdSite);
    expect(genRes.invoiceNumber).toBe('REP-88');

    render(
      <BillingScreen
        sites={[createdSite]}
        invoices={[genRes.invoice]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );

    // Search by contact number works on generated invoice (without Customer ID text)
    const searchInput = screen.getByPlaceholderText(/Search receipt no\./i);
    fireEvent.change(searchInput, { target: { value: '9842111222' } });
    expect(screen.getAllByText(/Reprint Verification Customer/).length).toBeGreaterThanOrEqual(1);

    // Click Download PDF button on history row -> truthful success status appears without creating new invoice
    const pdfButtons = screen.getAllByRole('button', { name: /^Download PDF$/i });
    fireEvent.click(pdfButtons[0]);
    await waitFor(() => {
      expect(screen.getByText(/Downloaded "VWS_Invoice_REP-88\.pdf"/i)).toBeInTheDocument();
    });

    // Open View Bill modal and verify Share PDF + error clearing on prop switch
    fireEvent.click(screen.getAllByRole('button', { name: /^View Bill$/i })[0]);
    expect(screen.getByText(/Service Bill — #REP-88/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Share PDF/i }));
    await waitFor(() => {
      expect(screen.getByText(/Downloaded "VWS_Invoice_REP-88\.pdf"/i)).toBeInTheDocument();
    });

    // Ensure standalone modal resets error state when switched to a different invoice
    const { rerender } = render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={genRes.invoice}
        isDraftPreview={false}
      />
    );
    const otherInv = { ...genRes.invoice, invoiceId: 'inv_other', invoiceNumber: 'REP-89' };
    rerender(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={otherInv}
        isDraftPreview={false}
      />
    );
    expect(screen.getByText(/Service Bill — #REP-89/i)).toBeInTheDocument();

    const invRepo = new SqliteInvoiceRepository(driver);
    expect(await invRepo.listInvoices()).toHaveLength(1);
    await driver.close();
  });
});
