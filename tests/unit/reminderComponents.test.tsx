import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SetReminderModal } from '../../src/components/reminders/SetReminderModal';
import { RemindersDashboardModal } from '../../src/components/reminders/RemindersDashboardModal';
import { AppLayout } from '../../src/components/layout/AppLayout';
import { BrandingProvider } from '../../src/context/BrandingContext';
import App from '../../src/App';
import { CustomerReminderRecord, SiteRecord } from '../../src/types/database';
import * as AuthContextModule from '../../src/context/AuthContext';
import * as siteServiceModule from '../../src/services/siteService';
import * as accountServiceModule from '../../src/services/accountService';
import * as reminderServiceModule from '../../src/services/reminderService';

vi.mock('../../src/services/siteService', async () => {
  const actual = await vi.importActual<typeof siteServiceModule>('../../src/services/siteService');
  return {
    ...actual,
    subscribeActiveSites: vi.fn((_yr, cb) => {
      cb([]);
      return () => {};
    }),
    subscribeRecycleBin: vi.fn((cb) => {
      cb([]);
      return () => {};
    }),
    createSiteEntry: vi.fn(),
    createSiteCorrection: vi.fn()
  };
});

vi.mock('../../src/services/accountService', async () => {
  const actual = await vi.importActual<typeof accountServiceModule>('../../src/services/accountService');
  return {
    ...actual,
    subscribeDailyAccountsForYear: vi.fn((_yr, cb) => {
      cb([]);
      return () => {};
    })
  };
});

