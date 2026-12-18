// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { SiteListScreen } from '../../src/components/sites/SiteListScreen';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { buildInvoicePreviewFromSite } from '../../src/services/invoiceService';
import { buildDownloadCenterSiteExportData } from '../../src/services/downloadCenterService';
import { generateInvoicePdfDocument } from '../../src/services/pdfService';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteSiteRepository } from '../../src/repositories';
import { calculateTankCapacityLitres } from '../../src/utils/tank';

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

describe('Task 34 — Site Entry Individual Tank Measurement Rows', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1-3. Supports 1 tank, 3 mixed OHT/UG tanks in separate rows, editing & removing individual rows, preview, SQLite save/reopen, SiteListScreen, and PDF export', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });
    const siteRepo = new SqliteSiteRepository(driver);

    const submittedPayloads: Array<Parameters<React.ComponentProps<typeof SiteEntryModal>['onSubmit']>[0]> = [];
    const onSubmit = vi.fn(async (formData) => {
      submittedPayloads.push(formData);
      await siteRepo.createSite({
        workDate: formData.workDate,
        customerName: formData.customerName,
        location: formData.location,
        contactNumber: formData.contactNumber,
        billNumber: formData.billNumber,
        paymentMode: formData.paymentMode,
        billValuePaise: Math.round(formData.billValue * 100),
        discountPaise: Math.round(formData.discount * 100),
        tanks: formData.tanks,
        nextDueCycle: formData.nextDueCycle ?? null
      });
    });

    const { rerender } = render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );

    // Table headers present in Tank Measurements
    const headerBar = screen.getByTestId('tank-measurements-header');
    expect(within(headerBar).getByText('Tank')).toBeInTheDocument();
    expect(within(headerBar).getByText('Type')).toBeInTheDocument();
    expect(within(headerBar).getByText('Length')).toBeInTheDocument();
    expect(within(headerBar).getByText('Width')).toBeInTheDocument();
    expect(within(headerBar).getByText('Height')).toBeInTheDocument();
    expect(within(headerBar).getByText('Capacity')).toBeInTheDocument();

    // Fill customer details
    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), { target: { value: 'Velan Spinning Mills' } });
    fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), { target: { value: 'Avinashi' } });
    fireEvent.change(screen.getByPlaceholderText(/9842100000/i), { target: { value: '9842188888' } });
    fireEvent.change(screen.getByPlaceholderText(/Optional \(e\.g\. 1042/i), { target: { value: 'T34-01' } });

    // Start with 1 tank row (OHT 10 x 8 x 5 ft)
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('1 Tank');
    expect(screen.getAllByTestId('tank-measurement-row')).toHaveLength(1);
    fireEvent.change(screen.getByLabelText('Tank 1 Length (ft)'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Tank 1 Width (ft)'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Tank 1 Height (ft)'), { target: { value: '5' } });
    expect(screen.getByTestId('tank-row-capacity-0')).toHaveTextContent(
      `${calculateTankCapacityLitres({ length: 10, breadth: 8, height: 5 }).toLocaleString('en-IN')} L`
    );

    // Add Tank 2 (UG 12 x 10 x 6 ft) and Tank 3 (OHT 8 x 6 x 4 ft) -> 3 separate rows
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Another Tank/i }));
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Another Tank/i }));
    expect(screen.getAllByTestId('tank-measurement-row')).toHaveLength(3);

    fireEvent.click(screen.getByRole('button', { name: 'Tank 2 Type UG (Underground)' }));
    fireEvent.change(screen.getByLabelText('Tank 2 Length (ft)'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Tank 2 Width (ft)'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Tank 2 Height (ft)'), { target: { value: '6' } });

    fireEvent.change(screen.getByLabelText('Tank 3 Length (ft)'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Tank 3 Width (ft)'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Tank 3 Height (ft)'), { target: { value: '4' } });

    // Add a temporary Tank 4, edit it, then remove Tank 4 before saving
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Another Tank/i }));
    expect(screen.getAllByTestId('tank-measurement-row')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tank 4' }));
    expect(screen.getAllByTestId('tank-measurement-row')).toHaveLength(3);

    // Verify independent capacities across rows
    expect(screen.getByTestId('tank-row-capacity-0')).toHaveTextContent('11,327 L');
    expect(screen.getByTestId('tank-row-capacity-1')).toHaveTextContent('20,388 L');
    expect(screen.getByTestId('tank-row-capacity-2')).toHaveTextContent('5,437 L');

    // Verify top "+ Add Another Tank" button & automatic tank count badge
    expect(screen.getByTestId('site-entry-add-tank-top-btn')).toBeInTheDocument();
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('3 Tanks');

    // Fill billing & payment mode
    const spins = screen.getAllByRole('spinbutton');
    fireEvent.change(spins[9], { target: { value: '9000' } });
    fireEvent.change(spins[10], { target: { value: '500' } });
    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));
    fireEvent.click(screen.getByRole('button', { name: /^GPay$/i }));

    // Site Preview shows all 3 distinct tank rows in mandatory 6-column table
    fireEvent.click(screen.getByRole('button', { name: /Site Preview/i }));
    const previewArticle = screen.getByRole('article');
    const previewTable = within(previewArticle).getByRole('table');
    const bodyRows = within(previewTable).getAllByRole('row').slice(1);
    expect(bodyRows).toHaveLength(3);
    expect(within(bodyRows[0]).getByText('OHT')).toBeInTheDocument();
    expect(within(bodyRows[0]).getByText('10 × 8 × 5 ft')).toBeInTheDocument();
    expect(within(bodyRows[1]).getByText('UG')).toBeInTheDocument();
    expect(within(bodyRows[1]).getByText('12 × 10 × 6 ft')).toBeInTheDocument();
    expect(within(bodyRows[2]).getByText('8 × 6 × 4 ft')).toBeInTheDocument();

    // Generate Service Bill saves to SQLite
    fireEvent.click(screen.getByRole('button', { name: /Generate Service Bill/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

    expect(submittedPayloads[0].tanks).toEqual([
      { tankType: 'OHT', length: 10, breadth: 8, height: 5 },
      { tankType: 'UG', length: 12, breadth: 10, height: 6 },
      { tankType: 'OHT', length: 8, breadth: 6, height: 4 }
    ]);

    // Reload saved site from SQLite
    const savedSites = await siteRepo.listActiveSitesByYear(2026);
    expect(savedSites).toHaveLength(1);
    const savedSite = savedSites[0];
    expect(savedSite.tanks).toHaveLength(3);
    expect(savedSite.tanks.map((t) => t.capacityLitres)).toEqual([11327, 20388, 5437]);

    // Reopen saved site in SiteEntryModal (correction mode) -> restores all 3 rows individually
    rerender(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        existingRecord={savedSite}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );
    expect(screen.getAllByTestId('tank-measurement-row')).toHaveLength(3);
    expect((screen.getByLabelText('Tank 1 Length (ft)') as HTMLInputElement).value).toBe('10');
    expect((screen.getByLabelText('Tank 2 Length (ft)') as HTMLInputElement).value).toBe('12');
    expect((screen.getByLabelText('Tank 3 Length (ft)') as HTMLInputElement).value).toBe('8');
    expect(screen.getByRole('button', { name: 'Tank 2 Type UG (Underground)' })).toHaveAttribute('aria-pressed', 'true');

    // View saved site in SiteListScreen -> shows separate rows for Tank 1, Tank 2, Tank 3
    rerender(
      <SiteListScreen
        selectedYear={2026}
        sites={[savedSite]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenNewSiteModal={vi.fn()}
        onEditSite={vi.fn()}
        onViewHistory={vi.fn()}
        onDeleteSite={vi.fn()}
      />
    );
    const savedTankRows = screen.getAllByTestId('saved-site-tank-row');
    expect(savedTankRows.length).toBeGreaterThanOrEqual(3);
    expect(screen.getAllByText(/Tank 1/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Tank 2/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Tank 3/i).length).toBeGreaterThanOrEqual(1);

    // Exports & PDF contain all 3 tanks distinctly without combining measurements
    const exportSummary = buildDownloadCenterSiteExportData([savedSite], savedSite.workDate, savedSite.workDate);
    expect(exportSummary.rows).toHaveLength(3);
    expect(exportSummary.rows.map((r) => `${r.tankType}:${r.measurement}`)).toEqual([
      'OHT:10 × 8 × 5 ft',
      'UG:12 × 10 × 6 ft',
      'OHT:8 × 6 × 4 ft'
    ]);

    const invoice = buildInvoicePreviewFromSite(savedSite, DEFAULT_BUSINESS_BRANDING);
    const pdf80 = await generateInvoicePdfDocument(invoice, { layout: 'thermal', paperSize: '80mm' });
    const raw80 = Buffer.from(pdf80.output('arraybuffer')).toString('latin1').replace(/[\s\u0000]+/g, '');
    expect(raw80).toContain('11,327L');
    expect(raw80).toContain('20,388L');
    expect(raw80).toContain('5,437L');
  });

  it('4-6. Removes Tank Cost Details from active UI, keeps Gross Bill directly editable, and preserves existing historical per-tank pricing in invoice/PDF exports', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });
    const siteRepo = new SqliteSiteRepository(driver);

    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );

    // Tank Cost Details removed cleanly from active UI; top Add Another Tank button present once (above rows)
    expect(screen.queryByTestId('tank-cost-details-section')).toBeNull();
    expect(screen.queryByText(/Tank Cost Details/i)).toBeNull();
    expect(screen.getAllByRole('button', { name: /\+ Add Another Tank/i })).toHaveLength(1);
    expect(screen.getByTestId('site-entry-add-tank-top-btn')).toBeInTheDocument();

    // Tank count updates automatically as tanks are added/removed
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('1 Tank');
    fireEvent.click(screen.getByTestId('site-entry-add-tank-top-btn'));
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('2 Tanks');
    fireEvent.click(screen.getByRole('button', { name: 'Remove Tank 2' }));
    expect(screen.getByTestId('site-entry-tank-count')).toHaveTextContent('1 Tank');

    // Gross Bill Value is directly editable without any Tank Cost lock
    const grossInput = screen.getByPlaceholderText(/e\.g\. 3500/i) as HTMLInputElement;
    expect(grossInput.readOnly).toBe(false);
    fireEvent.change(grossInput, { target: { value: '10501.75' } });
    expect(grossInput.value).toBe('10501.75');

    // Historical saved site with per-tank pricing remains compatible with invoice & PDF export
    const saved = await siteRepo.createSite({
      workDate: '2026-12-09',
      customerName: 'Kovai Water Works',
      location: 'Coimbatore',
      contactNumber: '9842177777',
      billNumber: 'T35-99',
      paymentMode: 'Transfer',
      billValuePaise: 1050175,
      discountPaise: 0,
      tanks: [
        { tankType: 'OHT', length: 10, breadth: 8, height: 5, qty: 2, ratePaise: 150050 },
        { tankType: 'UG', length: 12, breadth: 10, height: 6, qty: 3, ratePaise: 250025 }
      ]
    });

    const savedInvoice = buildInvoicePreviewFromSite(saved, DEFAULT_BUSINESS_BRANDING);
    const minPdf = await generateInvoicePdfDocument(savedInvoice, { layout: 'minimal' });
    const rawMin = Buffer.from(minPdf.output('arraybuffer')).toString('latin1').replace(/[\s\u0000]+/g, '');
    expect(rawMin).toContain('1,500.50');
    expect(rawMin).toContain('3,001.00');
    expect(rawMin).toContain('2,500.25');
    expect(rawMin).toContain('7,500.75');
    expect(rawMin).toContain('10,501.75');
  });
});
