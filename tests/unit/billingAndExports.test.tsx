import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import {
  buildInvoicePreviewFromSite,
  buildInvoiceLineItems,
  buildStableInvoiceId
} from '../../src/services/invoiceService';
import {
  DEFAULT_BUSINESS_BRANDING,
  normalizeBusinessBranding
} from '../../src/services/brandingService';
import {
  buildCustomerDetailsRangeWorkbook,
  buildOfficialExpensesRangeWorkbook,
  filterActiveSitesByDateRange,
  filterOfficialAccountsByDateRange,
  validateDateRange
} from '../../src/services/excelService';
import {
  generateInvoicePdfDocument,
  generateCustomerDetailsPdfDocument,
  generateOfficialExpensesPdfDocument
} from '../../src/services/pdfService';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { AppLayout } from '../../src/components/layout/AppLayout';
import {
  BusinessBrandingConfig,
  DailyAccountsRecord,
  SiteRecord
} from '../../src/types/database';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_bill_1';
  return {
    id,
    sequenceNumber: 1,
    year: 2026,
    calendarYear: 2026,
    workDate: '2026-06-15',
    originalServiceDate: '2026-06-15',
    customerName: 'T. Seeni Sulip',
    location: 'Perundurai, Erode',
    contactNumber: '9842101234',
    billNumber: '002',
    paymentMode: 'Online',
    totalTanks: 2,
    tanks: [
      { tankIndex: 1, tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 },
      { tankIndex: 2, tankType: 'UG', length: 12, breadth: 8, height: 6, capacityLitres: 16310 }
    ],
    billValuePaise: 500000,
    discountPaise: 50000,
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
      refreshmentPaise: 15000,
      transportPaise: 45000,
      sparesHOPaise: 30000,
      staffAttendanceCount: 4,
      staffAttendanceExpensePaise: 240000,
      staffSalaryPaise: 1200000,
      notes: 'Pump service & fuel',
      totalOfficialPaise: 1530000
    },
    personal: {
      transportPaise: 20000,
      refreshmentPaise: 5000,
      groceriesVegMilkPaise: 50000,
      lunchDinnerPaise: 30000,
      otherPaise: 10000,
      totalPersonalPaise: 115000
    },
    dailyGrandTotalPaise: 1645000,
    revisionsCount: 0,
    isDeleted: false,
    ...overrides
  };
}

describe('Billing Session, Invoice & Branding Snapshot Logic', () => {
  it('1, 2, 3, 4. Generates multi-tank invoice from existing site with manual billNumber and immediate-payment totals', () => {
    const site = makeSite();
    const items = buildInvoiceLineItems(site);
    expect(items).toHaveLength(2);
    expect(items[0].description).toContain('Overhead Tank (OHT)');
    expect(items[1].description).toContain('Underground Sump (UG)');
    expect(items[0].amountPaise + items[1].amountPaise).toBe(500000);

    const invoice = buildInvoicePreviewFromSite(site, DEFAULT_BUSINESS_BRANDING, new Date('2026-06-15T11:30:00Z'));
    expect(invoice.invoiceId).toBe(buildStableInvoiceId(site));
    expect(invoice.invoiceNumber).toBe('002');
    expect(invoice.subtotalPaise).toBe(500000);
    expect(invoice.discountPaise).toBe(50000);
    expect(invoice.totalPaise).toBe(450000);
    expect(invoice.paidPaise).toBe(450000);
    expect(invoice.duePaise).toBe(0);
    expect(invoice.brandingSnapshot.phoneNumber).toBe('9994233342');
    expect(invoice.brandingSnapshot.serviceAreas).toBe('Perundurai, Avinashi & Tirupur');
  });

  it('5, 6, 7. Changing logo and signature updates new invoices while historical invoices keep original snapshot', () => {
    const brandingV1: BusinessBrandingConfig = normalizeBusinessBranding({
      ...DEFAULT_BUSINESS_BRANDING,
      logoDataUrl: TINY_PNG_DATA_URL,
      signatureDataUrl: TINY_PNG_DATA_URL
    });
    const inv1 = buildInvoicePreviewFromSite(makeSite({ id: 'site_old', billNumber: '101' }), brandingV1);

    const brandingV2: BusinessBrandingConfig = normalizeBusinessBranding({
      ...DEFAULT_BUSINESS_BRANDING,
      businessName: 'Vetri Water Solutions Updated',
      logoDataUrl: null,
      signatureDataUrl: null
    });
    const inv2 = buildInvoicePreviewFromSite(makeSite({ id: 'site_new', billNumber: '102' }), brandingV2);

    expect(inv1.brandingSnapshot.logoDataUrl).toBe(TINY_PNG_DATA_URL);
    expect(inv1.brandingSnapshot.signatureDataUrl).toBe(TINY_PNG_DATA_URL);
    expect(inv2.brandingSnapshot.businessName).toBe('Vetri Water Solutions Updated');
    expect(inv2.brandingSnapshot.logoDataUrl).toBeNull();
    expect(inv2.brandingSnapshot.signatureDataUrl).toBeNull();
    // inv1 snapshot remained untouched
    expect(inv1.brandingSnapshot.businessName).toBe('Vetri Water Solutions');
  });
});

