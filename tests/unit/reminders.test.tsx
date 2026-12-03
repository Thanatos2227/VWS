import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import {
  computeAnnualReminderDueInfo,
  buildActiveServiceReminders,
  resolveOriginalServiceDate,
  buildStableReminderId
} from '../../src/utils/reminders';
import {
  mergeReminderStateMaps,
  loadLocalReminderStates,
  saveLocalReminderStates
} from '../../src/services/reminderService';
import { AppLayout } from '../../src/components/layout/AppLayout';
import { NotificationPanel } from '../../src/components/notifications/NotificationPanel';
import { ServiceReminderPopup } from '../../src/components/notifications/ServiceReminderPopup';
import { SiteRecord, ServiceReminderItem } from '../../src/types/database';

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_default_1';
  return {
    id,
    sequenceNumber: 1,
    year: 2025,
    calendarYear: 2025,
    workDate: '2025-03-15',
    originalServiceDate: '2025-03-15',
    customerName: 'Sri Murugan Residency',
    location: 'Anna Nagar, Madurai',
    contactNumber: '9842101234',
    billNumber: 'VWS-101',
    paymentMode: 'Online',
    totalTanks: 1,
    tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 }],
    billValuePaise: 400000,
    discountPaise: 0,
    finalValuePaise: 400000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2025-03-15T10:00:00Z'),
    updatedAt: new Date('2025-03-15T10:00:00Z'),
    ...overrides
  };
}

