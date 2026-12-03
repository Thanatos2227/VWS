
import { describe, it, expect, vi } from 'vitest';
<<<<<<< HEAD
import { render, screen, fireEvent, within } from '@testing-library/react';
import { AppLayout } from '../../src/components/layout/AppLayout';
=======
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { OwnerAuthGuard } from '../../src/components/auth/OwnerAuthGuard';
import { BrandingProvider } from '../../src/context/BrandingContext';
>>>>>>> origin/master
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { SiteEntryModal } from '../../src/components/sites/SiteEntryModal';
import { SiteRecord, DailyAccountsRecord } from '../../src/types/database';
import { formatIndianRupees } from '../../src/utils/money';

<<<<<<< HEAD
=======
const renderOwnerAuthGuard = (children: ReactNode) => render(
  <BrandingProvider>
    <OwnerAuthGuard>{children}</OwnerAuthGuard>
  </BrandingProvider>
);

describe('OwnerAuthGuard (SCR-01 & DOC-006 §2)', () => {
  it('renders loading indicator while authentication is verifying', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      currentUser: null,
      isOwner: false,
      loading: true,
      unauthorizedAttemptEmail: null,
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      clearUnauthorizedState: vi.fn()
    });

    renderOwnerAuthGuard(<div>Protected App Content</div>);

    expect(screen.getByText(/Verifying owner credentials/i)).toBeInTheDocument();
    expect(screen.queryByText(/Protected App Content/i)).not.toBeInTheDocument();
  });

  it('strictly displays Unauthorized Access alert when a non-owner logs in', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      currentUser: null,
      isOwner: false,
      loading: false,
      unauthorizedAttemptEmail: 'intruder@gmail.com',
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      clearUnauthorizedState: vi.fn()
    });

    renderOwnerAuthGuard(<div>Protected App Content</div>);

    expect(screen.getByText(/Unauthorized Access/i)).toBeInTheDocument();
    expect(screen.getByText(/intruder@gmail.com/i)).toBeInTheDocument();
    expect(screen.getByText(/Single-Owner Security Policy/i)).toBeInTheDocument();
    expect(screen.queryByText(/Protected App Content/i)).not.toBeInTheDocument();
  });

  it('renders sign-in screen when unauthenticated', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      currentUser: null,
      isOwner: false,
      loading: false,
      unauthorizedAttemptEmail: null,
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      clearUnauthorizedState: vi.fn()
    });

    renderOwnerAuthGuard(<div>Protected App Content</div>);

    expect(screen.getByText(/Sign in with Google/i)).toBeInTheDocument();
    expect(screen.getByText(/vetriwatersolution@gmail.com/i)).toBeInTheDocument();
    expect(screen.queryByText(/Protected App Content/i)).not.toBeInTheDocument();
  });

  it('renders protected app content when authenticated as authorized owner', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      currentUser: { email: 'vetriwatersolution@gmail.com' } as any,
      isOwner: true,
      loading: false,
      unauthorizedAttemptEmail: null,
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      clearUnauthorizedState: vi.fn()
    });

    renderOwnerAuthGuard(<div>Protected Owner Dashboard</div>);

    expect(screen.getByText(/Protected Owner Dashboard/i)).toBeInTheDocument();
  });

  it('renders unauthorized access screen when attempted by previous owner email vetriwatersolutions@gmail.com', () => {
    vi.spyOn(AuthContextModule, 'useAuth').mockReturnValue({
      currentUser: null,
      isOwner: false,
      loading: false,
      unauthorizedAttemptEmail: 'vetriwatersolutions@gmail.com',
      signInWithGoogle: vi.fn(),
      signOut: vi.fn(),
      clearUnauthorizedState: vi.fn()
    });

    renderOwnerAuthGuard(<div>Protected Owner Dashboard</div>);

    expect(screen.getByText(/Unauthorized Access/i)).toBeInTheDocument();
    expect(screen.getByText(/vetriwatersolutions@gmail.com/i)).toBeInTheDocument();
    expect(screen.getByText(/Access requires sign-in with/i)).toBeInTheDocument();
    expect(screen.queryByText(/Protected Owner Dashboard/i)).not.toBeInTheDocument();
  });
});

