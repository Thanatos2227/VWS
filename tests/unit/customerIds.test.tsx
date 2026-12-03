// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { SiteRecord, InvoiceRecord, CustomerRecord } from '../../src/types/database';
import {
  formatCustomerId,
  isValidCustomerId,
  buildCustomerDirectory,
  findPotentialCustomerMatches
} from '../../src/services/customerService';
import { adaptSiteFormToJobPayload } from '../../src/services/adapters/financialAdapter';
import { buildInvoicePreviewFromSite } from '../../src/services/invoiceService';
import { buildCustomerDetailsRangeWorkbook } from '../../src/services/excelService';
import {
  generateInvoicePdfDocument,
  generateCustomerDetailsPdfDocument
} from '../../src/services/pdfService';
import { SiteListScreen } from '../../src/components/sites/SiteListScreen';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { InvoicePreviewModal } from '../../src/components/billing/InvoicePreviewModal';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('helvetica')
}));

afterEach(() => {
  cleanup();
});

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  return {
    id: 'site_1',
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000001',
    workDate: '2026-06-15',
    originalServiceDate: '2026-06-15',
    customerName: 'T. Seeni Sulip',
    location: 'Perundurai Main Road',
    contactNumber: '9994233342',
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
    originalRecordId: 'site_1',
    previousRecordId: null,
    isLatestValidVersion: true,
    status: 'ACTIVE',
    isDeleted: false,
    createdAt: new Date('2026-06-15T10:00:00Z'),
    updatedAt: new Date('2026-06-15T10:00:00Z'),
    ...overrides
  };
}

