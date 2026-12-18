// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { StandaloneAppShell } from '../../src/components/standalone/StandaloneAppShell';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { CURRENT_SQLITE_SCHEMA_VERSION, SQLITE_MIGRATIONS } from '../../src/db/migrations';
import { applyMigrations, initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import {
  SqliteBackupRepository,
  SqliteCustomerRepository,
  SqliteReminderRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import type { SiteRecord } from '../../src/types/database';
import {
  addCalendarMonthsToIsoDate,
  buildNextDueTrackingData,
  calculateNextDueDateForCycle
} from '../../src/utils/nextDue';

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_default';
  return {
    id,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000001',
    workDate: '2026-01-10',
    originalServiceDate: '2026-01-10',
    customerPrefix: 'Mr.',
    customerName: 'Arun Kumar',
    location: 'Perundurai Main Road, Erode',
    contactNumber: '9842100001',
    billNumber: 'B-001',
    paymentMode: 'GPay',
    totalTanks: 1,
    tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 5, capacityLitres: 11327 }],
    billValuePaise: 250000,
    discountPaise: 0,
    finalValuePaise: 250000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-01-10T10:00:00Z'),
    updatedAt: new Date('2026-01-10T10:00:00Z'),
    ...overrides
  };
}

describe('Phase 4 — Automated Next Due Customer Tracking System', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1. Calculates 6-month & 1-year cycles accurately across leap years, month-ends, and year transitions', () => {
    expect(calculateNextDueDateForCycle('2026-01-10', '6_MONTH')).toBe('2026-07-10');
    expect(calculateNextDueDateForCycle('2026-02-15', '1_YEAR')).toBe('2027-02-15');

    // Leap year & month-end handling
    expect(calculateNextDueDateForCycle('2023-08-31', '6_MONTH')).toBe('2024-02-29'); // leap Feb 29
    expect(calculateNextDueDateForCycle('2026-08-31', '6_MONTH')).toBe('2027-02-28'); // non-leap Feb 28
    expect(calculateNextDueDateForCycle('2024-02-29', '1_YEAR')).toBe('2025-02-28');  // leap -> non-leap
    expect(addCalendarMonthsToIsoDate('2025-10-15', 6)).toBe('2026-04-15');           // cross-year
  });

  it('2. Enforces completed-service eligibility, excludes superseded/cancelled/future/unassigned records, and emits only the selected cycle without customer duplicates', () => {
    const sites: SiteRecord[] = [
      // Customer 1 older completed site (10/01/2026) and newer completed site (15/06/2026) -> anchors on 15/06/2026 with selected 6_MONTH!
      makeSite({
        id: 'c1_site_old',
        sequenceNumber: 1,
        siteNumber: 1,
        customerId: 'VWS-CUS-000001',
        workDate: '2026-01-10',
        location: 'Old Street',
        nextDueCycle: '1_YEAR'
      }),
      makeSite({
        id: 'c1_site_new',
        sequenceNumber: 4,
        siteNumber: 4,
        customerId: 'VWS-CUS-000001',
        workDate: '2026-06-15',
        location: 'New Extension, Erode',
        nextDueCycle: '6_MONTH'
      }),
      // Customer 2 has v1 superseded and v2 active -> must NOT duplicate or use v1 date!
      makeSite({
        id: 'c2_site',
        originalRecordId: 'c2_site',
        version: 1,
        sequenceNumber: 2,
        siteNumber: 2,
        customerId: 'VWS-CUS-000002',
        customerPrefix: 'Mrs.',
        customerName: 'Lakshmi Devi',
        workDate: '2025-12-09',
        status: 'SUPERSEDED',
        isLatestValidVersion: false,
        nextDueCycle: '6_MONTH'
      }),
      makeSite({
        id: 'c2_site',
        originalRecordId: 'c2_site',
        version: 2,
        sequenceNumber: 2,
        siteNumber: 2,
        customerId: 'VWS-CUS-000002',
        customerPrefix: 'Mrs.',
        customerName: 'Lakshmi Devi',
        workDate: '2026-06-09',
        status: 'ACTIVE',
        isLatestValidVersion: true,
        nextDueCycle: '6_MONTH'
      }),
      // Customer 6 explicitly selected 1_YEAR only
      makeSite({
        id: 'c6_one_year',
        sequenceNumber: 6,
        siteNumber: 6,
        customerId: 'VWS-CUS-000006',
        customerPrefix: 'Mr.',
        customerName: 'Senthil Nathan',
        workDate: '2026-06-15',
        nextDueCycle: '1_YEAR'
      }),
      // Excluded records: future date (incomplete), deleted, cancelled reason, and legacy NULL unassigned cycle
      makeSite({
        id: 'c3_future',
        customerId: 'VWS-CUS-000003',
        customerName: 'Future Booking',
        workDate: '2026-12-20',
        nextDueCycle: '6_MONTH'
      }),
      makeSite({
        id: 'c4_deleted',
        customerId: 'VWS-CUS-000004',
        customerName: 'Deleted Site',
        workDate: '2026-03-01',
        isDeleted: true,
        nextDueCycle: '6_MONTH'
      }),
      makeSite({
        id: 'c5_cancelled',
        customerId: 'VWS-CUS-000005',
        customerName: 'Cancelled Site',
        workDate: '2026-03-01',
        correctionReason: 'Cancelled by customer',
        nextDueCycle: '6_MONTH'
      }),
      makeSite({
        id: 'c7_legacy_unassigned',
        customerId: 'VWS-CUS-000007',
        customerName: 'Legacy Unassigned Customer',
        workDate: '2026-05-01',
        nextDueCycle: null
      })
    ];

    const summary = buildNextDueTrackingData({
      sites,
      referenceDateIso: '2026-12-09'
    });

    // Only Customer 1 (6M), Customer 2 (6M), and Customer 6 (1Y) are eligible -> 3 single-cycle entries total
    expect(summary.totalCount).toBe(3);
    expect(summary.sixMonthCount).toBe(2);
    expect(summary.oneYearCount).toBe(1);

    // Customer 1 recalculated from latest completed site 2026-06-15 -> only selected 6_MONTH (2026-12-15, DUE_SOON)
    const c1Six = summary.entries.find((e) => e.customerId === 'VWS-CUS-000001' && e.serviceCycle === '6_MONTH')!;
    const c1One = summary.entries.find((e) => e.customerId === 'VWS-CUS-000001' && e.serviceCycle === '1_YEAR');
    const c6One = summary.entries.find((e) => e.customerId === 'VWS-CUS-000006' && e.serviceCycle === '1_YEAR')!;
    expect(c1Six.lastCompletedServiceDate).toBe('2026-06-15');
    expect(c1Six.nextDueDate).toBe('2026-12-15');
    expect(c1Six.status).toBe('DUE_SOON');
    expect(c1Six.isOverdue).toBe(false);
    expect(c1Six.customerServiceHistory).toHaveLength(2);
    expect(c1One).toBeUndefined();
    expect(c6One.nextDueDate).toBe('2027-06-15');
    expect(c6One.status).toBe('UPCOMING');

    // Customer 2 due date 2026-12-09 equals referenceDateIso -> DUE_TODAY, NOT Overdue!
    const c2Six = summary.entries.find((e) => e.customerId === 'VWS-CUS-000002' && e.serviceCycle === '6_MONTH')!;
    expect(c2Six.lastCompletedServiceDate).toBe('2026-06-09');
    expect(c2Six.nextDueDate).toBe('2026-12-09');
    expect(c2Six.status).toBe('DUE_TODAY');
    expect(c2Six.isOverdue).toBe(false);

    // One day later (2026-12-10), c2Six becomes OVERDUE while c1Six (2026-12-15) stays DUE_SOON
    const nextDay = buildNextDueTrackingData({ sites, referenceDateIso: '2026-12-10' });
    const c2SixNextDay = nextDay.entries.find((e) => e.customerId === 'VWS-CUS-000002' && e.serviceCycle === '6_MONTH')!;
    expect(c2SixNextDay.status).toBe('OVERDUE');
    expect(c2SixNextDay.isOverdue).toBe(true);
    expect(nextDay.overdueCount).toBe(1);
    expect(nextDay.totalUpcomingCount).toBe(2);
  });

  it('3. Renders Dashboard Next Due tab, month-wise groups, overdue inspection, customer interactions, and zero payment dues', async () => {
    const sites: SiteRecord[] = [
      makeSite({
        id: 'site_10',
        sequenceNumber: 10,
        siteNumber: 10,
        customerId: 'VWS-CUS-000010',
        customerPrefix: 'Ms.',
        customerName: 'Divya Bharathi',
        location: 'Avinashi Road, Tiruppur',
        contactNumber: '9842100010',
        workDate: '2026-05-01', // +6M = 2026-11-01 (OVERDUE on 2026-12-09)
        billValuePaise: 999900,
        finalValuePaise: 999900,
        nextDueCycle: '6_MONTH'
      }),
      makeSite({
        id: 'site_11',
        sequenceNumber: 11,
        siteNumber: 11,
        customerId: 'VWS-CUS-000011',
        customerPrefix: 'Mr.',
        customerName: 'Karthik Raja',
        location: 'Gandhipuram, Coimbatore',
        contactNumber: '9842100011',
        workDate: '2026-06-09', // +6M = 2026-12-09 (DUE_TODAY)
        nextDueCycle: '6_MONTH'
      }),
      makeSite({
        id: 'site_12',
        sequenceNumber: 12,
        siteNumber: 12,
        customerId: 'VWS-CUS-000012',
        customerPrefix: 'Mrs.',
        customerName: 'Anitha Krishnan',
        location: 'RS Puram, Coimbatore',
        contactNumber: '9842100012',
        workDate: '2026-05-15', // +1Y = 2027-05-15 (UPCOMING)
        nextDueCycle: '1_YEAR'
      })
    ];

    const onOpenSiteRecord = vi.fn();
    const onOpenCustomerProfile = vi.fn();
    const onToggleNextDueReminderSent = vi.fn();

    render(
      <DashboardScreen
        selectedYear={2026}
        sites={sites}
        allSites={sites}
        accounts={[]}
        referenceDateIso="2026-12-09"
        onOpenSiteRecord={onOpenSiteRecord}
        onOpenCustomerProfile={onOpenCustomerProfile}
        onToggleNextDueReminderSent={onToggleNextDueReminderSent}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    // Home Overview displays visible Next Due card (15-day window / overdue) with Overdue (1)
    const overviewCard = screen.getByTestId('dashboard-next-due-overview-card');
    expect(overviewCard).toHaveTextContent('Next Due Reminders (15 Days)');
    expect(overviewCard).toHaveTextContent('Overdue: 1');

    // Open Next Due dashboard tab
    fireEvent.click(screen.getByTestId('dashboard-tab-next-due'));
    const panel = screen.getByTestId('next-due-panel');

    // Verify customer details, prefix, mobile, site #, address, DD/MM/YYYY dates, cycle, status, and NO payment due numbers
    expect(panel).toHaveTextContent('Ms. Divya Bharathi');
    expect(panel).toHaveTextContent('Site #10');
    expect(panel).toHaveTextContent('Avinashi Road, Tiruppur');
    expect(panel).toHaveTextContent('9842100010');
    expect(panel).toHaveTextContent('01/05/2026');
    expect(panel).toHaveTextContent('01/11/2026');
    expect(panel).toHaveTextContent('Mr. Karthik Raja');
    expect(panel).toHaveTextContent('09/12/2026');
    expect(panel).not.toHaveTextContent('9,999');
    expect(panel).not.toHaveTextContent(/Due Amount|Balance Due/i);

    // Month-wise grouping headers exist
    expect(screen.getByTestId('next-due-month-group-2026-11')).toHaveTextContent('Nov 2026 (11/2026)');
    expect(screen.getByTestId('next-due-month-group-2026-12')).toHaveTextContent('Dec 2026 (12/2026)');

    // Separate Overdue inspection retains month-wise organization
    fireEvent.click(screen.getByTestId('next-due-status-filter-OVERDUE'));
    expect(screen.getByTestId('next-due-month-group-2026-11')).toBeInTheDocument();
    expect(screen.queryByTestId('next-due-month-group-2026-12')).toBeNull();
    fireEvent.click(screen.getByTestId('next-due-status-filter-ALL'));

    // WhatsApp Reminder opens the Phase 5 JPEG Service Reminder modal (does not auto-send or auto-mark sent)
    fireEvent.click(screen.getByTestId('next-due-whatsapp-nd_VWS-CUS-000010_6_MONTH_2026-05-01'));
    const reminderModal = await screen.findByTestId('service-reminder-modal');
    expect(reminderModal).toHaveTextContent('Service Reminder JPEG & WhatsApp Share');
    expect(onToggleNextDueReminderSent).not.toHaveBeenCalled();
    fireEvent.click(within(reminderModal).getByRole('button', { name: 'Close service reminder modal' }));

    // Customer & History modal, Open Site, Open Customer Profile, and Mark Reminder Sent callbacks work
    fireEvent.click(screen.getAllByRole('button', { name: /Customer & History/i })[0]);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Completed Service History (1)');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Customer Profile' }));
    expect(onOpenCustomerProfile).toHaveBeenCalledWith('VWS-CUS-000010');

    fireEvent.click(screen.getAllByRole('button', { name: 'View Site' })[0]);
    expect(onOpenSiteRecord).toHaveBeenCalledWith('site_10', 2026);

    fireEvent.click(screen.getByTestId('next-due-mark-sent-nd_VWS-CUS-000010_6_MONTH_2026-05-01'));
    expect(onToggleNextDueReminderSent).toHaveBeenCalledTimes(1);
  });

  it('4. Migrates pre-v7 SQLite DB cleanly to current schema, prevents duplicate reminder states, supports corrected customer profiles & new service recalculation, and round-trips Backup/Restore', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();

    // Start at schema v6 and migrate non-destructively to current schema (v8)
    await applyMigrations(
      driver,
      SQLITE_MIGRATIONS.filter((m) => m.version <= 6)
    );
    await initializeStandaloneDatabase({ driver });

    const verRows = await driver.query<{ v: number }>('SELECT MAX(version) AS v FROM schema_migrations;');
    expect(Number(verRows[0].v)).toBe(CURRENT_SQLITE_SCHEMA_VERSION);
    expect(CURRENT_SQLITE_SCHEMA_VERSION).toBe(11);

    const siteRepo = new SqliteSiteRepository(driver);
    const custRepo = new SqliteCustomerRepository(driver);
    const remRepo = new SqliteReminderRepository(driver);

    const firstSite = await siteRepo.createSite({
      workDate: '2026-01-10',
      customerPrefix: 'Mr.',
      customerName: 'Ramesh Babu',
      location: 'Gobichettipalayam',
      contactNumber: '9842144444',
      billNumber: 'P4-001',
      paymentMode: 'GPay',
      billValuePaise: 300000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 8, breadth: 6, height: 5 }],
      nextDueCycle: '6_MONTH'
    });

    // Correct customer profile name & prefix
    await custRepo.updateCustomer({
      customerId: firstSite.customerId!,
      customerPrefix: 'Mrs.',
      customerName: 'Rameshwari Babu',
      primaryLocation: 'Gobichettipalayam',
      contactNumber: '9842155555'
    });

    // Idempotent reminder persistence prevents duplicate records on repeated upserts
    const summaryBefore = buildNextDueTrackingData({
      sites: await siteRepo.listAllActiveSites(),
      customers: await custRepo.listCustomers(),
      referenceDateIso: '2026-12-09'
    });
    const sixMonthBefore = summaryBefore.entries.find((e) => e.serviceCycle === '6_MONTH')!;
    expect(sixMonthBefore.customerDisplayName).toBe('Mrs. Rameshwari Babu');
    expect(sixMonthBefore.contactNumber).toBe('9842155555');
    expect(sixMonthBefore.nextDueDate).toBe('2026-07-10');

    await remRepo.upsertNextDueReminderState({
      dueEventKey: sixMonthBefore.dueEventKey,
      customerId: sixMonthBefore.customerId,
      siteId: sixMonthBefore.stableSiteId,
      serviceCycle: '6_MONTH',
      lastServiceDate: '2026-01-10',
      nextDueDate: '2026-07-10',
      reminderStatus: 'REMINDER_SENT'
    });
    await remRepo.upsertNextDueReminderState({
      dueEventKey: sixMonthBefore.dueEventKey,
      customerId: sixMonthBefore.customerId,
      siteId: sixMonthBefore.stableSiteId,
      serviceCycle: '6_MONTH',
      lastServiceDate: '2026-01-10',
      nextDueDate: '2026-07-10',
      reminderStatus: 'REMINDER_SENT'
    });

    const states = await remRepo.listNextDueReminderStates();
    expect(states).toHaveLength(1);
    expect(states[0].reminderStatus).toBe('REMINDER_SENT');

    // Completing a newer service for the same customer recalculates future due dates cleanly for only the selected cycle
    await siteRepo.createSite({
      customerId: firstSite.customerId,
      workDate: '2026-10-15',
      customerPrefix: 'Mrs.',
      customerName: 'Rameshwari Babu',
      location: 'Gobichettipalayam New Colony',
      contactNumber: '9842155555',
      billNumber: 'P4-002',
      paymentMode: 'Cash',
      billValuePaise: 320000,
      discountPaise: 0,
      tanks: [{ tankType: 'UG', length: 10, breadth: 6, height: 5 }],
      nextDueCycle: '1_YEAR'
    });

    const summaryAfterService = buildNextDueTrackingData({
      sites: await siteRepo.listAllActiveSites(),
      customers: await custRepo.listCustomers(),
      reminderStates: { [states[0].dueEventKey]: states[0] },
      referenceDateIso: '2026-12-09'
    });
    expect(summaryAfterService.totalCount).toBe(1);
    const recalc1Y = summaryAfterService.entries.find((e) => e.serviceCycle === '1_YEAR')!;
    expect(recalc1Y.lastCompletedServiceDate).toBe('2026-10-15');
    expect(recalc1Y.nextDueDate).toBe('2027-10-15');
    expect(recalc1Y.status).toBe('UPCOMING');
    expect(summaryAfterService.entries.find((e) => e.serviceCycle === '6_MONTH')).toBeUndefined();

    // Backup & Restore compatibility preserves next_due_reminder_states
    const backupRepo = new SqliteBackupRepository(driver);
    const exported = await backupRepo.exportCompleteDatabaseJson();
    expect(exported.recordCounts.next_due_reminder_states).toBe(1);

    const restored = await backupRepo.executeConfirmedRestore({
      rawJson: exported.jsonString,
      expectedSha256Hex: exported.sha256Hex,
      confirmationText: 'CONFIRM RESTORE'
    });
    expect(restored.restored).toBe(true);
    expect(restored.restoredCounts.next_due_reminder_states).toBe(1);

    const restoredStates = await remRepo.listNextDueReminderStates();
    expect(restoredStates).toHaveLength(1);
    expect(restoredStates[0].dueEventKey).toBe(sixMonthBefore.dueEventKey);

    // End-to-end StandaloneAppShell renders Next Due tab and navigates cleanly
    render(<StandaloneAppShell driverOverride={driver} />);
    await waitFor(() => {
      expect(screen.getByTestId('dashboard-tab-next-due')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('dashboard-tab-next-due'));
    const nextDuePanel = screen.getByTestId('next-due-panel');
    expect(nextDuePanel).toHaveTextContent('Mrs. Rameshwari Babu');
    expect(nextDuePanel).toHaveTextContent('15/10/2027');
    expect(nextDuePanel).not.toHaveTextContent('15/04/2027');
  });
});