>>>>>>> origin/master
describe('SiteEntryModal Form (SCR-04, DEC-08, DEC-10, DEC-11, DEC-25)', () => {
  it('enforces strict OHT/UG selection without custom tank type inputs (DEC-25)', () => {
    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    const ohtBtn = screen.getByRole('button', { name: /OHT \(Overhead\)/i });
    const ugBtn = screen.getByRole('button', { name: /UG \(Underground\)/i });
    expect(ohtBtn).toBeInTheDocument();
    expect(ugBtn).toBeInTheDocument();

    expect(screen.queryByPlaceholderText(/custom tank/i)).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText(/other/i)).not.toBeInTheDocument();
  });

  it('provides explicit Cash and Online payment buttons (DEC-11)', () => {
    render(
      <SiteEntryModal
        isOpen={true}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />
    );

    const cashBtn = screen.getByRole('button', { name: /^Cash$/i });
    const onlineBtn = screen.getByRole('button', { name: /^Online/i });
    expect(cashBtn).toBeInTheDocument();
    expect(onlineBtn).toBeInTheDocument();
  });

<<<<<<< HEAD
  it('preserves entered form data on save failure, shows sanitized error, and reuses idempotencyKey on retry', async () => {
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new Error('Backend function unavailable or unexpected server error'))
      .mockResolvedValueOnce(undefined);
    const onClose = vi.fn();

    render(
=======
  it('ignores repeated submits while a site entry is already saving', async () => {
    let finishSubmit!: () => void;
    const onSubmit = vi.fn(() => new Promise<void>((resolve) => {
      finishSubmit = resolve;
    }));
    const onClose = vi.fn();
    const { container } = render(
>>>>>>> origin/master
      <SiteEntryModal
        isOpen={true}
        onClose={onClose}
        onSubmit={onSubmit}
      />
    );

<<<<<<< HEAD
    fireEvent.change(screen.getByPlaceholderText(/Ramesh Kumar/i), { target: { value: 'Retry Customer' } });
    fireEvent.change(screen.getByPlaceholderText(/Anna Nagar/i), { target: { value: 'Tirupur' } });
    fireEvent.change(screen.getByPlaceholderText(/9842100000/i), { target: { value: '9842101234' } });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. 1042/i), { target: { value: 'BILL-777' } });

    const numberInputs = screen.getAllByRole('spinbutton');
    // Tank L, B, H, Gross Bill Value
    fireEvent.change(numberInputs[0], { target: { value: '10' } });
    fireEvent.change(numberInputs[1], { target: { value: '8' } });
    fireEvent.change(numberInputs[2], { target: { value: '6' } });
    fireEvent.change(numberInputs[3], { target: { value: '3000' } });

    fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Backend function unavailable or unexpected server error/i);
    expect(onClose).not.toHaveBeenCalled();
    // Entered data must still be preserved in the form
    expect((screen.getByPlaceholderText(/Ramesh Kumar/i) as HTMLInputElement).value).toBe('Retry Customer');
    expect((screen.getByPlaceholderText(/e\.g\. 1042/i) as HTMLInputElement).value).toBe('BILL-777');

    // Retry submit
    fireEvent.click(screen.getByRole('button', { name: /Save Site Entry/i }));

    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    const firstKey = onSubmit.mock.calls[0][0].idempotencyKey;
    const secondKey = onSubmit.mock.calls[1][0].idempotencyKey;
    expect(firstKey).toMatch(/^OP_IDEMP_SITE_CREATE_BILL-777_/);
    expect(secondKey).toBe(firstKey);
=======
    fireEvent.change(screen.getByPlaceholderText('e.g. Ramesh Kumar'), {
      target: { value: 'Ramesh Kumar' }
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. Anna Nagar, Madurai'), {
      target: { value: 'Anna Nagar, Madurai' }
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. 9842100000'), {
      target: { value: '9842100000' }
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. 10'), {
      target: { value: '10' }
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. 8'), {
      target: { value: '8' }
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. 6'), {
      target: { value: '6' }
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. 3500'), {
      target: { value: '3500' }
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. 1042 or VWS-502'), {
      target: { value: 'VWS-502' }
    });
    fireEvent.click(screen.getByRole('button', { name: /^Cash$/i }));

    const form = container.querySelector('form');
    expect(form).not.toBeNull();
    fireEvent.submit(form!);
    fireEvent.submit(form!);

    expect(onSubmit).toHaveBeenCalledTimes(1);
    finishSubmit();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
>>>>>>> origin/master
  });
});

