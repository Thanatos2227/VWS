// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import {
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import {
  applyCustomerMasterToInvoice,
  applyCustomerMasterToSite,
  buildCustomerMasterMap
} from '../../src/services/customerService';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { buildInvoicePreviewFromSite, generateInvoiceForSite } from '../../src/services/invoiceService';
import { generateInvoicePdfDocument } from '../../src/services/pdfService';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { InvoicePreviewModal } from '../../src/components/billing/InvoicePreviewModal';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { buildInvoiceWhatsAppMessage } from '../../src/utils/whatsappBillShare';
import { formatCustomerDisplayName } from '../../src/utils/customerPrefix';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

function extractPdfText(doc: { internal: { pages: Record<number, string[]> } }): string {
  return Object.values(doc.internal.pages)
    .flat()
    .filter((x): x is string => typeof x === 'string')
    .join('\n');
}

describe('VWS — Display Existing Customer Prefix in Bill Section, Previews, Generated Bills & Recent Site Visits', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    await resetSqliteConnectionForTesting();
  });

  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
  });

  it('1-6: Preserves existing prefix when linking unprefixed customer, displays prefix (without duplication) across Recent Site Visits, Bill Section, Previews, Generated Bills, PDFs & WhatsApp, and handles empty prefixes cleanly', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const custRepo = new SqliteCustomerRepository(driver);
    const siteRepo = new SqliteSiteRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);

    // 1. Existing unprefixed customer record + Site created WITH explicit prefix 'Mr.'
    const unprefixedMaster = await custRepo.createCustomer({
      customerPrefix: '',
      customerName: 'Kumar',
      primaryLocation: 'RS Puram, Coimbatore',
      contactNumber: '9842100701'
    });
    const prefixedSite = await siteRepo.createSite({
      workDate: '2026-12-10',
      customerId: unprefixedMaster.customerId,
      customerPrefix: 'Mr.',
      customerName: 'Kumar',
      location: 'RS Puram, Coimbatore',
      contactNumber: '9842100701',
      billNumber: 'PFX-101',
      paymentMode: 'GPay',
      billValuePaise: 300000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', qty: 1, ratePaise: 300000, length: 10, breadth: 8, height: 6 }]
    });
    const prefixedBill = (await generateInvoiceForSite(prefixedSite)).invoice;

    // 5. Site & customer WITHOUT a prefix (must render only customer name cleanly)
    const noPrefixSite = await siteRepo.createSite({
      workDate: '2026-12-11',
      customerPrefix: '',
      customerName: 'Suresh',
      location: 'Peelamedu, Coimbatore',
      contactNumber: '9842100702',
      billNumber: 'PFX-102',
      paymentMode: 'Cash',
      billValuePaise: 200000,
      discountPaise: 0,
      tanks: [{ tankType: 'UG', qty: 1, ratePaise: 200000, length: 8, breadth: 6, height: 5 }]
    });
    const noPrefixBill = (await generateInvoiceForSite(noPrefixSite)).invoice;

    const allCustomers = await custRepo.listCustomers();
    const allSites = await siteRepo.listAllActiveSites();
    const allInvoices = await invRepo.listInvoices();

    // Master sync must NOT wipe saved prefix on site or invoice, and customer master is backfilled
    const masterMap = buildCustomerMasterMap(allCustomers);
    const resolvedSites = allSites.map((s) => applyCustomerMasterToSite(s, masterMap));
    const resolvedInvoices = allInvoices.map((inv) => applyCustomerMasterToInvoice(inv, masterMap));

    const resolvedPrefixedSite = resolvedSites.find((s) => s.id === prefixedSite.id)!;
    const resolvedPrefixedBill = resolvedInvoices.find((i) => i.invoiceId === prefixedBill.invoiceId)!;
    expect(resolvedPrefixedSite.customerPrefix).toBe('Mr.');
    expect(resolvedPrefixedBill.customerPrefix).toBe('Mr.');
    expect(resolvedPrefixedSite.finalValuePaise).toBe(300000);
    expect(resolvedPrefixedBill.totalPaise).toBe(300000);

    // No duplicate prefix even if name already contains prefix
    expect(formatCustomerDisplayName('Mr. Kumar', 'Mr.')).toBe('Mr. Kumar');
    expect(formatCustomerDisplayName('Suresh', '')).toBe('Suresh');

    // Simulate legacy/missing invoice.customerPrefix while site/customer has prefix -> BillingScreen still resolves prefix
    const invoiceMissingOwnPrefix = { ...resolvedPrefixedBill, customerPrefix: '' as const };

    // 2 & 3. Bill Section (cards, desktop rows, and View Bill modal) + fallback resolution
    render(
      <BillingScreen
        sites={resolvedSites}
        invoices={[invoiceMissingOwnPrefix, noPrefixBill]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );

    const prefixedBillingRow = screen.getByTestId(`billing-invoice-row-${prefixedBill.invoiceId}`);
    expect(within(prefixedBillingRow).getByText('Mr. Kumar')).toBeInTheDocument();
    expect(prefixedBillingRow).not.toHaveTextContent(/Mr\.\s+Mr\./);

    const noPrefixBillingRow = screen.getByTestId(`billing-invoice-row-${noPrefixBill.invoiceId}`);
    expect(within(noPrefixBillingRow).getByText('Suresh')).toBeInTheDocument();

    // Generated Bill modal via View Bill displays "Mr. Kumar"
    fireEvent.click(within(prefixedBillingRow).getByRole('button', { name: /^View Bill$/i }));
    await screen.findByRole('button', { name: /Close invoice preview/i });
    expect(screen.getAllByText('Mr. Kumar').length).toBeGreaterThanOrEqual(2);
    expect(document.body.textContent || '').not.toMatch(/Mr\.\s+Mr\./);

    cleanup();

    // 3b. Draft Bill Preview (`buildInvoicePreviewFromSite` -> `InvoicePreviewModal` site-entry-preview)
    const draftPreview = buildInvoicePreviewFromSite(resolvedPrefixedSite, DEFAULT_BUSINESS_BRANDING);
    render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={draftPreview}
        branding={DEFAULT_BUSINESS_BRANDING}
        isDraftPreview={true}
        mode="site-entry-preview"
      />
    );
    expect(screen.getByText('Mr. Kumar')).toBeInTheDocument();
    cleanup();

    // 3c. Generated PDF & WhatsApp Bill Share message include "Mr. Kumar" (never duplicated)
    const pdfText = extractPdfText(
      (await generateInvoicePdfDocument(resolvedPrefixedBill)) as unknown as {
        internal: { pages: Record<number, string[]> };
      }
    );
    expect(pdfText).toContain('Mr. Kumar');
    expect(pdfText).not.toContain('Mr. Mr. Kumar');

    const waMsg = buildInvoiceWhatsAppMessage(resolvedPrefixedBill, DEFAULT_BUSINESS_BRANDING);
    expect(waMsg).toContain('Customer: Mr. Kumar');
    expect(waMsg).not.toContain('Mr. Mr. Kumar');

    // 4 & 5. Dashboard Recent Site Visits (both mobile cards & desktop table) + unprefixed site
    const siteWithMissingOwnPrefix = { ...resolvedPrefixedSite, customerPrefix: '' as const };
    render(
      <DashboardScreen
        selectedYear={2026}
        sites={[siteWithMissingOwnPrefix, noPrefixSite]}
        allSites={[siteWithMissingOwnPrefix, noPrefixSite]}
        accounts={[]}
        invoices={resolvedInvoices}
        customers={allCustomers}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    const mrKumarMatches = screen.getAllByText('Mr. Kumar');
    expect(mrKumarMatches.length).toBeGreaterThanOrEqual(2); // Mobile card + Desktop row in Recent Site Visits
    expect(screen.getAllByText('Suresh').length).toBeGreaterThanOrEqual(2);
    expect(document.body.textContent || '').not.toMatch(/Mr\.\s+Mr\./);
  });
});
