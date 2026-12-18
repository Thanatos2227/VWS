// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { ReportsScreen } from '../../src/components/reports/ReportsScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { SqliteSiteRepository } from '../../src/repositories';
import * as accountService from '../../src/services/accountService';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import {
  buildCustomerDetailsRangeWorkbook,
  buildMasterWorkbook
} from '../../src/services/excelService';
import {
  generateCustomerDetailsPdfDocument,
  generateFinancialReportPdfDocument
} from '../../src/services/pdfService';
import type { DailyAccountsRecord } from '../../src/types/database';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

function extractPdfStreamText(doc: { internal: { pages: Record<number, string[]> } }): string {
  return Object.values(doc.internal.pages)
    .flat()
    .filter((entry): entry is string => typeof entry === 'string')
    .join('\n');
}

function makeSampleAccount(overrides: Partial<DailyAccountsRecord> = {}): DailyAccountsRecord {
  return {
    entryDate: '2026-12-10',
    year: 2026,
    calendarYear: 2026,
    official: {
      refreshmentPaise: 0,
      transportPaise: 0,
      sparesHOPaise: 0,
      staffAttendanceCount: 0,
      staffAttendanceExpensePaise: 0,
      staffSalaryPaise: 0,
      customEntries: [{ id: 'off_1', categoryName: 'Diesel & Spares', amountPaise: 85000 }],
      totalOfficialPaise: 85000
    },
    personal: {
      transportPaise: 0,
      refreshmentPaise: 0,
      groceriesVegMilkPaise: 0,
      lunchDinnerPaise: 0,
      otherPaise: 0,
      customEntries: [{ id: 'pers_1', categoryName: 'Household', amountPaise: 25000 }],
      totalPersonalPaise: 25000
    },
    dailyGrandTotalPaise: 110000,
    revisionsCount: 0,
    isDeleted: false,
    ...overrides
  };
}