describe('DashboardScreen (SCR-02)', () => {
  const baseSiteV1: SiteRecord = {
    id: 's1_v1',
    sequenceNumber: 1,
    year: 2026,
    workDate: '2026-03-01',
    customerName: 'Customer A',
    location: 'Location A',
    contactNumber: '9999999999',
    billNumber: '100',
    paymentMode: 'Cash',
    totalTanks: 1,
    tanks: [{ tankType: 'OHT', length: 10, breadth: 10, height: 10, capacityLitres: 28317 }],
    billValuePaise: 500000,
    discountPaise: 0,
    finalValuePaise: 500000,
    version: 1,
    originalRecordId: 's1_v1',
    status: 'SUPERSEDED',
    isLatestValidVersion: false,
    isDeleted: false,
    createdAt: new Date(),
    updatedAt: new Date()
  };

  const baseSiteV2: SiteRecord = {
    ...baseSiteV1,
    id: 's1_v2',
    billValuePaise: 400000,
    discountPaise: 50000,
    finalValuePaise: 350000,
    version: 2,
    previousRecordId: 's1_v1',
    status: 'ACTIVE',
    isLatestValidVersion: true
  };

  const deletedSite: SiteRecord = {
    ...baseSiteV1,
    id: 's2_del',
    originalRecordId: 's2_del',
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: true,
    finalValuePaise: 900000
  };

  const sampleAccountDay1: DailyAccountsRecord = {
    entryDate: '2026-03-01',
    calendarYear: 2026,
    official: {
      refreshmentPaise: 10000, // ₹100
      transportPaise: 20000,   // ₹200
      sparesHOPaise: 0,
      staffAttendanceCount: 3, // headcount must NEVER be treated as money
      staffAttendanceExpensePaise: 30000, // ₹300
      staffSalaryPaise: 50000, // ₹500 (already equals sum of salaryEntries below)
      salaryEntries: [
        { type: 'INDIVIDUAL', staffName: 'Worker 1', amountPaise: 25000 },
        { type: 'INDIVIDUAL', staffName: 'Worker 2', amountPaise: 25000 }
      ],
      totalOfficialPaise: 110000 // ₹1,100
    },
    personal: {
      transportPaise: 5000, // ₹50
      refreshmentPaise: 0,
      groceriesVegMilkPaise: 15000, // ₹150
      lunchDinnerPaise: 20000, // ₹200
      otherPaise: 0,
      totalPersonalPaise: 40000 // ₹400
    },
    dailyGrandTotalPaise: 150000, // ₹1,500
    revisionsCount: 1,
    isDeleted: false
  };

  const deletedAccountDay: DailyAccountsRecord = {
    ...sampleAccountDay1,
    entryDate: '2026-03-02',
    official: { ...sampleAccountDay1.official, totalOfficialPaise: 800000 },
    personal: { ...sampleAccountDay1.personal, totalPersonalPaise: 200000 },
    dailyGrandTotalPaise: 1000000,
    isDeleted: true
  };

  it('displays ONLY Income, Expense, and Balance cards and removes all six legacy cards', () => {
    render(
      <DashboardScreen
        selectedYear={2026}
        sites={[baseSiteV1, baseSiteV2, deletedSite]}
        accounts={[sampleAccountDay1, deletedAccountDay]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onDownloadExcel={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    const summary = screen.getByTestId('dashboard-financial-summary');
    expect(summary.children).toHaveLength(3);

    expect(screen.getByTestId('summary-card-income')).toBeInTheDocument();
    expect(screen.getByTestId('summary-card-expense')).toBeInTheDocument();
    expect(screen.getByTestId('summary-card-balance')).toBeInTheDocument();

    // Ensure Financial Summary grid strictly shows Income, Expense, and Balance
    for (const removedTitle of [
      'Total Sites',
      'Gross Billing',
      'Discounts',
      'Net Billing',
      'Official Expenses',
      'Net Margin'
    ]) {
      expect(within(summary).queryByText(removedTitle)).toBeNull();
    }
    expect(screen.getByTestId('dashboard-operational-metrics')).toBeInTheDocument();

    // Income = ₹3,500.00 (excludes superseded s1_v1 & deleted s2_del)
    expect(
      within(screen.getByTestId('summary-card-income')).getByText(formatIndianRupees(3500))
    ).toBeInTheDocument();

    // Expense = Official (₹1,100) + Personal (₹400) = ₹1,500.00 (excludes deletedAccountDay, no double-count of salary/attendance)
    expect(
      within(screen.getByTestId('summary-card-expense')).getByText(formatIndianRupees(1500))
    ).toBeInTheDocument();

    // Balance = ₹3,500 - ₹1,500 = ₹2,000.00
    expect(
      within(screen.getByTestId('summary-card-balance')).getByText(formatIndianRupees(2000))
    ).toBeInTheDocument();
  });

  it('displays negative balance accurately when expenses exceed income and updates when records change', () => {
    const highExpenseDay: DailyAccountsRecord = {
      ...sampleAccountDay1,
      entryDate: '2026-04-01',
      official: {
        ...sampleAccountDay1.official,
        totalOfficialPaise: undefined as unknown as number,
        staffSalaryPaise: 300000 // ₹3,000
      },
      personal: {
        ...sampleAccountDay1.personal,
        totalPersonalPaise: undefined as unknown as number
      }
    };

    const { rerender } = render(
      <DashboardScreen
        selectedYear={2026}
        sites={[baseSiteV2]} // ₹3,500 income
        accounts={[sampleAccountDay1, highExpenseDay]} // ₹1,500 + (₹100+₹200+₹300+₹3000 + ₹400 = ₹4,000) = ₹5,500 expense
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onDownloadExcel={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    expect(
      within(screen.getByTestId('summary-card-income')).getByText(formatIndianRupees(3500))
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('summary-card-expense')).getByText(formatIndianRupees(5500))
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('summary-card-balance')).getByText(formatIndianRupees(-2000))
    ).toBeInTheDocument();

    // Simulate restoring deletedSite (+₹9,000.00 income) -> Income ₹12,500, Balance +₹7,000
    rerender(
      <DashboardScreen
        selectedYear={2026}
        sites={[baseSiteV2, { ...deletedSite, isDeleted: false, status: 'ACTIVE' }]}
        accounts={[sampleAccountDay1, highExpenseDay]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onDownloadExcel={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    expect(
      within(screen.getByTestId('summary-card-income')).getByText(formatIndianRupees(12500))
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('summary-card-balance')).getByText(formatIndianRupees(7000))
    ).toBeInTheDocument();
  });
});

describe('AppLayout Responsive Header & Hamburger Navigation', () => {
  it('renders VWS logo, business name, and single hamburger menu button without header utility icons or bottom nav', () => {
    const { container } = render(
      <AppLayout
        activeTab="dashboard"
        onTabChange={vi.fn()}
        selectedYear={2026}
        onYearChange={vi.fn()}
      >
        <div>Dashboard Body</div>
      </AppLayout>
    );

    const header = container.querySelector('header');
    expect(header).toBeInTheDocument();
    expect(within(header!).getByText('VWS')).toBeInTheDocument();
    expect(within(header!).getByText(/Vetri Water Solutions/i)).toBeInTheDocument();
    expect(within(header!).getByRole('button', { name: /Open navigation menu/i })).toBeInTheDocument();

    expect(within(header!).queryByRole('combobox')).not.toBeInTheDocument();
    expect(within(header!).queryByTitle('Sign Out')).not.toBeInTheDocument();
    expect(within(header!).queryByText(/Online|Offline Cache/i)).not.toBeInTheDocument();

    expect(container.querySelector('nav.fixed.bottom-0')).not.toBeInTheDocument();
  });

  it('opens accessible hamburger menu with navigation destinations and functions and closes cleanly', async () => {
    const onTabChange = vi.fn();
    const onYearChange = vi.fn();

    render(
      <AppLayout
        activeTab="dashboard"
        onTabChange={onTabChange}
        selectedYear={2026}
        onYearChange={onYearChange}
      >
        <div>Dashboard Body</div>
      </AppLayout>
    );

    const menuBtn = screen.getByRole('button', { name: /Open navigation menu/i });
    fireEvent.click(menuBtn);

    const drawer = screen.getByRole('dialog', { name: /VWS Navigation Menu/i });
    expect(drawer).toBeInTheDocument();

    expect(within(drawer).getByRole('button', { name: 'Dashboard' })).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Site Details' })).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Accounts' })).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Backup' })).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: 'Trash' })).toBeInTheDocument();
    expect(within(drawer).getByText('Calendar Year')).toBeInTheDocument();
    expect(within(drawer).getByText('Connection Status')).toBeInTheDocument();
    expect(within(drawer).getByText('Profile')).toBeInTheDocument();
    expect(within(drawer).getByText('Offline Android Storage')).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', { name: '2025' }));
    expect(onYearChange).toHaveBeenCalledWith(2025);

    fireEvent.click(within(drawer).getByRole('button', { name: 'Site Details' }));
    expect(onTabChange).toHaveBeenCalledWith('sites');
    expect(screen.queryByRole('dialog', { name: /VWS Navigation Menu/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Open navigation menu/i }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /VWS Navigation Menu/i })).not.toBeInTheDocument();
  });
});
