// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { SiteRecord, DailyAccountsRecord } from '../../src/types/database';
import {
  buildFinancialReportData,
  buildFinancialReportFileName,
  generateFinancialReportPdfDocument
} from '../../src/services/pdfService';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import {
  FinancialReportPdfModal,
  computePresetDateRange
} from '../../src/components/dashboard/FinancialReportPdfModal';
import * as fileDownloaderModule from '../../src/utils/fileDownloader';
import { Capacitor } from '@capacitor/core';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  return {
    id: 'site_1',
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000001',
    workDate: '2026-06-15',
    originalServiceDate: '2026-06-15',
    customerName: 'T. Seeni Sulip',
    location: 'Perundurai',
    contactNumber: '9842101234',
    billNumber: '002',
    paymentMode: 'Online',
    totalTanks: 1,
    tanks: [{ tankIndex: 1, tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 }],
    billValuePaise: 500000,
    discountPaise: 50000,
    finalValuePaise: 450000,
    version: 1,
    originalRecordId: 'site_1',
    previousRecordId: null,
    isLatestValidVersion: true,
    status: 'ACTIVE',
    isDeleted: false,
    createdAt: new Date('2026-06-15T10:00:00Z'),
    updatedAt: new Date('2026-06-15T10:00:00Z'),
    ...overrides
  };
}

function makeAccount(overrides: Partial<DailyAccountsRecord> = {}): DailyAccountsRecord {
  return {
    entryDate: '2026-06-15',
    year: 2026,
    calendarYear: 2026,
    official: {
      refreshmentPaise: 10000, // ₹100
      transportPaise: 20000,   // ₹200
      sparesHOPaise: 0,
      staffAttendanceCount: 4, // headcount must never be counted as money
      staffAttendanceExpensePaise: 40000, // ₹400
      staffSalaryPaise: 100000, // ₹1,000
      salaryEntries: [
        { type: 'INDIVIDUAL', staffName: 'Kumar', amountPaise: 60000 },
        { type: 'INDIVIDUAL', staffName: 'Ravi', amountPaise: 40000 }
      ],
      totalOfficialPaise: 170000 // ₹1,700
    },
    personal: {
      transportPaise: 10000, // ₹100
      refreshmentPaise: 0,
      groceriesVegMilkPaise: 20000, // ₹200
      lunchDinnerPaise: 0,
      otherPaise: 0,
      totalPersonalPaise: 30000 // ₹300
    },
    dailyGrandTotalPaise: 200000, // ₹2,000
    revisionsCount: 0,
    isDeleted: false,
    ...overrides
  };
}