describe('Annual Service Reminder Rule Engine', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('1. Site less than one year old generates NO reminder', () => {
    const site = makeSite({ workDate: '2026-03-15', originalServiceDate: '2026-03-15', year: 2026 });

    expect(computeAnnualReminderDueInfo('2026-03-15', new Date(2026, 2, 15))).toBeNull();
    expect(computeAnnualReminderDueInfo('2026-03-15', new Date(2027, 1, 28))).toBeNull();
    expect(buildActiveServiceReminders([site], {}, new Date(2026, 2, 20))).toHaveLength(0);
    expect(buildActiveServiceReminders([site], {}, new Date(2027, 1, 28))).toHaveLength(0);
  });

  it('2. Site reaching one-year anniversary (15 Mar 2025 -> Mar 2026) and annual recurrence (Mar 2027) generates reminder', () => {
    const site = makeSite({ workDate: '2025-03-15', originalServiceDate: '2025-03-15' });

    const mar2026 = buildActiveServiceReminders([site], {}, new Date(2026, 2, 15));
    expect(mar2026).toHaveLength(1);
    expect(mar2026[0].anniversaryYear).toBe(2026);
    expect(mar2026[0].anniversaryNumber).toBe(1);
    expect(mar2026[0].dueDate).toBe('2026-03-15');
    expect(mar2026[0].displayPeriodStart).toBe('2026-03-01');
    expect(mar2026[0].displayPeriodEnd).toBe('2026-03-31');

    const mar2027 = buildActiveServiceReminders([site], {}, new Date(2027, 2, 10));
    expect(mar2027).toHaveLength(1);
    expect(mar2027[0].anniversaryYear).toBe(2027);
    expect(mar2027[0].anniversaryNumber).toBe(2);
    expect(mar2027[0].dueDate).toBe('2027-03-15');
  });

  it('3 & 4. Reminder remains available throughout entire anniversary month even if opened before or days after exact date', () => {
    const site = makeSite({ workDate: '2025-03-15', originalServiceDate: '2025-03-15' });

    // Start of month (1 March 2026)
    expect(buildActiveServiceReminders([site], {}, new Date(2026, 2, 1))).toHaveLength(1);
    // Exact anniversary date (15 March 2026)
    expect(buildActiveServiceReminders([site], {}, new Date(2026, 2, 15))).toHaveLength(1);
    // Opened later in the month (28 March 2026 and 31 March 2026)
    expect(buildActiveServiceReminders([site], {}, new Date(2026, 2, 28))).toHaveLength(1);
    expect(buildActiveServiceReminders([site], {}, new Date(2026, 2, 31))).toHaveLength(1);
  });

  it('5. Next month (April 2026) previous month (March 2026) reminder is no longer active', () => {
    const site = makeSite({ workDate: '2025-03-15', originalServiceDate: '2025-03-15' });

    expect(buildActiveServiceReminders([site], {}, new Date(2026, 3, 1))).toHaveLength(0);
    expect(buildActiveServiceReminders([site], {}, new Date(2026, 3, 15))).toHaveLength(0);
  });

  it('6. Multiple eligible sites in same month all appear as separate reminders', () => {
    const siteA = makeSite({ id: 'site_a', customerName: 'Alpha Apartments', workDate: '2025-12-05', originalServiceDate: '2025-12-05' });
    const siteB = makeSite({ id: 'site_b', customerName: 'Beta Hospital', workDate: '2024-12-20', originalServiceDate: '2024-12-20' });
    const siteC = makeSite({ id: 'site_c', customerName: 'Gamma Not Due', workDate: '2025-11-10', originalServiceDate: '2025-11-10' });

    const reminders = buildActiveServiceReminders([siteA, siteB, siteC], {}, new Date(2026, 11, 1));
    expect(reminders).toHaveLength(2);
    expect(reminders.map((r) => r.customerName)).toEqual(['Alpha Apartments', 'Beta Hospital']);
    expect(reminders[0].anniversaryNumber).toBe(1);
    expect(reminders[1].anniversaryNumber).toBe(2);
  });

  it('7 & 8. Dismissed popup keeps reminder in bell, and stable ID + monotonic merge prevents duplicates across reloads & devices', () => {
    const site = makeSite({ id: 'site_stable_99', workDate: '2025-03-15', originalServiceDate: '2025-03-15' });
    const reminderId = buildStableReminderId('site_stable_99', 2026);

    // Device A dismisses popup without marking read
    const deviceAState = {
      [reminderId]: {
        reminderId,
        isRead: false,
        popupDismissed: true
      }
    };
    saveLocalReminderStates(deviceAState);

    // Simulated reload merging remote empty state + cached state
    const afterReload = mergeReminderStateMaps({}, loadLocalReminderStates());
    const remindersAfterDismiss = buildActiveServiceReminders([site], afterReload, new Date(2026, 2, 22));
    expect(remindersAfterDismiss).toHaveLength(1);
    expect(remindersAfterDismiss[0].popupDismissed).toBe(true);
    expect(remindersAfterDismiss[0].isRead).toBe(false);

    // Device B marks as read while Device A has popupDismissed=true -> monotonic merge keeps both true
    const deviceBRemote = {
      [reminderId]: {
        reminderId,
        isRead: true,
        popupDismissed: false
      }
    };
    const syncedState = mergeReminderStateMaps(deviceBRemote, afterReload);
    const remindersSynced = buildActiveServiceReminders([site], syncedState, new Date(2026, 2, 25));
    expect(remindersSynced).toHaveLength(1);
    expect(remindersSynced[0].isRead).toBe(true);
    expect(remindersSynced[0].popupDismissed).toBe(true);

    // Duplicate site entries with same originalRecordId never duplicate reminders
    const duplicateDoc = makeSite({ id: 'site_stable_99', originalRecordId: 'site_stable_99', workDate: '2025-03-15', originalServiceDate: '2025-03-15' });
    expect(buildActiveServiceReminders([site, duplicateDoc], syncedState, new Date(2026, 2, 25))).toHaveLength(1);
  });

  it('9. Handles leap-year (29 Feb 2024) and month-end (31 Jan / 31 Mar) dates without month rollover bugs', () => {
    const leapSite = makeSite({
      id: 'site_leap',
      workDate: '2024-02-29',
      originalServiceDate: '2024-02-29',
      year: 2024
    });

    // Non-leap year 2025: Feb has 28 days -> dueDate clamps to 2025-02-28 (stays in Feb, not Mar 1!)
    const feb2025 = buildActiveServiceReminders([leapSite], {}, new Date(2025, 1, 10));
    expect(feb2025).toHaveLength(1);
    expect(feb2025[0].dueDate).toBe('2025-02-28');
    expect(feb2025[0].displayPeriodEnd).toBe('2025-02-28');

    // March 2025 must NOT trigger Feb 29 reminder
    expect(buildActiveServiceReminders([leapSite], {}, new Date(2025, 2, 1))).toHaveLength(0);

    // Leap year 2028: Feb has 29 days -> dueDate is 2028-02-29
    const feb2028 = buildActiveServiceReminders([leapSite], {}, new Date(2028, 1, 15));
    expect(feb2028).toHaveLength(1);
    expect(feb2028[0].dueDate).toBe('2028-02-29');
    expect(feb2028[0].displayPeriodEnd).toBe('2028-02-29');

    // Month-end Jan 31 -> Jan 31 next year
    const janEndSite = makeSite({ id: 'site_jan31', workDate: '2025-01-31', originalServiceDate: '2025-01-31' });
    const jan2026 = buildActiveServiceReminders([janEndSite], {}, new Date(2026, 0, 31));
    expect(jan2026).toHaveLength(1);
    expect(jan2026[0].dueDate).toBe('2026-01-31');
  });

  it('10. Handles corrected versions (v1 -> v2) without overwriting original service date and excludes soft-deleted/superseded records', () => {
    // v1 superseded, v2 active where workDate was corrected to April, but originalServiceDate remains March
    const v1Superseded = makeSite({
      id: 'site_orig_1',
      originalRecordId: 'site_orig_1',
      version: 1,
      status: 'SUPERSEDED',
      isLatestValidVersion: false,
      workDate: '2025-03-15',
      originalServiceDate: '2025-03-15'
    });
    const v2Active = makeSite({
      id: 'site_corr_2',
      originalRecordId: 'site_orig_1',
      previousRecordId: 'site_orig_1',
      version: 2,
      status: 'ACTIVE',
      isLatestValidVersion: true,
      workDate: '2025-04-02',
      originalServiceDate: '2025-03-15',
      customerName: 'Corrected Customer Name'
    });
    const softDeletedSite = makeSite({
      id: 'site_deleted_1',
      originalRecordId: 'site_deleted_1',
      isDeleted: true,
      isLatestValidVersion: true,
      workDate: '2025-03-18',
      originalServiceDate: '2025-03-18'
    });

    // In March 2026: only v2Active triggers a single reminder using originalServiceDate 2025-03-15
    const marchReminders = buildActiveServiceReminders(
      [v1Superseded, v2Active, softDeletedSite],
      {},
      new Date(2026, 2, 10)
    );
    expect(marchReminders).toHaveLength(1);
    expect(marchReminders[0].siteId).toBe('site_corr_2');
    expect(marchReminders[0].stableSiteId).toBe('site_orig_1');
    expect(marchReminders[0].customerName).toBe('Corrected Customer Name');
    expect(marchReminders[0].originalServiceDate).toBe('2025-03-15');
    expect(marchReminders[0].reminderId).toBe('rem_site_orig_1_2026');

    // In April 2026: v2Active must NOT trigger again on corrected workDate
    expect(buildActiveServiceReminders([v1Superseded, v2Active, softDeletedSite], {}, new Date(2026, 3, 2))).toHaveLength(0);

    // Legacy v2 site without originalServiceDate resolves via lookup map
    const legacyV2 = makeSite({
      id: 'legacy_v2',
      originalRecordId: 'legacy_v1',
      version: 2,
      workDate: '2025-04-02',
      originalServiceDate: undefined
    });
    expect(resolveOriginalServiceDate(legacyV2, { legacy_v1: '2025-03-10' })).toBe('2025-03-10');
  });
});