describe('SetReminderModal', () => {
  const baseTarget = {
    sourceSiteId: 'site_1',
    sourceSiteOriginalId: 'site_1',
    customerName: 'Ravi',
    contactNumber: '9876543210',
    location: 'Anna Nagar, Madurai',
    serviceDate: '2026-12-02'
  };

  it('defaults to 30 days and calculates 2026-12-02 -> 2027-01-01', () => {
    render(
      <SetReminderModal
        isOpen={true}
        target={baseTarget}
        onSave={vi.fn()}
        onSkip={vi.fn()}
      />
    );

    expect(screen.getByText('Set Customer Reminder')).toBeInTheDocument();
    expect(screen.getByText('Ravi')).toBeInTheDocument();
    expect(screen.getByText('9876543210')).toBeInTheDocument();
    expect(screen.getByText('Anna Nagar, Madurai')).toBeInTheDocument();
    expect(screen.getByText(/Service: 2026-12-02/)).toBeInTheDocument();

    const dateInput = screen.getByLabelText(/Next Reminder Date/i) as HTMLInputElement;
    expect(dateInput.value).toBe('2027-01-01');
  });

  it('supports custom intervals and manual date adjustment before saving', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);

    render(
      <SetReminderModal
        isOpen={true}
        target={baseTarget}
        onSave={onSave}
        onSkip={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Custom interval/i }));
    const customInput = screen.getByLabelText(/Custom Interval \(Days\)/i) as HTMLInputElement;
    fireEvent.change(customInput, { target: { value: '20' } });

    const dateInput = screen.getByLabelText(/Next Reminder Date/i) as HTMLInputElement;
    expect(dateInput.value).toBe('2026-12-22');

    fireEvent.change(dateInput, { target: { value: '2026-12-28' } });
    expect(dateInput.value).toBe('2026-12-28');

    fireEvent.click(screen.getByRole('button', { name: /Save Reminder/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({
          customerName: 'Ravi',
          intervalDays: 20,
          nextReminderDate: '2026-12-28',
          isManualDate: true
        })
      );
    });
  });

  it('calls onSkip without saving when Skip for Now is clicked', () => {
    const onSave = vi.fn();
    const onSkip = vi.fn();

    render(
      <SetReminderModal
        isOpen={true}
        target={baseTarget}
        onSave={onSave}
        onSkip={onSkip}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Skip for Now/i }));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('RemindersDashboardModal & Notification Bell', () => {
  const buildReminder = (idx: number, overrides: Partial<CustomerReminderRecord> = {}): CustomerReminderRecord => ({
    id: `rem_${idx}`,
    customerKey: `customer_${idx}::98000000${String(idx).padStart(2, '0')}`,
    sourceSiteId: `site_${idx}`,
    sourceSiteOriginalId: `site_${idx}`,
    customerName: `Customer ${idx}`,
    contactNumber: `98000000${String(idx).padStart(2, '0')}`,
    location: `Ward ${idx}, Madurai`,
    serviceDate: '2026-11-01',
    intervalDays: 30,
    nextReminderDate: '2026-12-10',
    isManualDate: false,
    status: 'ACTIVE',
    cycleNumber: 1,
    createdAt: '2026-11-01',
    updatedAt: '2026-11-01',
    ...overrides
  });

  it('displays notification bell badge for overdue + due-today count and hides when 0', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      currentUser: { email: 'vetriwatersolution@gmail.com' } as any,
      isOwner: true,
      loading: false,
      unauthorizedAttemptEmail: null,
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      clearUnauthorizedState: vi.fn()
    });

    const { rerender } = render(
      <BrandingProvider>
        <AppLayout
          activeTab="dashboard"
          onTabChange={vi.fn()}
          selectedYear={2026}
          onYearChange={vi.fn()}
          reminderAlertCount={3}
          onOpenReminders={vi.fn()}
        >
          <div>Body</div>
        </AppLayout>
      </BrandingProvider>
    );

    expect(screen.getByTestId('notification-bell-badge')).toHaveTextContent('3');

    rerender(
      <BrandingProvider>
        <AppLayout
          activeTab="dashboard"
          onTabChange={vi.fn()}
          selectedYear={2026}
          onYearChange={vi.fn()}
          reminderAlertCount={0}
          onOpenReminders={vi.fn()}
        >
          <div>Body</div>
        </AppLayout>
      </BrandingProvider>
    );

    expect(screen.queryByTestId('notification-bell-badge')).not.toBeInTheDocument();
  });

  it('opens the menu from the header and closes it from the backdrop', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      currentUser: { email: 'vetriwatersolution@gmail.com' } as any,
      isOwner: true,
      loading: false,
      unauthorizedAttemptEmail: null,
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      clearUnauthorizedState: vi.fn()
    });

    const { container } = render(
      <BrandingProvider>
        <AppLayout
          activeTab="dashboard"
          onTabChange={vi.fn()}
          selectedYear={2026}
          onYearChange={vi.fn()}
        >
          <div>Body</div>
        </AppLayout>
      </BrandingProvider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }));
    expect(container.querySelector('#app-menu-drawer')).toHaveAttribute('aria-hidden', 'false');
    expect(screen.getByRole('navigation', { name: 'Application navigation' })).toBeInTheDocument();

    fireEvent.click(container.querySelector('#app-menu-drawer')!);
    expect(container.querySelector('#app-menu-drawer')).toHaveAttribute('aria-hidden', 'true');
  });

  it('renders at least 15 actual reminder records in a scrollable list without auto-completing', () => {
    const reminders: CustomerReminderRecord[] = Array.from({ length: 18 }, (_, i) => {
      const idx = i + 1;
      const nextDate = idx <= 3 ? '2026-12-01' : idx <= 5 ? '2026-12-02' : `2026-12-${String(idx).padStart(2, '0')}`;
      return buildReminder(idx, {
        nextReminderDate: nextDate,
        status: idx === 18 ? 'COMPLETED' : 'ACTIVE'
      });
    });

    const onCompleteReminder = vi.fn().mockResolvedValue(undefined);

    render(
      <RemindersDashboardModal
        isOpen={true}
        onClose={vi.fn()}
        reminders={reminders}
        sites={[]}
        defaultIntervalDays={30}
        referenceDate="2026-12-02"
        onSaveDefaultInterval={vi.fn()}
        onCompleteReminder={onCompleteReminder}
        onEditReminder={vi.fn()}
        onStartNewService={vi.fn()}
        onConfigureSiteReminder={vi.fn()}
      />
    );

    const cards = screen.getAllByTestId('reminder-card');
    expect(cards).toHaveLength(18);
    expect(screen.getByTestId('reminders-scroll-list')).toHaveClass('overflow-y-auto');
    expect(onCompleteReminder).not.toHaveBeenCalled();

    // Filter by Overdue
    fireEvent.click(screen.getByRole('button', { name: /Overdue/i }));
    expect(screen.getAllByTestId('reminder-card')).toHaveLength(3);

    // Search by phone
    fireEvent.click(screen.getByRole('button', { name: /All Reminders/i }));
    const searchInput = screen.getByPlaceholderText(/Search by customer name, mobile number, or location/i);
    fireEvent.change(searchInput, { target: { value: '9800000014' } });
    expect(screen.getAllByTestId('reminder-card')).toHaveLength(1);
    expect(screen.getByText('Customer 14')).toBeInTheDocument();
  });

  it('displays empty state when no reminders exist and preserves existing reminder dates when default settings change', async () => {
    const onSaveDefaultInterval = vi.fn().mockResolvedValue(undefined);
    const existingReminder = buildReminder(1, {
      customerName: 'Existing Client',
      nextReminderDate: '2027-01-15',
      intervalDays: 45
    });

    const { rerender } = render(
      <RemindersDashboardModal
        isOpen={true}
        onClose={vi.fn()}
        reminders={[]}
        sites={[]}
        defaultIntervalDays={30}
        referenceDate="2026-12-02"
        onSaveDefaultInterval={onSaveDefaultInterval}
        onCompleteReminder={vi.fn()}
        onEditReminder={vi.fn()}
        onStartNewService={vi.fn()}
        onConfigureSiteReminder={vi.fn()}
      />
    );

    expect(screen.getByText(/No customer reminders yet/i)).toBeInTheDocument();

    rerender(
      <RemindersDashboardModal
        isOpen={true}
        onClose={vi.fn()}
        reminders={[existingReminder]}
        sites={[]}
        defaultIntervalDays={30}
        referenceDate="2026-12-02"
        onSaveDefaultInterval={onSaveDefaultInterval}
        onCompleteReminder={vi.fn()}
        onEditReminder={vi.fn()}
        onStartNewService={vi.fn()}
        onConfigureSiteReminder={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Reminder Settings/i }));
    const intervalInput = screen.getByLabelText(/Default Days:/i) as HTMLInputElement;
    fireEvent.change(intervalInput, { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Default Interval/i }));

    await waitFor(() => {
      expect(onSaveDefaultInterval).toHaveBeenCalledWith(60);
    });

    expect(screen.getByText('2027-01-15')).toBeInTheDocument();
    expect(screen.getByText('45 days')).toBeInTheDocument();
  });
});

