// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import * as accountService from '../../src/services/accountService';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AccountsScreen — ₹479 Official Total, Failure State Preservation & Retry Idempotency', () => {
  it('computes ₹479.00 official total accurately, preserves entered inputs on failure, and reuses idempotencyKey on retry', async () => {
    const saveSpy = vi
      .spyOn(accountService, 'saveDailyAccounts')
      .mockRejectedValueOnce(new Error('Backend function unavailable or unexpected server error'))
      .mockResolvedValueOnce({
        entryDate: '2026-12-02',
        calendarYear: 2026,
        official: {
          refreshmentPaise: 1000,
          transportPaise: 500,
          sparesHOPaise: 5500,
          staffAttendanceCount: 1,
          staffAttendanceExpensePaise: 28000,
          staffSalaryPaise: 12900,
          totalOfficialPaise: 47900
        },
        personal: {
          transportPaise: 0,
          refreshmentPaise: 0,
          groceriesVegMilkPaise: 0,
          lunchDinnerPaise: 0,
          otherPaise: 0,
          totalPersonalPaise: 0
        },
        dailyGrandTotalPaise: 47900,
        revisionsCount: 0
      });

    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={[]}
        initialSelectedDate="2026-12-02"
      />
    );

    const spinInputs = screen.getAllByRole('spinbutton');
    // Official inputs: [0] Refreshment, [1] Transport/Fuel, [2] Spares/HO, [3] Attendance Count, [4] Attendance Expense, [5] Combined Salary
    fireEvent.change(spinInputs[0], { target: { value: '10' } });
    fireEvent.change(spinInputs[1], { target: { value: '5' } });
    fireEvent.change(spinInputs[2], { target: { value: '55' } });
    fireEvent.change(spinInputs[3], { target: { value: '1' } });
    fireEvent.change(spinInputs[4], { target: { value: '280' } });
    fireEvent.change(spinInputs[5], { target: { value: '129' } });

    expect(screen.getByText(/Total:\s*₹479\.00/i)).toBeInTheDocument();

    const saveBtn = screen.getByRole('button', { name: /Save Daily Accounts/i });
    fireEvent.click(saveBtn);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Backend function unavailable/i);

    // Confirm entered fields remain intact on error
    expect((spinInputs[0] as HTMLInputElement).value).toBe('10');
    expect((spinInputs[1] as HTMLInputElement).value).toBe('5');
    expect((spinInputs[2] as HTMLInputElement).value).toBe('55');
    expect((spinInputs[3] as HTMLInputElement).value).toBe('1');
    expect((spinInputs[4] as HTMLInputElement).value).toBe('280');
    expect((spinInputs[5] as HTMLInputElement).value).toBe('129');

    // Retry submit
    fireEvent.click(screen.getByRole('button', { name: /Save Daily Accounts/i }));

    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(2));
    const firstKey = saveSpy.mock.calls[0][5];
    const secondKey = saveSpy.mock.calls[1][5];
    expect(firstKey).toMatch(/^OP_IDEMP_ACCOUNTS_20261202_/);
    expect(secondKey).toBe(firstKey);
  });
});