describe('VWS Dashboard Financial Summary PDF Report', () => {
  beforeEach(() => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(false);
  });

  it('computes Current Month, Previous Month (including Jan->Dec rollover), and Current Year date presets', () => {
    expect(computePresetDateRange('current-month', 2026, new Date(2026, 5, 18))).toEqual({
      startDate: '2026-06-01',
      endDate: '2026-06-30'
    });
    expect(computePresetDateRange('previous-month', 2026, new Date(2026, 0, 10))).toEqual({
      startDate: '2025-12-01',
      endDate: '2025-12-31'
    });
    expect(computePresetDateRange('current-year', 2026, new Date(2026, 5, 18))).toEqual({
      startDate: '2026-01-01',
      endDate: '2026-12-31'
    });
    expect(buildFinancialReportFileName('2026-01-01', '2026-12-31')).toBe(
      'VWS_Financial_Report_2026-01-01_to_2026-12-31.pdf'
    );
  });

  it('calculates accurate Income, Official + Personal Expenses without double-counting, and Balance within date range', () => {
    const supersededSite = makeSite({
      id: 'site_1_v1',
      originalRecordId: 'site_1',
      version: 1,
      status: 'SUPERSEDED',
      isLatestValidVersion: false,
      finalValuePaise: 999900
    });
    const activeSite = makeSite({
      id: 'site_1_v2',
      originalRecordId: 'site_1',
      version: 2,
      workDate: '2026-06-15',
      finalValuePaise: 450000
    });
    const outOfRangeSite = makeSite({
      id: 'site_jul',
      originalRecordId: 'site_jul',
      workDate: '2026-07-02',
      finalValuePaise: 300000
    });
    const deletedSite = makeSite({
      id: 'site_del',
      originalRecordId: 'site_del',
      workDate: '2026-06-18',
      isDeleted: true,
      finalValuePaise: 800000
    });

    const accInRange = makeAccount({ entryDate: '2026-06-15' }); // ₹1,700 official + ₹300 personal = ₹2,000
    const accDeleted = makeAccount({ entryDate: '2026-06-20', isDeleted: true });

    const data = buildFinancialReportData(
      [supersededSite, activeSite, outOfRangeSite, deletedSite],
      [accInRange, accDeleted],
      '2026-06-01',
      '2026-06-30'
    );

    expect(data.incomeRows).toHaveLength(1);
    expect(data.incomeRows[0].customerId).toBe('VWS-CUS-000001');
    expect(data.incomeRows[0].siteId).toBe('site_1_v2');
    expect(data.incomeRows[0].billNumber).toBe('002');
    expect(data.totalIncomeRupees).toBe(4500);

    // Official rows: Refreshment (100) + Transport (200) + Attendance (400) + Kumar (600) + Ravi (400) = 1700
    // Personal rows: Transport (100) + Groceries (200) = 300
    expect(data.totalOfficialExpenseRupees).toBe(1700);
    expect(data.totalPersonalExpenseRupees).toBe(300);
    expect(data.totalExpenseRupees).toBe(2000);
    expect(data.closingBalanceRupees).toBe(2500);
  });

  it('generates multi-page A4 Landscape Financial Summary PDF when rows span multiple pages', async () => {
    const manySites = Array.from({ length: 42 }, (_, idx) =>
      makeSite({
        id: `site_${idx + 1}`,
        originalRecordId: `site_${idx + 1}`,
        customerId: `VWS-CUS-${String(idx + 1).padStart(6, '0')}`,
        customerName: `Customer Record ${idx + 1}`,
        billNumber: String(100 + idx),
        workDate: `2026-06-${String((idx % 28) + 1).padStart(2, '0')}`,
        finalValuePaise: 250000
      })
    );
    const manyAccounts = Array.from({ length: 12 }, (_, idx) =>
      makeAccount({
        entryDate: `2026-06-${String(idx + 1).padStart(2, '0')}`
      })
    );

    const doc = await generateFinancialReportPdfDocument(
      manySites,
      manyAccounts,
      '2026-06-01',
      '2026-06-30',
      DEFAULT_BUSINESS_BRANDING
    );

    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
    expect(doc.internal.pageSize.getWidth()).toBeGreaterThan(doc.internal.pageSize.getHeight());
  });

  it('removes all Download buttons and modals from DashboardScreen and generates web PDF cleanly from FinancialReportPdfModal', async () => {
    const saveSpy = vi
      .spyOn(fileDownloaderModule, 'saveFileToDevice')
      .mockResolvedValue({ success: true });

    const siteJun = makeSite({ id: 's_jun', originalRecordId: 's_jun', workDate: '2026-06-15', finalValuePaise: 450000 });
    const siteMay = makeSite({ id: 's_may', originalRecordId: 's_may', workDate: '2026-05-10', finalValuePaise: 200000 });
    const accJun = makeAccount({ entryDate: '2026-06-15' });

    const { unmount } = render(
      <DashboardScreen
        selectedYear={2026}
        sites={[siteJun, siteMay]}
        allSites={[siteJun, siteMay]}
        accounts={[accJun]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    expect(screen.queryByRole('button', { name: /Download/i })).toBeNull();
    expect(screen.queryByRole('dialog', { name: /Download Financial Summary PDF/i })).toBeNull();
    unmount();

    render(
      <FinancialReportPdfModal
        isOpen={true}
        onClose={vi.fn()}
        selectedYear={2026}
        sites={[siteJun, siteMay]}
        accounts={[accJun]}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );

    expect(screen.getByRole('dialog', { name: /Download Financial Summary PDF/i })).toBeInTheDocument();

    const startInput = screen.getByLabelText('Financial Report Start Date');
    const endInput = screen.getByLabelText('Financial Report End Date');
    fireEvent.change(startInput, { target: { value: '2026-06-01' } });
    fireEvent.change(endInput, { target: { value: '2026-06-30' } });

    expect(screen.getByText(/VWS_Financial_Report_2026-06-01_to_2026-06-30\.pdf/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Download PDF$/i }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        'VWS_Financial_Report_2026-06-01_to_2026-06-30.pdf',
        expect.any(Blob),
        'application/pdf',
        expect.objectContaining({ shareAfterSave: false })
      );
    });
  });

  it('saves and shares Financial Report PDF cleanly on Android platform via FinancialReportPdfModal', async () => {
    vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    const saveSpy = vi.spyOn(fileDownloaderModule, 'saveFileToDevice').mockResolvedValue({
      success: true,
      path: 'file:///Documents/VWS_Backups/VWS_Financial_Report_2026-01-01_to_2026-12-31.pdf',
      shared: true
    });

    render(
      <FinancialReportPdfModal
        isOpen={true}
        onClose={vi.fn()}
        selectedYear={2026}
        sites={[makeSite()]}
        accounts={[makeAccount()]}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Save & Share PDF/i }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        'VWS_Financial_Report_2026-01-01_to_2026-12-31.pdf',
        expect.any(Blob),
        'application/pdf',
        expect.objectContaining({ shareAfterSave: true })
      );
    });
    expect(screen.getByText(/opened Share sheet/i)).toBeInTheDocument();
  });
});