describe('Notification Bell, Panel & Popup UI Components', () => {
  const sampleSite = makeSite({ id: 'site_ui_1', customerName: 'Kaveri Residency', location: 'KK Nagar, Madurai', contactNumber: '9876543210' });
  const sampleReminder: ServiceReminderItem = {
    reminderId: 'rem_site_ui_1_2026',
    stableSiteId: 'site_ui_1',
    siteId: 'site_ui_1',
    siteYear: 2025,
    customerName: 'Kaveri Residency',
    location: 'KK Nagar, Madurai',
    contactNumber: '9876543210',
    originalServiceDate: '2025-03-15',
    dueDate: '2026-03-15',
    anniversaryYear: 2026,
    anniversaryMonth: 3,
    anniversaryNumber: 1,
    displayPeriodStart: '2026-03-01',
    displayPeriodEnd: '2026-03-31',
    isRead: false,
    popupDismissed: false,
    site: sampleSite
  };

  it('renders notification bell next to hamburger menu with pending badge and unread indicator', () => {
    const onToggleNotificationPanel = vi.fn();

    render(
      <AppLayout
        activeTab="dashboard"
        onTabChange={vi.fn()}
        selectedYear={2026}
        onYearChange={vi.fn()}
        reminderCount={3}
        unreadReminderCount={2}
        isNotificationPanelOpen={false}
        onToggleNotificationPanel={onToggleNotificationPanel}
      >
        <div>Body</div>
      </AppLayout>
    );

    const bellBtn = screen.getByRole('button', { name: /Open service reminders/i });
    expect(bellBtn).toBeInTheDocument();
    expect(screen.getByTestId('notification-count-badge')).toHaveTextContent('3');
    expect(screen.getByTestId('notification-unread-dot')).toBeInTheDocument();

    fireEvent.click(bellBtn);
    expect(onToggleNotificationPanel).toHaveBeenCalledTimes(1);
  });

  it('renders NotificationPanel loading, error, empty, and reminder item states and supports navigation & mark read', () => {
    const onSelectReminder = vi.fn();
    const onMarkAsRead = vi.fn();
    const onMarkAllAsRead = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <NotificationPanel
        isOpen={true}
        onClose={onClose}
        reminders={[]}
        loading={true}
        error={null}
        onSelectReminder={onSelectReminder}
        onMarkAsRead={onMarkAsRead}
        onMarkAllAsRead={onMarkAllAsRead}
      />
    );
    expect(screen.getByText(/Checking annual service anniversaries/i)).toBeInTheDocument();

    rerender(
      <NotificationPanel
        isOpen={true}
        onClose={onClose}
        reminders={[]}
        loading={false}
        error="Permission denied"
        onSelectReminder={onSelectReminder}
        onMarkAsRead={onMarkAsRead}
        onMarkAllAsRead={onMarkAllAsRead}
      />
    );
    expect(screen.getByText('Permission denied')).toBeInTheDocument();

    rerender(
      <NotificationPanel
        isOpen={true}
        onClose={onClose}
        reminders={[]}
        loading={false}
        error={null}
        onSelectReminder={onSelectReminder}
        onMarkAsRead={onMarkAsRead}
        onMarkAllAsRead={onMarkAllAsRead}
      />
    );
    expect(screen.getByText(/No Annual Reminders This Month/i)).toBeInTheDocument();

    rerender(
      <NotificationPanel
        isOpen={true}
        onClose={onClose}
        reminders={[sampleReminder]}
        loading={false}
        error={null}
        onSelectReminder={onSelectReminder}
        onMarkAsRead={onMarkAsRead}
        onMarkAllAsRead={onMarkAllAsRead}
      />
    );

    const dialog = screen.getByRole('dialog', { name: /Annual Service Reminders/i });
    expect(within(dialog).getByText('Kaveri Residency')).toBeInTheDocument();
    expect(within(dialog).getByText('KK Nagar, Madurai')).toBeInTheDocument();
    expect(within(dialog).getByText('9876543210')).toBeInTheDocument();
    expect(within(dialog).getByText('15 Mar 2025')).toBeInTheDocument();
    expect(within(dialog).getByText('15 Mar 2026')).toBeInTheDocument();
    expect(within(dialog).getByText('Unread')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /Mark as Read/i }));
    expect(onMarkAsRead).toHaveBeenCalledWith(sampleReminder);
    expect(onSelectReminder).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByText('Kaveri Residency'));
    expect(onSelectReminder).toHaveBeenCalledWith(sampleReminder);
  });

  it('renders ServiceReminderPopup and keeps dismiss separate from marking read', () => {
    const onDismiss = vi.fn();
    const onMarkAsReadAndDismiss = vi.fn();
    const onViewInBellPanel = vi.fn();
    const onSelectReminder = vi.fn();

    render(
      <ServiceReminderPopup
        reminders={[sampleReminder]}
        onDismiss={onDismiss}
        onMarkAsReadAndDismiss={onMarkAsReadAndDismiss}
        onViewInBellPanel={onViewInBellPanel}
        onSelectReminder={onSelectReminder}
      />
    );

    const dialog = screen.getByRole('dialog', { name: /Annual Service Due Reminder/i });
    expect(within(dialog).getByText('Kaveri Residency')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onMarkAsReadAndDismiss).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: /Mark Read/i }));
    expect(onMarkAsReadAndDismiss).toHaveBeenCalledTimes(1);
  });
});
