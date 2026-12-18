// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { CURRENT_SQLITE_SCHEMA_VERSION, SQLITE_MIGRATIONS } from '../../src/db/migrations';
import {
  applyMigrations,
  initializeStandaloneDatabase,
  resetSqliteConnectionForTesting
} from '../../src/db/sqliteConnection';
import {
  SqliteBackupRepository,
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import {
  applyCustomerMasterToInvoice,
  applyCustomerMasterToSite,
  buildCustomerMasterMap
} from '../../src/services/customerService';
import { buildInvoicePreviewFromSite } from '../../src/services/invoiceService';
import { generateInvoicePdfDocument } from '../../src/services/pdfService';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { SiteListScreen } from '../../src/components/sites/SiteListScreen';
import { CustomersScreen } from '../../src/components/customers/CustomersScreen';
import { InvoicePreviewModal } from '../../src/components/billing/InvoicePreviewModal';
import StandaloneAppShell from '../../src/components/standalone/StandaloneAppShell';
import { formatCustomerDisplayName, splitCustomerNameAndPrefix } from '../../src/utils/customerPrefix';
import { formatTankMeasurementDisplay } from '../../src/utils/invoiceMath';
import { calculateTankCapacityLitres } from '../../src/utils/tank';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('helvetica')
}));

