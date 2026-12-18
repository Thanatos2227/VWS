// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { ReportsScreen } from '../../src/components/reports/ReportsScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository, SqliteBackupRepository } from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';

describe('Task 35 & Phase 2 — Staff Attendance UI Removed Without Deleting Historical Records', () => {
  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('removes Staff details, Staff attendance, and Staff Monthly Salary from AccountsScreen UI while preserving Reports & historical totals', () => {
    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={[]}
        initialSelectedDate="2026-12-04"
      />
    );

    expect(screen.queryByTestId('staff-attendance-section')).toBeNull();
    expect(screen.queryByTestId('permanent-staff-section')).toBeNull();
    expect(screen.queryByTestId('temporary-staff-section')).toBeNull();
    expect(screen.queryByTestId('attendance-summary-section')).toBeNull();
    expect(screen.queryByText(/Staff Attendance/i)).toBeNull();
    expect(screen.queryByText(/Permanent Staff/i)).toBeNull();
    expect(screen.queryByText(/Temporary Staff/i)).toBeNull();

    // Staff Monthly Salary & Combined/Individual salary UI removed from Official Expenses
    expect(screen.queryByText(/Staff Monthly Salary/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Combined$/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Individual$/i })).toBeNull();

    // Consolidated tab also omits attendance & extra summary cards while keeping Daily Entry Staff Monthly Salary intact
    fireEvent.click(screen.getByRole('button', { name: /Consolidated/i }));
    expect(screen.queryByText(/Attendance Days Logged/i)).toBeNull();
    expect(screen.queryByText(/Total Staff Attendance Count/i)).toBeNull();
    expect(screen.queryByText(/Total Attendance Expense/i)).toBeNull();
    expect(screen.queryByText(/Total Staff Salary/i)).toBeNull();
    expect(screen.getByText('Official Expenses')).toBeInTheDocument();
    expect(screen.getByText('Personal Expenses')).toBeInTheDocument();

    cleanup();
    render(
      <ReportsScreen
        selectedYear={2026}
        sites={[]}
        allSites={[]}
        accounts={[]}
        customers={[]}
        invoices={[]}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );
    expect(screen.queryByText(/Attendance \(/i)).toBeNull();
    expect(screen.getByText(/Staff Salary/i)).toBeInTheDocument();
  });

  it('preserves historical SQLite staff attendance records & backup/restore even when editing unrelated expenses on that historical date', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const repo = new SqliteAccountsRepository(driver);

    await repo.saveDailyAccounts({
      entryDate: '2026-12-03',
      official: {
        customEntries: [{ id: 'off_fuel', categoryName: 'Diesel', amountPaise: 50000 }],
        staffAttendanceCount: 2,
        staffAttendanceExpensePaise: 90000,
        attendanceEntries: [
          { staffName: 'Murugan', staffType: 'PERMANENT', status: 'PRESENT' },
          { staffName: 'Karthik', staffType: 'PERMANENT', status: 'ABSENT' },
          { staffName: 'Dinesh', staffType: 'TEMPORARY', status: 'PRESENT' }
        ],
        staffSalaryMode: 'INDIVIDUAL',
        staffSalaryPaise: 1500000,
        salaryEntries: [{ id: 'sal_1', staffName: 'Murugan', amountPaise: 1500000 }]
      },
      personal: {
        customEntries: [{ id: 'pers_1', categoryName: 'Lunch', amountPaise: 20000 }]
      }
    });

    const accounts = await repo.listDailyAccountsForYear(2026);
    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={accounts}
        initialSelectedDate="2026-12-03"
      />
    );

    // Edit unrelated Personal expense and save through AccountsScreen UI
    fireEvent.change(screen.getByLabelText('Personal Amount 1'), { target: { value: '350' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Daily Accounts/i }));
    expect(await screen.findByText(/Saved successfully/i)).toBeInTheDocument();

    // Historical attendance rows & amounts in SQLite remain 100% preserved
    const afterUpdate = await repo.getDailyAccountForDate('2026-12-03');
    expect(afterUpdate).not.toBeNull();
    expect(afterUpdate!.official.staffAttendanceCount).toBe(2);
    expect(afterUpdate!.official.staffAttendanceExpensePaise).toBe(90000);
    expect(afterUpdate!.official.totalOfficialPaise).toBe(50000 + 90000 + 1500000);
    expect(afterUpdate!.official.attendanceEntries).toEqual([
      expect.objectContaining({ staffName: 'Murugan', staffType: 'PERMANENT', status: 'PRESENT' }),
      expect.objectContaining({ staffName: 'Karthik', staffType: 'PERMANENT', status: 'ABSENT' }),
      expect.objectContaining({ staffName: 'Dinesh', staffType: 'TEMPORARY', status: 'PRESENT' })
    ]);

    // Backup & Restore round-trip continues preserving historical staff tables
    const backupRepo = new SqliteBackupRepository(driver);
    const exported = await backupRepo.exportCompleteDatabaseJson();
    expect(exported.recordCounts.staff_members).toBe(3);
    expect(exported.recordCounts.staff_daily_attendance).toBe(3);

    const restored = await backupRepo.executeConfirmedRestore({
      rawJson: exported.jsonString,
      expectedSha256Hex: exported.sha256Hex,
      confirmationText: 'CONFIRM RESTORE'
    });
    expect(restored.restored).toBe(true);
    expect(restored.restoredCounts.staff_daily_attendance).toBe(3);

    await waitFor(async () => {
      const checkAfterRestore = await repo.getDailyAccountForDate('2026-12-03');
      expect(checkAfterRestore?.official.attendanceEntries).toHaveLength(3);
    });
  });
});