describe('Date-Range Excel & Landscape A4 PDF Exports with Calibri', () => {
  it('8, 12, 14. Filters Customer Details by inclusive date range excluding superseded/deleted and builds Calibri Landscape Excel', async () => {
    expect(() => validateDateRange('2026-07-01', '2026-06-01')).toThrow(/Start Date cannot be later/i);

    const inRangeSite = makeSite({ id: 's_in', workDate: '2026-06-15', billNumber: '201' });
    const startBoundarySite = makeSite({ id: 's_start', workDate: '2026-06-01', billNumber: '200' });
    const endBoundarySite = makeSite({ id: 's_end', workDate: '2026-06-30', billNumber: '202' });
    const outOfRangeSite = makeSite({ id: 's_out', workDate: '2026-07-01', billNumber: '203' });
    const supersededSite = makeSite({
      id: 's_sup',
      workDate: '2026-06-15',
      isLatestValidVersion: false,
      status: 'SUPERSEDED',
      billNumber: '204'
    });
    const deletedSite = makeSite({
      id: 's_del',
      workDate: '2026-06-16',
      isDeleted: true,
      billNumber: '205'
    });

    const filtered = filterActiveSitesByDateRange(
      [inRangeSite, startBoundarySite, endBoundarySite, outOfRangeSite, supersededSite, deletedSite],
      '2026-06-01',
      '2026-06-30'
    );
    expect(filtered.map((s) => s.id)).toEqual(['s_start', 's_in', 's_end']);

    const wb = await buildCustomerDetailsRangeWorkbook(
      [inRangeSite, startBoundarySite, endBoundarySite, outOfRangeSite, supersededSite, deletedSite],
      '2026-06-01',
      '2026-06-30',
      DEFAULT_BUSINESS_BRANDING
    );
    const sheet = wb.getWorksheet('Customer Details Export')!;
    expect(sheet.pageSetup.orientation).toBe('landscape');
    expect(sheet.getCell('A1').font?.name).toBe('Calibri');
    expect(sheet.getRow(4).font?.name).toBe('Calibri');
    expect(sheet.getRow(3).getCell(2).value).toBe('Customer ID');
    expect(sheet.getRow(4).getCell(9).value).toBe('10x8x6 ft\n12x8x6 ft');
    const totalCell = sheet.getRow(7).getCell(13).value as { formula: string; result: number };
    expect(totalCell.formula).toBe('SUM(M4:M6)');
    expect(totalCell.result).toBe(13500); // 3 * ₹4,500
  });

  it('10, 12, 14. Exports BOTH Official Expenses and Personal Expenses with subtotals & combined total in Calibri Landscape Excel', async () => {
    const accIn = makeAccount({ entryDate: '2026-06-15' });
    const accOut = makeAccount({ entryDate: '2026-07-05' });
    const accDel = makeAccount({ entryDate: '2026-06-18', isDeleted: true });

    const filtered = filterOfficialAccountsByDateRange([accIn, accOut, accDel], '2026-06-01', '2026-06-30');
    expect(filtered).toHaveLength(1);

    const wb = await buildOfficialExpensesRangeWorkbook(
      [accIn, accOut, accDel],
      '2026-06-01',
      '2026-06-30',
      DEFAULT_BUSINESS_BRANDING
    );
    const sheet = wb.getWorksheet('Daily Accounts Ledger')!;
    expect(sheet.pageSetup.orientation).toBe('landscape');
    expect(sheet.getCell('A1').font?.name).toBe('Calibri');

    // 5 official (rows 4..8) + 5 personal (rows 9..13) on 2026-06-15
    const officialCats: string[] = [];
    for (let r = 4; r <= 8; r++) {
      expect(sheet.getRow(r).getCell(2).value).toBe('Official');
      officialCats.push(String(sheet.getRow(r).getCell(3).value));
      expect(sheet.getRow(r).font?.name).toBe('Calibri');
    }
    expect(officialCats).toEqual([
      'Refreshment',
      'Transport',
      'Spares / HO',
      'Staff Attendance',
      'Staff Salary'
    ]);

    const personalCats: string[] = [];
    for (let r = 9; r <= 13; r++) {
      expect(sheet.getRow(r).getCell(2).value).toBe('Personal');
      personalCats.push(String(sheet.getRow(r).getCell(3).value));
      expect(sheet.getRow(r).font?.name).toBe('Calibri');
    }
    expect(personalCats).toEqual([
      'Transport',
      'Refreshment',
      'Groceries / Vegetables / Milk',
      'Lunch / Dinner',
      'Other Personal'
    ]);

    const offSubtotalCell = sheet.getRow(14).getCell(7).value as { formula: string; result: number };
    expect(offSubtotalCell.formula).toBe('SUMIF(B4:B13, "Official", G4:G13)');
    expect(offSubtotalCell.result).toBe(15300);

    const persSubtotalCell = sheet.getRow(15).getCell(7).value as { formula: string; result: number };
    expect(persSubtotalCell.formula).toBe('SUMIF(B4:B13, "Personal", G4:G13)');
    expect(persSubtotalCell.result).toBe(1150);

    const combinedCell = sheet.getRow(16).getCell(7).value as { formula: string; result: number };
    expect(combinedCell.formula).toBe('G14 + G15');
    expect(combinedCell.result).toBe(16450);
  });

  it('9, 11, 12, 13. Generates Invoice PDF and multi-page Landscape A4 PDFs with embedded Calibri font', async () => {
    const brandingWithAssets: BusinessBrandingConfig = normalizeBusinessBranding({
      ...DEFAULT_BUSINESS_BRANDING,
      logoDataUrl: TINY_PNG_DATA_URL,
      signatureDataUrl: TINY_PNG_DATA_URL
    });
    const invoice = buildInvoicePreviewFromSite(makeSite(), brandingWithAssets);
    const invDoc = await generateInvoicePdfDocument(invoice);
    expect(invDoc.getFontList()).toHaveProperty('Calibri');
    expect(invDoc.getNumberOfPages()).toBe(1);

    // 35 sites to trigger multi-page Landscape A4 PDF with repeated table headers & page numbering
    const manySites = Array.from({ length: 35 }, (_, idx) =>
      makeSite({
        id: `site_pdf_${idx + 1}`,
        workDate: `2026-06-${String((idx % 28) + 1).padStart(2, '0')}`,
        billNumber: `B-${100 + idx}`,
        customerName: `Customer Site ${idx + 1}`
      })
    );
    const custPdf = await generateCustomerDetailsPdfDocument(
      manySites,
      '2026-06-01',
      '2026-06-30',
      brandingWithAssets
    );
    expect(custPdf.getFontList()).toHaveProperty('Calibri');
    expect(custPdf.internal.pageSize.getWidth()).toBeGreaterThan(custPdf.internal.pageSize.getHeight());
    expect(custPdf.getNumberOfPages()).toBeGreaterThanOrEqual(2);

    const manyAccounts = Array.from({ length: 12 }, (_, idx) =>
      makeAccount({ entryDate: `2026-06-${String(idx + 1).padStart(2, '0')}` })
    );
    const expPdf = await generateOfficialExpensesPdfDocument(
      manyAccounts,
      '2026-06-01',
      '2026-06-30',
      brandingWithAssets
    );
    expect(expPdf.getFontList()).toHaveProperty('Calibri');
    expect(expPdf.internal.pageSize.getWidth()).toBeGreaterThan(expPdf.internal.pageSize.getHeight());
    expect(expPdf.getNumberOfPages()).toBeGreaterThanOrEqual(2);
  });
});