describe('VWS Client Requested UI & Report Modifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(async () => {
    vi.useRealTimers();
    cleanup();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('Change 1 (Official & Personal Expenses Category Layout): gives Category Name maximum flex width in BOTH sections, shrinks Remove button to icon-only with aria-label="Remove", handles long category names, and preserves validation/totals', async () => {
    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={[]}
        initialSelectedDate="2026-12-10"
      />
    );

    const officialSection = screen.getByTestId('official-expenses-section');
    const personalSection = screen.getByTestId('personal-expenses-section');
    fireEvent.click(within(officialSection).getByTestId('add-official-expense'));
    fireEvent.click(within(personalSection).getByTestId('add-personal-expense'));

    for (const [kind, section, prefix] of [
      ['official', officialSection, 'Official'],
      ['personal', personalSection, 'Personal']
    ] as const) {
      const row = within(section).getByTestId(`${kind}-expense-row-0`);
      const categoryInput = within(section).getByLabelText(`${prefix} Category Name 1`) as HTMLInputElement;
      const amountInput = within(section).getByLabelText(`${prefix} Amount 1`) as HTMLInputElement;
      const removeBtn = within(section).getByTestId(`remove-${kind}-expense-0`);

      // Single-row flex layout where Category Name occupies remaining space
      expect(row.className).toContain('flex-nowrap');
      expect(categoryInput.className).toContain('flex-1');
      expect(categoryInput.className).toContain('min-w-0');
      expect(amountInput.className).toContain('w-20');

      // Compact ~32px icon-only Remove button with zero "Remove" visible text
      expect(removeBtn.textContent?.trim()).toBe('');
      expect(removeBtn.className).toContain('w-8');
      expect(removeBtn.className).toContain('h-8');
      expect(removeBtn).toHaveAttribute('aria-label', 'Remove');

      const longCategory = `${prefix} High-Pressure Jet Machine & Submersible Pump Overhaul`;
      fireEvent.change(categoryInput, { target: { value: longCategory } });
      fireEvent.change(amountInput, { target: { value: '1250' } });

      expect(categoryInput.value).toBe(longCategory);
      expect(categoryInput.title).toBe(longCategory);
      expect(within(section).getByText('Total: ₹1,250.00')).toBeInTheDocument();

      // Remove icon button works cleanly and resets section total
      fireEvent.click(removeBtn);
      expect(within(section).queryByTestId(`${kind}-expense-row-0`)).toBeNull();
      expect(within(section).getByText('Total: ₹0.00')).toBeInTheDocument();
    }
  });

  it('Change 2 (Daily Accounts Save Confirmation): shows "Saved successfully" inline beside Save icon only after save resolves, hides top banner, returns to normal Save icon after ~2s, and shows errors on failure', async () => {
    let resolveSave!: () => void;
    let rejectNextSave = false;
    const saveSpy = vi.spyOn(accountService, 'saveDailyAccounts').mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          if (rejectNextSave) {
            reject(new Error('Simulated persistence failure'));
            return;
          }
          resolveSave = () => resolve({} as DailyAccountsRecord);
        })
    );

    render(
      <AccountsScreen
        selectedYear={2026}
        accounts={[]}
        initialSelectedDate="2026-12-10"
      />
    );

    const officialSection = screen.getByTestId('official-expenses-section');
    fireEvent.click(within(officialSection).getByTestId('add-official-expense'));
    fireEvent.change(within(officialSection).getByLabelText('Official Category Name 1'), {
      target: { value: 'Spares' }
    });
    fireEvent.change(within(officialSection).getByLabelText('Official Amount 1'), {
      target: { value: '500' }
    });

    const saveBtn = screen.getByTestId('accounts-save-btn');
    vi.useFakeTimers();

    fireEvent.click(saveBtn);

    // Must NOT show confirmation before save promise actually completes
    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('accounts-save-confirmation')).toBeNull();
    expect(screen.queryByText(/Saved successfully/i)).toBeNull();

    // Complete save -> "Saved successfully" appears inline in reserved space beside Save icon (no banner box)
    await act(async () => {
      resolveSave();
    });

    const confirmEl = screen.getByTestId('accounts-save-confirmation');
    expect(confirmEl).toHaveTextContent('Saved successfully');
    expect(confirmEl.className).not.toContain('border-');
    expect(confirmEl.className).toContain('text-emerald-700');
    // Same reserved footer row beside Save button
    expect(saveBtn.parentElement).toContainElement(confirmEl);
    expect(screen.getAllByText('Saved successfully')).toHaveLength(1);
    expect(within(saveBtn).getByTestId('accounts-saved-icon')).toBeInTheDocument();

    // After 2 seconds, confirmation disappears and Save button returns to normal Save icon state
    act(() => {
      vi.advanceTimersByTime(2050);
    });

    expect(screen.queryByTestId('accounts-save-confirmation')).toBeNull();
    expect(within(saveBtn).getByTestId('accounts-save-icon')).toBeInTheDocument();
    expect(saveBtn).not.toBeDisabled();

    // Failed save must NOT show "Saved successfully", and must show error alert
    rejectNextSave = true;
    fireEvent.click(saveBtn);
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.queryByTestId('accounts-save-confirmation')).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(/Simulated persistence failure/i);
  });

  it('Change 3 (Reports Remove Discounts): removes Discounts from ReportsScreen, Excel reports, and PDF reports while keeping billing calculations and SQLite discount records intact', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const created = await siteRepo.createSite({
      workDate: '2026-12-10',
      customerPrefix: 'Mr.',
      customerName: 'Arjun Kumar',
      location: 'RS Puram, Coimbatore',
      contactNumber: '9842100111',
      billNumber: 'R-101',
      paymentMode: 'GPay',
      billValuePaise: 500000,
      discountPaise: 50000, // ₹500 historical discount stored in SQLite
      extraCharges: [],
      nextDueCycle: '6_MONTH',
      tanks: [
        { tankType: 'OHT', qty: 1, ratePaise: 300000, length: 10, breadth: 8, height: 6 },
        { tankType: 'UG', qty: 1, ratePaise: 200000, length: 8, breadth: 6, height: 5 }
      ]
    });

    // Historical discount record in SQLite & Final Value (5000 - 500 = 4500) remain intact
    expect(created.discountPaise).toBe(50000);
    expect(created.finalValuePaise).toBe(450000);

    const acc = makeSampleAccount();
    render(
      <ReportsScreen
        selectedYear={2026}
        sites={[created]}
        allSites={[created]}
        accounts={[acc]}
        customers={[]}
        invoices={[]}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );

    // 1. ReportsScreen UI must NOT display Discounts anywhere
    expect(screen.queryByText(/Discounts?/i)).toBeNull();
    expect(screen.getByText('Gross Billing')).toBeInTheDocument();
    expect(screen.getByText('Final Revenue')).toBeInTheDocument();
    expect(screen.getByText('₹5,000.00')).toBeInTheDocument();
    expect(screen.getAllByText('₹4,500.00').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByTestId('reports-reconciliation-banner')).toHaveTextContent('ALL TOTALS VERIFIED');

    // 2. Customer/Site Excel Report omits Discount (₹) column and totals Final Bill Value cleanly
    const rangeWb = await buildCustomerDetailsRangeWorkbook(
      [created],
      '2026-12-01',
      '2026-12-31',
      DEFAULT_BUSINESS_BRANDING
    );
    const rangeSheet = rangeWb.getWorksheet('Customer Details Export')!;
    const rangeHeaders = (rangeSheet.getRow(2).values as unknown[]).map((v) => String(v ?? ''));
    expect(rangeHeaders.some((h) => /discount/i.test(h))).toBe(false);
    expect(rangeHeaders).toContain('Gross Bill Value (₹)');
    expect(rangeHeaders).toContain('Final Bill Value (₹)');
    expect(rangeSheet.getRow(4).getCell(11).value).toEqual({ formula: 'SUM(K3:K3)', result: 4500 });

    // 3. Master Year Workbook omits Discount (₹) column and totals Final Value cleanly
    const masterWb = await buildMasterWorkbook({
      calendarYears: [2026],
      sitesByYear: { 2026: [created] },
      accountsByYear: { 2026: [acc] }
    });
    const sitesSheet = masterWb.getWorksheet('2026 - Site Details')!;
    const masterHeaders = (sitesSheet.getRow(2).values as unknown[]).map((v) => String(v ?? ''));
    expect(masterHeaders.some((h) => /discount/i.test(h))).toBe(false);
    expect(masterHeaders).toContain('Bill Value (₹)');
    expect(masterHeaders).toContain('Final Value (₹)');
    expect((sitesSheet.getRow(4).getCell(12).value as { result: number }).result).toBe(4500);

    // 4. Customer/Site Report PDF & Financial Summary PDF omit Discount headers/breakdowns
    const custPdf = await generateCustomerDetailsPdfDocument(
      [created],
      '2026-12-01',
      '2026-12-31',
      DEFAULT_BUSINESS_BRANDING
    );
    const custPdfText = extractPdfStreamText(
      custPdf as unknown as { internal: { pages: Record<number, string[]> } }
    );
    expect(custPdfText).not.toMatch(/Discount|Disc \(/i);
    expect(custPdfText).toContain('Final Net Billing:');

    const finPdf = await generateFinancialReportPdfDocument(
      [created],
      [acc],
      '2026-12-01',
      '2026-12-31',
      DEFAULT_BUSINESS_BRANDING
    );
    const finPdfText = extractPdfStreamText(
      finPdf as unknown as { internal: { pages: Record<number, string[]> } }
    );
    expect(finPdfText).not.toMatch(/Discount/i);

    // Confirm historical SQLite record still retains discountPaise untouched
    const reloadedSites = await siteRepo.listAllActiveSites();
    expect(reloadedSites).toHaveLength(1);
    expect(reloadedSites[0].discountPaise).toBe(50000);
    expect(reloadedSites[0].finalValuePaise).toBe(450000);
  });
});
