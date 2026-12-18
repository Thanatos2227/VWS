// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { BrandingSettingsScreen } from '../../src/components/billing/BrandingSettingsScreen';
import { InvoicePreviewModal } from '../../src/components/billing/InvoicePreviewModal';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteInvoiceRepository, SqliteSiteRepository } from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { buildInvoicePreviewFromSite, generateInvoiceForSite } from '../../src/services/invoiceService';
import { generateInvoicePdfDocument } from '../../src/services/pdfService';
import { sanitizeVwsInvoiceFooter } from '../../src/utils/thermalPrint';
import type { BusinessBrandingConfig, SiteRecord } from '../../src/types/database';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    isPluginAvailable: vi.fn(() => false),
    getPlatform: vi.fn(() => 'web')
  }
}));

function makeTestSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_phase1_1';
  return {
    id,
    sequenceNumber: 21,
    siteNumber: 21,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000021',
    workDate: '2026-12-09',
    originalServiceDate: '2026-12-09',
    customerName: 'Kovai Agro Mills',
    location: 'Perundurai Industrial Estate',
    contactNumber: '9842100021',
    billNumber: 'SB-201',
    paymentMode: 'GPay',
    totalTanks: 2,
    tanks: [
      {
        tankIndex: 1,
        tankType: 'OHT',
        length: 10,
        breadth: 8,
        height: 5,
        capacityLitres: 11327,
        qty: 2,
        ratePaise: 250000,
        amountPaise: 500000
      }
    ],
    billValuePaise: 500000,
    discountPaise: 0,
    finalValuePaise: 500000,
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

function extractCompactPdfText(doc: { output: (type: 'arraybuffer') => ArrayBuffer }): string {
  return Buffer.from(doc.output('arraybuffer')).toString('latin1').replace(/[\s\u0000]+/g, '');
}

describe('Phase 1 — Service Bill Redesign & Correction', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1-4, 6. Uses Service Bill / Receipt No. / Receipt Date left-aligned, renders Franchisee, keeps Our Service & Signature on same horizontal line, enforces single-line footer without Tank Cost Details line', async () => {
    const brandingWithFranchise: BusinessBrandingConfig = {
      ...DEFAULT_BUSINESS_BRANDING,
      franchiseLabel: 'Perundurai Authorized Franchisee',
      thankYouMessage: 'Thank you for choosing\nVetri Water Solutions!'
    };
    const invoice = {
      ...buildInvoicePreviewFromSite(makeTestSite(), brandingWithFranchise),
      paidPaise: 300000,
      duePaise: 200000 // Internal balance must remain intact while hidden from customer Service Bill
    };

    const { rerender } = render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={invoice}
        branding={brandingWithFranchise}
        isDraftPreview={false}
      />
    );

    const printableThermal = document.getElementById('vws-printable-invoice')!;
    expect(within(printableThermal).getByText('Service Bill')).toBeInTheDocument();
    expect(within(printableThermal).queryByText(/TAX INVOICE/i)).toBeNull();
    expect(within(printableThermal).queryByText(/Invoice No/i)).toBeNull();
    expect(within(printableThermal).queryByText(/Invoice Date/i)).toBeNull();
    expect(within(printableThermal).queryByText(/Tank Cost Details/i)).toBeNull();
    expect(within(printableThermal).queryByText(/Due Amount|Balance Due|Outstanding Amount/i)).toBeNull();

    // Receipt No. and Receipt Date are present and strictly left-aligned (no right-side push)
    const receiptNoEl = within(printableThermal).getByText(/Receipt No\.:\s*/i).parentElement!;
    const receiptDateEl = within(printableThermal).getByText(/Receipt Date:\s*/i).parentElement!;
    expect(receiptNoEl.parentElement).toHaveClass('text-left');
    expect(receiptNoEl).not.toHaveClass('justify-between');
    expect(receiptDateEl).not.toHaveClass('justify-between');

    // Franchisee info rendered cleanly
    expect(screen.getByTestId('invoice-franchisee-info')).toHaveTextContent(
      'Perundurai Authorized Franchisee'
    );

    // Our Service & Signature on the SAME horizontal row
    const serviceSigRow = screen.getByTestId('invoice-service-signature-row');
    expect(serviceSigRow).toHaveClass('flex', 'flex-row', 'items-start', 'justify-between');
    expect(within(serviceSigRow).getByTestId('invoice-our-service')).toHaveTextContent(/Our Service/i);
    expect(within(serviceSigRow).getByTestId('invoice-signature-section')).toHaveTextContent(
      /AUTHORISED SIGNATORY/i
    );

    // Single-line footer strips Enter/newlines cleanly
    const footerEl = screen.getByTestId('invoice-footer-message');
    expect(footerEl).toHaveClass('whitespace-nowrap');
    expect(footerEl.textContent).toBe('Thank you for choosing Vetri Water Solutions!');

    // Paid Amount visible, internal duePaise unchanged
    expect(within(printableThermal).getByText('Paid Amount')).toBeInTheDocument();
    expect(invoice.duePaise).toBe(200000);

    // Switch to Minimal layout and verify left alignment & same layout invariants
    fireEvent.click(screen.getByTestId('invoice-layout-minimal'));
    const printableMinimal = document.getElementById('vws-printable-invoice')!;
    expect(within(printableMinimal).getByText('Service Bill')).toBeInTheDocument();
    expect(within(printableMinimal).queryByText(/TAX INVOICE/i)).toBeNull();
    expect(within(printableMinimal).queryByText(/Invoice No/i)).toBeNull();
    expect(within(printableMinimal).queryByText(/Invoice Date/i)).toBeNull();
    expect(within(printableMinimal).getByTestId('invoice-franchisee-info')).toHaveTextContent(
      'Perundurai Authorized Franchisee'
    );
    expect(
      within(printableMinimal).getByText(/Receipt No\.:/i).closest('div')?.parentElement
    ).toHaveClass('text-left');
    expect(screen.getByTestId('invoice-service-signature-row')).toHaveClass(
      'flex',
      'flex-row',
      'items-start',
      'justify-between'
    );
    expect(screen.getByTestId('invoice-footer-message')).toHaveClass('whitespace-nowrap');

    // Thermal 80mm, Thermal 58mm, and Minimal A4 PDFs include Franchisee, Service Bill terminology, single-line footer, zero Due Amount
    for (const opts of [
      { layout: 'thermal' as const, paperSize: '80mm' as const },
      { layout: 'thermal' as const, paperSize: '58mm' as const },
      { layout: 'minimal' as const }
    ]) {
      const pdfDoc = await generateInvoicePdfDocument(invoice, opts);
      const compact = extractCompactPdfText(pdfDoc);
      expect(compact).toContain('ServiceBill');
      expect(compact).toContain('ReceiptNo.:');
      expect(compact).toContain('SB-201');
      expect(compact).toContain('ReceiptDate:');
      expect(compact).toContain('09/12/2026');
      expect(compact).toContain('PerunduraiAuthorizedFranchisee');
      expect(compact).toMatch(/OurService|OURSERVICE/);
      expect(compact).toContain('AUTHORISEDSIGNATORY');
      expect(compact).toContain('ThankyouforchoosingVetriWaterSolutions!');
      expect(compact).not.toContain('TAXINVOICE');
      expect(compact).not.toContain('InvoiceNo');
      expect(compact).not.toContain('InvoiceDate');
      expect(compact).not.toContain('TankCostDetails');
      expect(compact).not.toContain('BalanceDue');
      expect(compact).not.toContain('DueAmount');
    }

    // BrandingSettingsScreen prevents Enter / multiline breaks in footer input
    rerender(<BrandingSettingsScreen branding={brandingWithFranchise} />);
    const thankYouInput = screen.getByDisplayValue('Thank you for choosing Vetri Water Solutions!');
    fireEvent.change(thankYouInput, { target: { value: 'Line 1\nLine 2' } });
    expect((thankYouInput as HTMLInputElement).value).not.toMatch(/[\r\n]/);
    const enterNotAllowed = fireEvent.keyDown(thankYouInput, { key: 'Enter', code: 'Enter' });
    expect(enterNotAllowed).toBe(false);
    expect(sanitizeVwsInvoiceFooter('Line 1\r\nLine 2')).toBe('Line 1 Line 2');
  });

  it('5, 7, 9. Uses Preview before generation and View Bill after generation across BillingScreen and SiteEntryModal without duplicate receipts', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);

    const billedSite = await siteRepo.createSite({
      workDate: '2026-12-09',
      customerName: 'Generated Site Customer',
      location: 'Erode',
      contactNumber: '9842100099',
      billNumber: 'SB-501',
      paymentMode: 'Cash',
      tanks: [{ tankType: 'UG', length: 10, breadth: 8, height: 6 }],
      billValuePaise: 400000,
      discountPaise: 0
    });
    const unbilledSite = await siteRepo.createSite({
      workDate: '2026-12-09',
      customerName: 'Pending Site Customer',
      location: 'Tiruppur',
      contactNumber: '9842100088',
      billNumber: 'SB-502',
      paymentMode: 'GPay',
      tanks: [{ tankType: 'OHT', length: 8, breadth: 6, height: 5 }],
      billValuePaise: 300000,
      discountPaise: 0
    });

    const genRes = await generateInvoiceForSite(billedSite);

    // BillingScreen: Create from Site removed; Generated Bills tab shows View Bill (NOT Preview)
    const { rerender } = render(
      <BillingScreen
        sites={[billedSite, unbilledSite]}
        invoices={[genRes.invoice]}
        branding={{ ...DEFAULT_BUSINESS_BRANDING, franchiseLabel: 'Erode Franchisee' }}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );

    expect(screen.queryByRole('button', { name: /Create from Site/i })).toBeNull();
    const viewBillBtns = screen.getAllByRole('button', { name: /^View Bill$/i });
    expect(viewBillBtns.length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('button', { name: /^Preview$/i })).toBeNull();

    // Clicking View Bill opens saved bill (with Franchisee fallback) and NEVER creates duplicate receipts
    fireEvent.click(viewBillBtns[0]);
    expect(screen.getByText(/Service Bill — #SB-501/i)).toBeInTheDocument();
    expect(screen.getByTestId('invoice-franchisee-info')).toHaveTextContent('Erode Franchisee');
    expect(await invRepo.listInvoices()).toHaveLength(1);

    // SiteEntryModal on unbilled site shows Site Preview
    fireEvent.click(screen.getByRole('button', { name: /Close invoice preview/i }));
    rerender(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        existingRecord={unbilledSite}
        existingInvoice={null}
        branding={{ ...DEFAULT_BUSINESS_BRANDING, franchiseLabel: 'Erode Franchisee' }}
      />
    );
    expect(screen.getByRole('button', { name: /^Site Preview$/i })).toBeInTheDocument();

    // SiteEntryModal on already-billed site shows View Bill instead of Site Preview and preserves edit/save
    rerender(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        existingRecord={billedSite}
        existingInvoice={genRes.invoice}
        branding={{ ...DEFAULT_BUSINESS_BRANDING, franchiseLabel: 'Erode Franchisee' }}
      />
    );
    expect(screen.getByRole('button', { name: /^View Bill$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Site Preview/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Commit Correction/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^View Bill$/i }));
    expect(screen.getByText(/Service Bill — #SB-501/i)).toBeInTheDocument();
    expect(await invRepo.listInvoices()).toHaveLength(1);
  });
});
