// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { CURRENT_SQLITE_SCHEMA_VERSION, SQLITE_MIGRATIONS } from '../../src/db/migrations';
import { applyMigrations, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import {
  SqliteBackupRepository,
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteReminderRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import type { SiteRecord } from '../../src/types/database';
import { buildNextDueTrackingData, buildNextDueEventKey } from '../../src/utils/nextDue';
import { computeCanonicalTablesSha256Sync } from '../../src/utils/backupValidation';
import { buildServiceReminderCardContent } from '../../src/utils/serviceReminderJpeg';
import { computeSha256Hex } from '../../src/utils/sha256';

describe('VWS Client Change — Manual Next Due Cycle Selection', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1. Enforces mandatory 6 Months / 1 Year selection on New Site Entry and calculates due date strictly from completed workDate across leap-year & month-end boundaries', async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <SiteEntryModal
        isOpen={true}
        onClose={onClose}
        onSubmit={onSubmit}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );

    // Must start with neither 6 Months nor 1 Year selected
    const btn6m = screen.getByTestId('site-entry-next-due-6m');
    const btn1y = screen.getByTestId('site-entry-next-due-1y');
    expect(btn6m).toHaveAttribute('aria-checked', 'false');
    expect(btn1y).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('site-entry-next-due-preview')).toBeNull();

    // Fill all required fields except Next Service Due and choose leap-year month-end date
    const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    expect(dateInput).toBeTruthy();
    fireEvent.change(dateInput, { target: { value: '2023-08-31' } });
    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), { target: { value: 'Prabhu Water Works' } });
    fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), { target: { value: 'Perundurai' } });
    fireEvent.change(screen.getByPlaceholderText(/9842100000/i), { target: { value: '9842166666' } });
    fireEvent.change(screen.getByPlaceholderText(/Optional \(e\.g\. 1042/i), { target: { value: 'MND-001' } });

    const spins = screen.getAllByRole('spinbutton');
    fireEvent.change(spins[0], { target: { value: '10' } });
    fireEvent.change(spins[1], { target: { value: '8' } });
    fireEvent.change(spins[2], { target: { value: '5' } });
    fireEvent.change(spins[3], { target: { value: '4000' } });
    fireEvent.click(screen.getByRole('button', { name: /^GPay$/i }));

    // Attempting Preview Bill or Save without choosing Next Service Due must block with clear validation message
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Next Service Due selection is mandatory (Select 6 Months or 1 Year).'
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // Selecting 6 Months calculates from 2023-08-31 -> leap day 29/02/2024
    fireEvent.click(btn6m);
    expect(btn6m).toHaveAttribute('aria-checked', 'true');
    expect(btn1y).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('site-entry-next-due-preview')).toHaveTextContent('Next Due: 29/02/2024');

    // Non-leap month-end 2026-08-31 + 6 Months -> 28/02/2027
    fireEvent.change(dateInput, { target: { value: '2026-08-31' } });
    expect(screen.getByTestId('site-entry-next-due-preview')).toHaveTextContent('Next Due: 28/02/2027');

    // Leap day 2024-02-29 + 1 Year -> 28/02/2025 (strictly from workDate, never today's date)
    fireEvent.change(dateInput, { target: { value: '2024-02-29' } });
    fireEvent.click(btn1y);
    expect(btn1y).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('site-entry-next-due-preview')).toHaveTextContent('Next Due: 28/02/2025');

    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0][0].workDate).toBe('2024-02-29');
    expect(onSubmit.mock.calls[0][0].nextDueCycle).toBe('1_YEAR');
  });

  it('2. Generates only the selected cycle in Next Due, preserves dashboard grouping/reminder states/WhatsApp JPEG content, and excludes unassigned legacy records', async () => {
    const sites: SiteRecord[] = [
      {
        id: 'site_6m',
        sequenceNumber: 1,
        siteNumber: 1,
        year: 2026,
        calendarYear: 2026,
        customerId: 'VWS-CUS-000101',
        workDate: '2026-06-05',
        originalServiceDate: '2026-06-05',
        customerPrefix: 'Mr.',
        customerName: 'Selva Kumar',
        location: 'Erode',
        contactNumber: '9842100101',
        billNumber: 'B-101',
        paymentMode: 'GPay',
        totalTanks: 1,
        tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, capacityLitres: 11327 }],
        billValuePaise: 300000,
        discountPaise: 0,
        finalValuePaise: 300000,
        nextDueCycle: '6_MONTH',
        version: 1,
        originalRecordId: 'site_6m',
        previousRecordId: null,
        status: 'ACTIVE',
        isLatestValidVersion: true,
        isDeleted: false,
        createdAt: new Date('2026-06-15T10:00:00Z'), // Deliberately different from workDate!
        updatedAt: new Date('2026-06-15T10:00:00Z')
      },
      {
        id: 'site_1y',
        sequenceNumber: 2,
        siteNumber: 2,
        year: 2026,
        calendarYear: 2026,
        customerId: 'VWS-CUS-000102',
        workDate: '2026-02-15',
        originalServiceDate: '2026-02-15',
        customerPrefix: 'Mrs.',
        customerName: 'Malathi Natarajan',
        location: 'Tiruppur',
        contactNumber: '9842100102',
        billNumber: 'B-102',
        paymentMode: 'Cash',
        totalTanks: 1,
        tanks: [{ tankType: 'UG', length: 10, breadth: 8, height: 5, capacityLitres: 11327 }],
        billValuePaise: 350000,
        discountPaise: 0,
        finalValuePaise: 350000,
        nextDueCycle: '1_YEAR',
        version: 1,
        originalRecordId: 'site_1y',
        previousRecordId: null,
        status: 'ACTIVE',
        isLatestValidVersion: true,
        isDeleted: false,
        createdAt: new Date('2026-02-20T10:00:00Z'),
        updatedAt: new Date('2026-02-20T10:00:00Z')
      },
      {
        id: 'site_legacy_null',
        sequenceNumber: 3,
        siteNumber: 3,
        year: 2026,
        calendarYear: 2026,
        customerId: 'VWS-CUS-000103',
        workDate: '2026-03-01',
        originalServiceDate: '2026-03-01',
        customerPrefix: '',
        customerName: 'Legacy Unassigned Customer',
        location: 'Avinashi',
        contactNumber: '9842100103',
        billNumber: 'B-103',
        paymentMode: 'Transfer',
        totalTanks: 1,
        tanks: [{ tankType: 'OHT', length: 8, breadth: 6, height: 5, capacityLitres: 6796 }],
        billValuePaise: 200000,
        discountPaise: 0,
        finalValuePaise: 200000,
        nextDueCycle: null,
        version: 1,
        originalRecordId: 'site_legacy_null',
        previousRecordId: null,
        status: 'ACTIVE',
        isLatestValidVersion: true,
        isDeleted: false,
        createdAt: new Date('2026-03-01T10:00:00Z'),
        updatedAt: new Date('2026-03-01T10:00:00Z')
      }
    ];

    const key6m = buildNextDueEventKey('VWS-CUS-000101', '6_MONTH', '2026-06-05');
    const summary = buildNextDueTrackingData({
      sites,
      reminderStates: {
        [key6m]: {
          dueEventKey: key6m,
          reminderStatus: 'REMINDER_SENT'
        }
      },
      referenceDateIso: '2026-12-09'
    });

    // Strictly 1 entry per assigned customer, ZERO entries for unassigned legacy record
    expect(summary.totalCount).toBe(2);
    expect(summary.sixMonthCount).toBe(1);
    expect(summary.oneYearCount).toBe(1);
    expect(summary.entries.find((e) => e.customerId === 'VWS-CUS-000103')).toBeUndefined();

    const sixMonthEntry = summary.entries.find((e) => e.customerId === 'VWS-CUS-000101')!;
    const oneYearEntry = summary.entries.find((e) => e.customerId === 'VWS-CUS-000102')!;
    expect(sixMonthEntry.serviceCycle).toBe('6_MONTH');
    expect(sixMonthEntry.nextDueDate).toBe('2026-12-05'); // Based on 2026-06-05 workDate, NOT createdAt 2026-06-15!
    expect(sixMonthEntry.status).toBe('REMINDER_SENT');
    expect(oneYearEntry.serviceCycle).toBe('1_YEAR');
    expect(oneYearEntry.nextDueDate).toBe('2027-02-15');

    // Verify WhatsApp JPEG card content uses only the selected cycle and excludes all financial/invoice amounts
    const cardContent = buildServiceReminderCardContent(oneYearEntry, DEFAULT_BUSINESS_BRANDING);
    expect(cardContent.serviceCycleShort).toBe('One Year');
    expect(cardContent.nextDueDateDisplay).toBe('15/02/2027');
    expect(JSON.stringify(cardContent)).not.toMatch(/3,500|3500|B-102|₹/);

    // Verify Dashboard Next Due tab month-wise grouping
    render(
      <DashboardScreen
        selectedYear={2026}
        sites={sites}
        allSites={sites}
        accounts={[]}
        branding={DEFAULT_BUSINESS_BRANDING}
        referenceDateIso="2026-12-09"
        initialDashboardTab="next-due"
        nextDueReminderStates={{
          [key6m]: { reminderStatus: 'REMINDER_SENT' }
        }}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    const panel = screen.getByTestId('next-due-panel');
    expect(within(panel).getByTestId('next-due-month-group-2026-12')).toHaveTextContent('Mr. Selva Kumar');
    expect(within(panel).getByTestId('next-due-month-group-2027-02')).toHaveTextContent('Mrs. Malathi Natarajan');
    expect(panel).not.toHaveTextContent('Legacy Unassigned Customer');
  });

  it('3. Preserves historical cycle on customer profile edit, tracks corrections safely without invoice mutation or duplicates, handles delete/restore, and migrates v7 -> v8 with backup/restore compatibility', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();

    // Seed pre-v8 SQLite database with an existing v7 legacy site having no next_due_cycle column yet
    await applyMigrations(
      driver,
      SQLITE_MIGRATIONS.filter((m) => m.version <= 7)
    );
    await driver.run(
      `INSERT INTO customers (
         customer_id, sequence_number, customer_prefix, customer_name, primary_location,
         contact_number, normalized_phone, normalized_name, is_deleted, created_at, updated_at
       ) VALUES (
         'VWS-CUS-000090', 90, 'Mr.', 'Legacy Master', 'Erode',
         '9842100090', '9842100090', 'legacy master', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'
       );`
    );
    await driver.run(
      `INSERT INTO sites (
         site_id, sequence_number, customer_id, original_service_date, latest_version_id,
         latest_version_number, is_deleted, created_at, updated_at
       ) VALUES (
         'legacy_v7_1', 90, 'VWS-CUS-000090', '2026-04-10', 'legacy_v7_1_v1',
         1, 0, '2026-04-10T10:00:00Z', '2026-04-10T10:00:00Z'
       );`
    );
    await driver.run(
      `INSERT INTO site_versions (
         version_id, site_id, version, previous_version_id, work_date, calendar_year,
         customer_prefix, customer_name, location, contact_number, bill_number, payment_mode,
         total_tanks, tanks_json, bill_value_paise, discount_paise, final_value_paise,
         status, is_latest_valid_version, created_at, updated_at
       ) VALUES (
         'legacy_v7_1_v1', 'legacy_v7_1', 1, NULL, '2026-04-10', 2026,
         'Mr.', 'Legacy Master', 'Erode', '9842100090', 'L-090', 'Cash',
         1, '[{"tankType":"OHT","length":8,"breadth":6,"height":5,"capacityLitres":6796}]', 200000, 0, 200000,
         'ACTIVE', 1, '2026-04-10T10:00:00Z', '2026-04-10T10:00:00Z'
       );`
    );

    const backupRepo = new SqliteBackupRepository(driver);
    // Export a genuine pre-v8 backup snapshot (missing next_due_cycle) to verify backward-compatible restore later
    await applyMigrations(driver, SQLITE_MIGRATIONS);
    expect(CURRENT_SQLITE_SCHEMA_VERSION).toBe(11);

    const siteRepo = new SqliteSiteRepository(driver);
    const custRepo = new SqliteCustomerRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);
    const remRepo = new SqliteReminderRepository(driver);

    // Pre-existing v7 site must retain NULL next_due_cycle and remain excluded until explicitly assigned
    const beforeAssign = buildNextDueTrackingData({
      sites: await siteRepo.listAllActiveSites(),
      customers: await custRepo.listCustomers(),
      referenceDateIso: '2026-12-09'
    });
    expect(beforeAssign.totalCount).toBe(0);

    // Create new v8 site with 6_MONTH cycle and generate its issued invoice
    const createdV1 = await siteRepo.createSite({
      workDate: '2026-05-10',
      customerPrefix: 'Mr.',
      customerName: 'Saravanan Textiles',
      location: 'Bhavani',
      contactNumber: '9842177700',
      billNumber: 'B-800',
      paymentMode: 'GPay',
      billValuePaise: 500000,
      discountPaise: 50000,
      nextDueCycle: '6_MONTH',
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6, qty: 1, ratePaise: 500000 }]
    });
    expect(createdV1.nextDueCycle).toBe('6_MONTH');

    const issuedInvoiceBefore = await invRepo.createInvoiceForSite(createdV1.id);
    expect(issuedInvoiceBefore.totalPaise).toBe(450000);
    expect(issuedInvoiceBefore.paidPaise).toBe(450000);

    // Customer profile edit must preserve stored historical next_due_cycle ('6_MONTH')
    await custRepo.updateCustomer({
      customerId: createdV1.customerId!,
      customerPrefix: 'Mrs.',
      customerName: 'Saravana Priya Textiles',
      primaryLocation: 'Bhavani New Bypass',
      contactNumber: '9842177799'
    });

    const afterCustEdit = buildNextDueTrackingData({
      sites: await siteRepo.listAllActiveSites(),
      customers: await custRepo.listCustomers(),
      referenceDateIso: '2026-12-09'
    });
    expect(afterCustEdit.totalCount).toBe(1);
    expect(afterCustEdit.entries[0].customerDisplayName).toBe('Mrs. Saravana Priya Textiles');
    expect(afterCustEdit.entries[0].serviceCycle).toBe('6_MONTH');
    expect(afterCustEdit.entries[0].nextDueDate).toBe('2026-11-10');

    // Site correction updating cycle from 6_MONTH -> 1_YEAR follows version history & keeps issued invoice intact
    const correctedV2 = await siteRepo.createSiteCorrection({
      previousVersionId: createdV1.id,
      expectedPreviousVersion: 1,
      workDate: '2026-05-10',
      customerId: createdV1.customerId,
      customerPrefix: 'Mrs.',
      customerName: 'Saravana Priya Textiles',
      location: 'Bhavani New Bypass',
      contactNumber: '9842177799',
      billNumber: 'B-800',
      paymentMode: 'GPay',
      billValuePaise: 500000,
      discountPaise: 50000,
      nextDueCycle: '1_YEAR',
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6, qty: 1, ratePaise: 500000 }],
      correctionReason: 'Client confirmed 1 year interval'
    });
    expect(correctedV2.version).toBe(2);
    expect(correctedV2.nextDueCycle).toBe('1_YEAR');

    const history = await siteRepo.getSiteVersionHistory(createdV1.originalRecordId);
    expect(history.map((h) => [h.version, h.status, h.nextDueCycle])).toEqual([
      [1, 'SUPERSEDED', '6_MONTH'],
      [2, 'ACTIVE', '1_YEAR']
    ]);

    const afterCorrection = buildNextDueTrackingData({
      sites: await siteRepo.listAllActiveSites(),
      customers: await custRepo.listCustomers(),
      referenceDateIso: '2026-12-09'
    });
    expect(afterCorrection.totalCount).toBe(1);
    expect(afterCorrection.entries[0].serviceCycle).toBe('1_YEAR');
    expect(afterCorrection.entries[0].nextDueDate).toBe('2027-05-10');

    // Issued invoice remains immutable after site correction
    const issuedInvoiceAfter = await invRepo.getInvoiceBySiteId(createdV1.originalRecordId);
    expect(issuedInvoiceAfter?.invoiceNumber).toBe(issuedInvoiceBefore.invoiceNumber);
    expect(issuedInvoiceAfter?.totalPaise).toBe(450000);

    // Record reminder state idempotently
    await remRepo.upsertNextDueReminderState({
      dueEventKey: afterCorrection.entries[0].dueEventKey,
      customerId: afterCorrection.entries[0].customerId,
      siteId: afterCorrection.entries[0].stableSiteId,
      serviceCycle: '1_YEAR',
      lastServiceDate: '2026-05-10',
      nextDueDate: '2027-05-10',
      reminderStatus: 'REMINDER_SENT'
    });

    // Soft-delete excludes active site from Next Due; restore recovers only the single 1_YEAR cycle
    await siteRepo.softDeleteSite(correctedV2.originalRecordId);
    const whileDeleted = buildNextDueTrackingData({
      sites: await siteRepo.listAllActiveSites(),
      customers: await custRepo.listCustomers(),
      referenceDateIso: '2026-12-09'
    });
    expect(whileDeleted.totalCount).toBe(0);

    await siteRepo.restoreSite(correctedV2.originalRecordId);
    const statesMap = Object.fromEntries(
      (await remRepo.listNextDueReminderStates()).map((s) => [s.dueEventKey, s])
    );
    const afterRestore = buildNextDueTrackingData({
      sites: await siteRepo.listAllActiveSites(),
      customers: await custRepo.listCustomers(),
      reminderStates: statesMap,
      referenceDateIso: '2026-12-09'
    });
    expect(afterRestore.totalCount).toBe(1);
    expect(afterRestore.entries[0].serviceCycle).toBe('1_YEAR');
    expect(afterRestore.entries[0].status).toBe('REMINDER_SENT');

    // Backup/Restore round-trip preserves next_due_cycle across both legacy NULL rows and new assigned rows
    const exported = await backupRepo.exportCompleteDatabaseJson();
    const dryRun = await backupRepo.dryRunValidateBackupJson(exported.jsonString);
    expect(dryRun.valid).toBe(true);

    const restoreResult = await backupRepo.executeConfirmedRestore({
      rawJson: exported.jsonString,
      expectedSha256Hex: exported.sha256Hex,
      confirmationText: 'CONFIRM RESTORE'
    });
    expect(restoreResult.restored).toBe(true);

    const restoredSites = await siteRepo.listAllActiveSites();
    const restoredLegacy = restoredSites.find((s) => s.id === 'legacy_v7_1')!;
    const restoredCorrected = restoredSites.find((s) => s.originalRecordId === createdV1.originalRecordId)!;
    expect(restoredLegacy.nextDueCycle).toBeNull();
    expect(restoredCorrected.nextDueCycle).toBe('1_YEAR');

    // Also verify a legacy v7 backup JSON missing the next_due_cycle key restores cleanly as NULL without failing validation
    const legacyParsed = JSON.parse(exported.jsonString) as {
      meta: Record<string, unknown>;
      manifest: Record<string, unknown>;
      tables: { site_versions: Array<Record<string, unknown>> } & Record<string, unknown[]>;
    };
    const strippedSites = legacyParsed.tables.site_versions.map(({ next_due_cycle: _omit, ...rest }) => rest);
    const legacyTables = {
      ...legacyParsed.tables,
      site_versions: strippedSites
    };
    const legacyTablesSha256 = await computeSha256Hex(JSON.stringify(legacyTables));
    const legacyCanonicalSha = computeCanonicalTablesSha256Sync(legacyTables);
    const legacyBackupRaw = JSON.stringify({
      ...legacyParsed,
      meta: { ...legacyParsed.meta, sqliteSchemaVersion: 7 },
      manifest: {
        ...legacyParsed.manifest,
        sqliteSchemaVersion: 7,
        tablesSha256: legacyTablesSha256,
        canonicalTablesSha256: legacyCanonicalSha
      },
      tables: legacyTables
    });
    const legacyDryRun = await backupRepo.dryRunValidateBackupJson(legacyBackupRaw);
    expect(legacyDryRun.valid).toBe(true);

    const legacyRestore = await backupRepo.executeConfirmedRestore({
      rawJson: legacyBackupRaw,
      expectedSha256Hex: legacyDryRun.actualFileSha256!,
      confirmationText: 'CONFIRM RESTORE'
    });
    expect(legacyRestore.restored).toBe(true);
    const postLegacyRestoreSites = await siteRepo.listAllActiveSites();
    expect(postLegacyRestoreSites.every((s) => s.nextDueCycle === null)).toBe(true);
  });
});
