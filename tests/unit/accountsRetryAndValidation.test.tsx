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

    const addOfficialBtn = screen.getByTestId('add-official-expense');
    fireEvent.click(addOfficialBtn);
    fireEvent.click(addOfficialBtn);
    fireEvent.click(addOfficialBtn);
    fireEvent.click(addOfficialBtn);

    fireEvent.change(screen.getByLabelText('Official Category Name 1'), { target: { value: 'Refreshment' } });
    fireEvent.change(screen.getByLabelText('Official Amount 1'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Official Category Name 2'), { target: { value: 'Transport' } });
    fireEvent.change(screen.getByLabelText('Official Amount 2'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Official Category Name 3'), { target: { value: 'Pump Spares' } });
    fireEvent.change(screen.getByLabelText('Official Amount 3'), { target: { value: '55' } });
    fireEvent.change(screen.getByLabelText('Official Category Name 4'), { target: { value: 'Consumables' } });
    fireEvent.change(screen.getByLabelText('Official Amount 4'), { target: { value: '409' } });

    expect(screen.getByText(/Total:\s*₹479\.00/i)).toBeInTheDocument();

    const saveBtn = screen.getByRole('button', { name: /Save Daily Accounts/i });
    fireEvent.click(saveBtn);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Backend function unavailable/i);

    // Confirm entered fields remain intact on error
    expect((screen.getByLabelText('Official Category Name 1') as HTMLInputElement).value).toBe('Refreshment');
    expect((screen.getByLabelText('Official Amount 1') as HTMLInputElement).value).toBe('10');
    expect((screen.getByLabelText('Official Amount 2') as HTMLInputElement).value).toBe('5');
    expect((screen.getByLabelText('Official Amount 3') as HTMLInputElement).value).toBe('55');
    expect((screen.getByLabelText('Official Amount 4') as HTMLInputElement).value).toBe('409');

    // Retry submit
    fireEvent.click(screen.getByRole('button', { name: /Save Daily Accounts/i }));

    await waitFor(() => expect(saveSpy).toHaveBeenCalledTimes(2));
    const firstKey = saveSpy.mock.calls[0][5];
    const secondKey = saveSpy.mock.calls[1][5];
    expect(firstKey).toMatch(/^OP_IDEMP_ACCOUNTS_20261202_/);
    expect(secondKey).toBe(firstKey);
  });
});