describe('App End-to-End Reminder Trigger & Persistence Flows', () => {
  let reminderSubscriber: ((items: CustomerReminderRecord[]) => void) | null = null;
  let sitesSubscriber: ((items: SiteRecord[]) => void) | null = null;

  beforeEach(() => {
    vi.clearAllMocks();
    reminderSubscriber = null;
    sitesSubscriber = null;

    vi.spyOn(AuthContextModule, 'AuthProvider').mockImplementation(({ children }) => <>{children}</>);
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      currentUser: { email: 'vetriwatersolution@gmail.com' } as any,
      isOwner: true,
      loading: false,
      unauthorizedAttemptEmail: null,
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      clearUnauthorizedState: vi.fn()
    });

    vi.mocked(siteServiceModule.subscribeActiveSites).mockImplementation((_yr, cb) => {
      sitesSubscriber = cb;
      cb([]);
      return () => {};
    });

    vi.spyOn(reminderServiceModule, 'subscribeCustomerReminders').mockImplementation((cb) => {
      reminderSubscriber = cb;
      cb([]);
      return () => {};
    });

    vi.spyOn(reminderServiceModule, 'subscribeReminderSettings').mockImplementation((cb) => {
      cb({ id: 'default', defaultIntervalDays: 30, updatedAt: '' });
      return () => {};
    });
  });

  it('automatically opens Set Customer Reminder popup after adding a NEW site, but NOT when editing', async () => {
    const savedSite: SiteRecord = {
      id: 'site_new_1',
      sequenceNumber: 1,
      year: 2026,
      calendarYear: 2026,
      workDate: '2026-12-02',
      customerName: 'Ravi',
      location: 'Anna Nagar',
      contactNumber: '9876543210',
      billNumber: 'VWS-101',
      paymentMode: 'Cash',
      totalTanks: 1,
      tanks: [{ tankType: 'OHT', length: 5, breadth: 4, height: 4, capacityLitres: 2265 }],
      billValuePaise: 300000,
      discountPaise: 0,
      finalValuePaise: 300000,
      version: 1,
      originalRecordId: 'site_new_1',
      status: 'ACTIVE',
      isLatestValidVersion: true,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    vi.mocked(siteServiceModule.createSiteEntry).mockResolvedValue(savedSite);
    vi.mocked(siteServiceModule.createSiteCorrection).mockResolvedValue({ ...savedSite, id: 'site_v2', version: 2 });
    const saveReminderSpy = vi
      .spyOn(reminderServiceModule, 'saveCustomerReminder')
      .mockResolvedValue({
        id: 'rem_1',
        customerKey: 'ravi::9876543210',
        sourceSiteId: 'site_new_1',
        sourceSiteOriginalId: 'site_new_1',
        customerName: 'Ravi',
        contactNumber: '9876543210',
        location: 'Anna Nagar',
        serviceDate: '2026-12-02',
        intervalDays: 30,
        nextReminderDate: '2027-01-01',
        isManualDate: false,
        status: 'ACTIVE',
        cycleNumber: 1,
        createdAt: '2026-12-02',
        updatedAt: '2026-12-02'
      });

    render(<App />);

    // Open New Site Entry modal
    fireEvent.click(screen.getByRole('button', { name: /\+ New Site Entry/i }));

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Ramesh Kumar/i), { target: { value: 'Ravi' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Anna Nagar, Madurai/i), { target: { value: 'Anna Nagar' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. 9842100000/i), { target: { value: '9876543210' } });
    fireEvent.change(screen.getByPlaceholderText(/^e\.g\. 10$/i), { target: { value: '5' } });
    fireEvent.change(screen.getByPlaceholderText(/^e\.g\. 8$/i), { target: { value: '4' } });
    fireEvent.change(screen.getByPlaceholderText(/^e\.g\. 6$/i), { target: { value: '4' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. 3500/i), { target: { value: '3000' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. 1042 or VWS-502/i), { target: { value: 'VWS-101' } });
    fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));

    await waitFor(() => {
      expect(screen.getByText('Set Customer Reminder')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Reminder/i }));

    await waitFor(() => {
      expect(saveReminderSpy).toHaveBeenCalledTimes(1);
    });

    // Simulate Firestore snapshot pushing persisted reminder into App (as on refresh / re-login)
    sitesSubscriber?.([savedSite]);
    reminderSubscriber?.([
      {
        id: 'rem_1',
        customerKey: 'ravi::9876543210',
        sourceSiteId: 'site_new_1',
        sourceSiteOriginalId: 'site_new_1',
        customerName: 'Ravi',
        contactNumber: '9876543210',
        location: 'Anna Nagar',
        serviceDate: '2026-12-02',
        intervalDays: 30,
        nextReminderDate: reminderServiceModule.getLocalDateString(),
        isManualDate: false,
        status: 'ACTIVE',
        cycleNumber: 1,
        createdAt: '2026-12-02',
        updatedAt: '2026-12-02'
      }
    ]);

    await waitFor(() => {
      expect(screen.getByTestId('notification-bell-badge')).toHaveTextContent('1');
    });

    // Edit existing customer site -> should NOT auto-open Set Customer Reminder
    fireEvent.click(screen.getAllByRole('button', { name: /Site Details/i })[0]);
    fireEvent.click(screen.getByTitle(/Correct \/ Edit Entry/i));
    fireEvent.click(screen.getByRole('button', { name: /Commit Correction/i }));

    await waitFor(() => {
      expect(siteServiceModule.createSiteCorrection).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText('Set Customer Reminder')).not.toBeInTheDocument();
  });
});