describe('Billing UI & Hamburger Navigation Integration', () => {
  it('exposes Billing and Logo & Signature Settings inside Hamburger menu and renders Invoice Preview', () => {
    const onTabChange = vi.fn();
    render(
      <AppLayout
        activeTab="dashboard"
        onTabChange={onTabChange}
        selectedYear={2026}
        onYearChange={vi.fn()}
      >
        <div>App</div>
      </AppLayout>
    );

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const drawer = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    fireEvent.click(within(drawer).getByRole('button', { name: 'Billing' }));
    expect(onTabChange).toHaveBeenCalledWith('billing');

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    const drawer2 = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    fireEvent.click(within(drawer2).getByRole('button', { name: /Logo & Signature Settings/i }));
    expect(onTabChange).toHaveBeenCalledWith('branding-settings');
  });

  it('renders BillingScreen search, generated bills, unbilled site creation, and InvoicePreviewModal', () => {
    const site = makeSite({ id: 'site_unbilled', billNumber: '777', customerName: 'Meenakshi Towers' });
    const billedSite = makeSite({ id: 'site_billed', billNumber: '002', customerName: 'T. Seeni Sulip' });
    const generatedInv = buildInvoicePreviewFromSite(billedSite, DEFAULT_BUSINESS_BRANDING);

    render(
      <BillingScreen
        sites={[site, billedSite]}
        invoices={[generatedInv]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );

    expect(screen.getAllByText(/T\. Seeni Sulip/).length).toBeGreaterThanOrEqual(1);
    fireEvent.click(screen.getByRole('button', { name: /Create from Site/i }));
    expect(screen.getByText('Meenakshi Towers')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Preview & Create Bill/i }));
    expect(screen.getByText(/Invoice Preview — Bill #777/i)).toBeInTheDocument();
    expect(screen.getByText(/Franchise - Vetri Water Solutions/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Perundurai, Avinashi & Tirupur/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/9994233342/).length).toBeGreaterThanOrEqual(1);
  });
});