describe('VWS Automatic Unique Customer ID System', () => {
  it('formats sequential IDs strictly as VWS-CUS-000001 and validates format', () => {
    expect(formatCustomerId(1)).toBe('VWS-CUS-000001');
    expect(formatCustomerId(42)).toBe('VWS-CUS-000042');
    expect(formatCustomerId(1000000)).toBe('VWS-CUS-1000000');

    expect(isValidCustomerId('VWS-CUS-000001')).toBe(true);
    expect(isValidCustomerId('VWS-CUS-999999')).toBe(true);
    expect(isValidCustomerId('9994233342')).toBe(false);
    expect(isValidCustomerId('CUS-001')).toBe(false);
  });

  it('builds unified customer directory supporting multiple sites under one Customer ID and detects duplicates', () => {
    const cust1: CustomerRecord = {
      customerId: 'VWS-CUS-000001',
      sequenceNumber: 1,
      customerName: 'T. Seeni Sulip',
      primaryLocation: 'Perundurai',
      contactNumber: '9994233342',
      normalizedPhone: '9994233342',
      normalizedName: 't. seeni sulip',
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    const siteA = makeSite({ id: 'site_a', originalRecordId: 'site_a', location: 'Perundurai Branch' });
    const siteB = makeSite({ id: 'site_b', originalRecordId: 'site_b', location: 'Tirupur Godown', billNumber: '009' });

    const dir = buildCustomerDirectory([cust1], [siteA, siteB]);
    expect(dir).toHaveLength(1);
    expect(dir[0].customerId).toBe('VWS-CUS-000001');
    expect(dir[0].siteCount).toBe(2);

    const dupMatches = findPotentialCustomerMatches(dir, 'Different Spelling', '+91 9994233342');
    expect(dupMatches).toHaveLength(1);
    expect(dupMatches[0].customerId).toBe('VWS-CUS-000001');
  });

  it('includes optional customerId in job payload when linking an existing customer', () => {
    const payload = adaptSiteFormToJobPayload(
      {
        workDate: '2026-07-01',
        customerId: 'VWS-CUS-000001',
        customerName: 'T. Seeni Sulip',
        location: 'Avinashi Plant',
        contactNumber: '9994233342',
        billNumber: '115',
        paymentMode: 'Cash',
        billValue: 2500,
        discount: 0,
        tanks: [{ tankType: 'OHT', length: 8, breadth: 6, height: 5 }]
      },
      'OP_IDEMP_TEST_1',
      'dev_1'
    );
    expect(payload.customerId).toBe('VWS-CUS-000001');
  });

  it('displays Customer ID with Copy button and supports Customer ID search in SiteListScreen', () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true
    });

    const site1 = makeSite({ id: 's1', customerId: 'VWS-CUS-000001', customerName: 'Alpha Textiles', billNumber: '101' });
    const site2 = makeSite({ id: 's2', customerId: 'VWS-CUS-000002', customerName: 'Beta Spinning', billNumber: '102' });

    render(
      <SiteListScreen
        selectedYear={2026}
        sites={[site1, site2]}
        onOpenNewSiteModal={vi.fn()}
        onEditSite={vi.fn()}
        onViewHistory={vi.fn()}
        onDeleteSite={vi.fn()}
      />
    );

    const searchInput = screen.getByPlaceholderText(/Search Customer ID/i);
    fireEvent.change(searchInput, { target: { value: 'VWS-CUS-000002' } });

    expect(screen.queryByText('Alpha Textiles')).toBeNull();
    expect(screen.getAllByText('Beta Spinning').length).toBeGreaterThan(0);

    const copyBtn = screen.getAllByRole('button', { name: /Copy Customer ID VWS-CUS-000002/i })[0];
    fireEvent.click(copyBtn);
    expect(writeText).toHaveBeenCalledWith('VWS-CUS-000002');
  });

  it('shows immutable Customer ID badge on SiteEntryModal correction mode', () => {
    const site = makeSite({ customerId: 'VWS-CUS-000007', version: 1 });
    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        existingRecord={site}
      />
    );
    expect(screen.getByText('VWS-CUS-000007')).toBeInTheDocument();
    expect(screen.getByText(/Permanent Customer ID \(Immutable\)/i)).toBeInTheDocument();
  });

  it('retrieves customer by Customer ID in BillingScreen, displays linked sites & billing history, and shows Customer ID in InvoicePreviewModal', () => {
    const site1 = makeSite({ id: 's1', originalRecordId: 's1', customerId: 'VWS-CUS-000005', billNumber: '051', location: 'Unit 1' });
    const site2 = makeSite({ id: 's2', originalRecordId: 's2', customerId: 'VWS-CUS-000005', billNumber: '052', location: 'Unit 2' });
    const inv1: InvoiceRecord = buildInvoicePreviewFromSite(site1, DEFAULT_BUSINESS_BRANDING);
    const directory = buildCustomerDirectory([], [site1, site2]);

    render(
      <BillingScreen
        sites={[site1, site2]}
        invoices={[inv1]}
        customerDirectory={directory}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );

    const searchInput = screen.getByPlaceholderText(/Search by Customer ID/i);
    fireEvent.change(searchInput, { target: { value: 'VWS-CUS-000005' } });

    const customerPill = screen.getAllByRole('button', { name: /VWS-CUS-000005/i })[0];
    fireEvent.click(customerPill);

    expect(screen.getByText(/Linked Sites \(2\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Previous Billing History \(1\)/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /View Bill #051/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Create Bill/i })).toBeInTheDocument();

    render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={inv1}
        isDraftPreview={false}
      />
    );
    expect(screen.getByText(/Customer ID: VWS-CUS-000005/i)).toBeInTheDocument();
  });

  it('includes Customer ID in Excel Customer Details export and generates Invoice + Customer Details PDFs with Customer ID', async () => {
    const site = makeSite({ customerId: 'VWS-CUS-000012' });
    const wb = await buildCustomerDetailsRangeWorkbook([site], '2026-01-01', '2026-12-31', DEFAULT_BUSINESS_BRANDING);
    const sheet = wb.getWorksheet('Customer Details Export')!;
    expect(sheet.getRow(3).getCell(2).value).toBe('Customer ID');
    expect(sheet.getRow(4).getCell(2).value).toBe('VWS-CUS-000012');

    const invoice = buildInvoicePreviewFromSite(site, DEFAULT_BUSINESS_BRANDING);
    const invPdf = await generateInvoicePdfDocument(invoice);
    expect(invPdf.getNumberOfPages()).toBe(1);

    const custPdf = await generateCustomerDetailsPdfDocument([site], '2026-01-01', '2026-12-31', DEFAULT_BUSINESS_BRANDING);
    expect(custPdf.getNumberOfPages()).toBe(1);
  });
});