describe('VWS Phase 2 — Site Entry, Tank Selection, Prefix, Dial List & Customer Corrections', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1. Supports OHT/UG/Sintex tank options with tank icon, optional L×W×B / Sintex measurement, optional blank dimensions, and preserves capacity calculation', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });
    const siteRepo = new SqliteSiteRepository(driver);

    const onSubmit = vi.fn(async (formData) => {
      await siteRepo.createSite({
        workDate: formData.workDate,
        customerPrefix: formData.customerPrefix,
        customerName: formData.customerName,
        location: formData.location,
        contactNumber: formData.contactNumber,
        billNumber: formData.billNumber,
        paymentMode: formData.paymentMode,
        billValuePaise: Math.round(formData.billValue * 100),
        discountPaise: Math.round(formData.discount * 100),
        tanks: formData.tanks,
        nextDueCycle: formData.nextDueCycle ?? '6_MONTH'
      });
    });

    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={onSubmit}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );

    // Adjacent tank icon + OHT, UG, Sintex buttons + Optional measurement selector
    expect(screen.getByTestId('tank-type-icon-0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tank 1 Type OHT (Overhead)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tank 1 Type UG (Underground)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tank 1 Type Sintex' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tank 1 Measurement L × W × B' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tank 1 Measurement Sintex' })).toBeInTheDocument();

    // Fill customer details + Prefix Mr.
    fireEvent.change(screen.getByTestId('customer-prefix-select'), { target: { value: 'Mr.' } });
    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), { target: { value: 'Sundar Rajan' } });
    fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), { target: { value: 'Erode' } });
    fireEvent.change(screen.getByPlaceholderText(/9842100000/i), { target: { value: '9842177777' } });
    fireEvent.change(screen.getByPlaceholderText(/Optional \(e\.g\. 1042/i), { target: { value: 'P2-101' } });

    // Tank 1 = Sintex (does NOT force Length/Width/Height!)
    fireEvent.click(screen.getByRole('button', { name: 'Tank 1 Type Sintex' }));
    expect(screen.getByText(/Sintex \(No dimensions required\)/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Tank 1 Sintex Capacity (L)'), { target: { value: '1000' } });

    // Add Tank 2 = OHT with standard L×W×B dimensions (10 × 8 × 5)
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Another Tank/i }));
    fireEvent.change(screen.getByLabelText('Tank 2 Length (ft)'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Tank 2 Width (ft)'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('Tank 2 Height (ft)'), { target: { value: '5' } });

    // Add Tank 3 = UG with optional omitted dimensions (measurement skipped)
    fireEvent.click(screen.getByRole('button', { name: /\+ Add Another Tank/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Tank 3 Type UG (Underground)' }));

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. 3500/i), { target: { value: '4500' } });
    fireEvent.click(screen.getByTestId('site-entry-next-due-6m'));
    fireEvent.click(screen.getByRole('button', { name: /^GPay$/i }));

    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

    const savedSites = await siteRepo.listAllActiveSites();
    expect(savedSites).toHaveLength(1);
    const saved = savedSites[0];
    expect(saved.customerPrefix).toBe('Mr.');
    expect(saved.customerName).toBe('Sundar Rajan');
    expect(saved.tanks).toHaveLength(3);
    expect(saved.tanks[0]).toMatchObject({ tankType: 'Sintex', measurementMode: 'SINTEX', length: 0, breadth: 0, height: 0, capacityLitres: 1000 });
    expect(saved.tanks[1]).toMatchObject({
      tankType: 'OHT',
      measurementMode: 'LWB',
      length: 10,
      breadth: 8,
      height: 5,
      capacityLitres: calculateTankCapacityLitres({ length: 10, breadth: 8, height: 5 })
    });
    expect(saved.tanks[2]).toMatchObject({ tankType: 'UG', length: 0, breadth: 0, height: 0, capacityLitres: 0 });
  });

  it('2. Separates gender prefix cleanly, prevents duplicate prefixes on edit/display, and renders on Service Bills & PDF', async () => {
    expect(splitCustomerNameAndPrefix('Mrs. Kavitha Devi')).toEqual({
      customerPrefix: 'Mrs.',
      customerName: 'Kavitha Devi'
    });
    // Zero duplication even if a legacy name had prefix already typed
    expect(formatCustomerDisplayName('Mr. Arun Kumar', 'Mr.')).toBe('Mr. Arun Kumar');
    expect(formatCustomerDisplayName('Arun Kumar', 'Mr.')).toBe('Mr. Arun Kumar');
    expect(formatCustomerDisplayName('Vasanth Apartments', '')).toBe('Vasanth Apartments');

    // Schema migration v5 -> v6 preserves existing customer names safely with default '' prefix
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await applyMigrations(
      driver,
      SQLITE_MIGRATIONS.filter((m) => m.version <= 5)
    );
    await driver.run(
      `INSERT INTO app_counters (counter_name, current_value, updated_at) VALUES ('customers_seq', 1, '2026-01-01T00:00:00Z');`
    );
    await driver.run(
      `INSERT INTO customers (customer_id, sequence_number, customer_name, primary_location, contact_number, normalized_phone, normalized_name, is_deleted, created_at, updated_at)
       VALUES ('VWS-CUS-000001', 1, 'Legacy Customer Name', 'Madurai', '9842100001', '9842100001', 'legacy customer name', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');`
    );
    await applyMigrations(driver, SQLITE_MIGRATIONS);
    expect(CURRENT_SQLITE_SCHEMA_VERSION).toBeGreaterThanOrEqual(6);

    const custRepoPre = new SqliteCustomerRepository(driver);
    const preservedLegacy = await custRepoPre.getCustomerById('VWS-CUS-000001');
    expect(preservedLegacy?.customerName).toBe('Legacy Customer Name');
    expect(preservedLegacy?.customerPrefix).toBe('');

    // Re-set initialized state through sqliteConnection for subsequent repository usage
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);

    const created = await siteRepo.createSite({
      workDate: '2026-12-05',
      customerPrefix: 'Ms.',
      customerName: 'Ms. Priya Anand', // intentionally typed with redundant prefix
      location: 'Coimbatore',
      contactNumber: '9842155555',
      billNumber: 'P2-BILL-01',
      paymentMode: 'Cash',
      billValuePaise: 250000,
      discountPaise: 0,
      tanks: [{ tankType: 'Sintex', measurementMode: 'SINTEX', length: 0, breadth: 0, height: 0, capacityLitres: 1000 }]
    });

    // Stored cleanly without prefix duplication
    expect(created.customerPrefix).toBe('Ms.');
    expect(created.customerName).toBe('Priya Anand');

    const invoice = await invRepo.createInvoiceForSite(created.id);
    expect(invoice.customerPrefix).toBe('Ms.');
    expect(invoice.customerName).toBe('Priya Anand');

    render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={invoice}
        branding={DEFAULT_BUSINESS_BRANDING}
        isDraftPreview={false}
      />
    );

    expect(screen.getByText('Ms. Priya Anand')).toBeInTheDocument();
    expect(screen.queryByText('Ms. Ms. Priya Anand')).toBeNull();
    expect(formatTankMeasurementDisplay('Sintex')).toBe('Sintex');
    expect(formatTankMeasurementDisplay('10x8x5 ft')).toBe('10 × 8 × 5 ft');

    // PDF generation succeeds cleanly with Sintex tank & separate prefix
    const pdfDoc = await generateInvoicePdfDocument(invoice, { layout: 'minimal', paperSize: '80mm' });
    expect(pdfDoc.getNumberOfPages()).toBe(1);
  });

  it('3. Recent dial/call list picker (+) handles web limitation honestly, Android permission grant, and permission denial with Device Contact fallback', async () => {
    // A. Web browser fallback & honest limitation reporting
    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        customerDirectory={[
          {
            customerId: 'VWS-CUS-000010',
            customerPrefix: 'Mrs.',
            customerName: 'Meena',
            primaryLocation: 'Pollachi',
            contactNumber: '9842101010',
            siteCount: 1
          }
        ]}
      />
    );

    fireEvent.click(screen.getByTestId('customer-recent-call-plus-btn'));
    const picker = screen.getByTestId('recent-call-picker-modal');
    expect(within(picker).getByTestId('recent-call-status-notice')).toHaveTextContent(
      /Select from Device Contacts or Saved Customers/i
    );
    fireEvent.click(within(picker).getByText('Mrs. Meena'));
    expect((screen.getByTestId('customer-prefix-select') as HTMLSelectElement).value).toBe('Mrs.');
    expect((screen.getByPlaceholderText(/Ramesh Kumar/i) as HTMLInputElement).value).toBe('Meena');
    expect((screen.getByPlaceholderText(/9842100000/i) as HTMLInputElement).value).toBe('9842101010');
    cleanup();

    // B. Native Android platform flow with explicit consent before reading CallLog & graceful denial fallback
    const getStatusSpy = vi.fn().mockResolvedValue({ permissionState: 'prompt', granted: false });
    const getRecentCallsSpy = vi
      .fn()
      .mockResolvedValueOnce({
        status: 'denied',
        permissionGranted: false,
        permissionState: 'denied',
        entries: [],
        message: 'Call log permission was denied. You can still pick from Contacts or enter details manually.'
      })
      .mockResolvedValueOnce({
        status: 'ok',
        permissionGranted: true,
        permissionState: 'granted',
        entries: [
          { phoneNumber: '+91 98421 90909', displayName: 'Mr. Karthikeyan', callType: 'OUTGOING', timestampMs: Date.now() }
        ]
      });
    const pickContactSpy = vi.fn().mockResolvedValue({
      cancelled: false,
      phoneNumber: '9842180808',
      displayName: 'Selvi Water Plant'
    });

    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    vi.spyOn(Capacitor, 'isPluginAvailable').mockImplementation((name) => name === 'VwsCallLog');
    vi.spyOn(Capacitor, 'registerPlugin').mockReturnValue({
      getCallLogPermissionStatus: getStatusSpy,
      getRecentCalls: getRecentCallsSpy,
      pickPhoneContact: pickContactSpy
    });

    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    // Clicking '+' MUST NOT silently call getRecentCalls(requestPermission=true) before showing justification
    fireEvent.click(screen.getByTestId('customer-recent-call-plus-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('call-log-permission-justification')).toBeInTheDocument();
    });
    expect(getRecentCallsSpy).not.toHaveBeenCalled();

    // User denies permission -> shows honest notice + Device Contacts button without crashing
    fireEvent.click(screen.getByTestId('allow-recent-calls-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('recent-call-status-notice')).toHaveTextContent(/permission was denied/i);
    });

    // User uses Device Contact Picker fallback -> populates phone + name
    fireEvent.click(screen.getByTestId('pick-device-contact-btn'));
    await waitFor(() => {
      expect((screen.getByPlaceholderText(/Ramesh Kumar/i) as HTMLInputElement).value).toBe('Selvi Water Plant');
    });
    expect((screen.getByPlaceholderText(/9842100000/i) as HTMLInputElement).value).toBe('9842180808');

    // Re-open picker when user grants permission -> selects dialed contact and populates prefix+name+phone
    fireEvent.click(screen.getByTestId('customer-recent-call-plus-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('allow-recent-calls-btn')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('allow-recent-calls-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('recent-call-item-0')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('recent-call-item-0'));

    expect((screen.getByTestId('customer-prefix-select') as HTMLSelectElement).value).toBe('Mr.');
    expect((screen.getByPlaceholderText(/Ramesh Kumar/i) as HTMLInputElement).value).toBe('Karthikeyan');
    expect((screen.getByPlaceholderText(/9842100000/i) as HTMLInputElement).value).toBe('9842190909');
  });

  it('4. Customer profile corrections update master record across linked screens without creating duplicates or rewriting historical SQLite transactions', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const custRepo = new SqliteCustomerRepository(driver);
    const siteRepo = new SqliteSiteRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);

    const site = await siteRepo.createSite({
      workDate: '2026-08-15',
      customerPrefix: 'Mr.',
      customerName: 'Old Rajan',
      location: 'Salem Branch',
      contactNumber: '9842111111',
      billNumber: 'REC-801',
      paymentMode: 'GPay',
      billValuePaise: 300000,
      discountPaise: 20000,
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6 }]
    });
    const originalCustId = site.customerId!;
    const invoice = await invRepo.createInvoiceForSite(site.id);

    // Edit customer master profile via CustomersScreen
    render(
      <CustomersScreen
        customers={await custRepo.listCustomers()}
        sites={[site]}
        invoices={[invoice]}
        onOpenSiteRecord={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Edit Mr\. Old Rajan/i }));
    fireEvent.change(screen.getByLabelText('Customer Prefix'), { target: { value: 'Mrs.' } });
    fireEvent.change(screen.getByPlaceholderText(/Full name or apartment/i), { target: { value: 'Mrs. Corrected Raji' } });
    fireEvent.change(screen.getByPlaceholderText(/Phone number/i), { target: { value: '9842122222' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Customer Changes/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Saved Mrs\. Corrected Raji successfully/i);
    });
    cleanup();

    // No duplicate customers created
    const allCustomers = await custRepo.listCustomers();
    expect(allCustomers).toHaveLength(1);
    expect(allCustomers[0]).toMatchObject({
      customerId: originalCustId,
      customerPrefix: 'Mrs.',
      customerName: 'Corrected Raji',
      contactNumber: '9842122222'
    });

    // Historical SQLite site_versions & invoices rows were NOT rewritten
    const rawSiteRows = await siteRepo.listAllActiveSites();
    const rawInvRows = await invRepo.listInvoices();
    expect(rawSiteRows[0].customerName).toBe('Old Rajan');
    expect(rawInvRows[0].customerName).toBe('Old Rajan');
    expect(rawInvRows[0].invoiceNumber).toBe('REC-801');
    expect(rawInvRows[0].totalPaise).toBe(280000);
    expect(rawInvRows[0].paymentMode).toBe('GPay');

    // Yet resolved views across linked screens show corrected customer details + preserve IDs, amounts & dates
    const masterMap = buildCustomerMasterMap(allCustomers);
    const resolvedSite = applyCustomerMasterToSite(rawSiteRows[0], masterMap);
    const resolvedInv = applyCustomerMasterToInvoice(rawInvRows[0], masterMap);

    expect(resolvedSite.id).toBe(site.id);
    expect(resolvedSite.customerPrefix).toBe('Mrs.');
    expect(resolvedSite.customerName).toBe('Corrected Raji');
    expect(resolvedSite.contactNumber).toBe('9842122222');
    expect(resolvedSite.finalValuePaise).toBe(280000);
    expect(resolvedSite.workDate).toBe('2026-08-15');

    render(
      <SiteListScreen
        selectedYear={2026}
        sites={[resolvedSite]}
        onOpenNewSiteModal={vi.fn()}
        onEditSite={vi.fn()}
        onViewHistory={vi.fn()}
        onDeleteSite={vi.fn()}
      />
    );
    expect(screen.getAllByText('Mrs. Corrected Raji').length).toBeGreaterThan(0);
    expect(screen.getAllByText('9842122222').length).toBeGreaterThan(0);
    expect(screen.queryByText('VWS-CUS-000001')).toBeNull();

    const previewInv = buildInvoicePreviewFromSite({ ...resolvedSite, billNumber: 'REC-801' });
    expect(previewInv.customerPrefix).toBe('Mrs.');
    expect(resolvedInv.invoiceNumber).toBe('REC-801');

    // End-to-end backup & restore in StandaloneAppShell preserves v6 schema & Sintex/prefix data
    const backupRepo = new SqliteBackupRepository(driver);
    const backupBundle = await backupRepo.exportCompleteDatabaseJson();
    const restoreRes = await backupRepo.executeConfirmedRestore({
      rawJson: backupBundle.jsonString,
      expectedSha256Hex: backupBundle.sha256Hex,
      confirmationText: 'CONFIRM RESTORE'
    });
    expect(restoreRes.restored).toBe(true);

    render(<StandaloneAppShell driverOverride={driver} />);
    await waitFor(() => {
      expect(screen.getByTestId('standalone-db-badge')).toHaveTextContent(
        `SQLite v${CURRENT_SQLITE_SCHEMA_VERSION}`
      );
    });
  });
});
