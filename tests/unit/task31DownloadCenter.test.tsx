// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { StandaloneAppShell } from '../../src/components/standalone/StandaloneAppShell';
import { DownloadCenterScreen } from '../../src/components/download/DownloadCenterScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { initializeStandaloneDatabase, resetSqliteConnectionForTesting } from '../../src/db/sqliteConnection';
import { CURRENT_SQLITE_SCHEMA_VERSION } from '../../src/db/migrations';
import { SqliteAccountsRepository, SqliteSiteRepository } from '../../src/repositories';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import {
  buildDownloadCenterAccountExportData,
  buildDownloadCenterFileName,
  buildDownloadCenterSiteExportData,
  filterValidActiveSitesForRange,
  saveDownloadCenterExportAndNotify
} from '../../src/services/downloadCenterService';
import {
  buildDownloadCenterAccountWorkbook,
  buildDownloadCenterSiteWorkbook,
  downloadDownloadCenterAccountExcel,
  downloadDownloadCenterSiteExcel
} from '../../src/services/excelService';
import {
  downloadDownloadCenterAccountPdf,
  downloadDownloadCenterSitePdf,
  generateDownloadCenterAccountPdfDocument,
  generateDownloadCenterSitePdfDocument
} from '../../src/services/pdfService';
import {
  resetPdfNotificationDeduplicationForTesting,
  setPdfDownloadNotificationHandlerForTesting,
  verifyAndNotifyFileDownloaded
} from '../../src/utils/downloadNotification';
import type { DailyAccountsRecord, SiteRecord } from '../../src/types/database';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    isPluginAvailable: vi.fn(() => false),
    getPlatform: vi.fn(() => 'web')
  }
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn(),
    stat: vi.fn()
  },
  Directory: {
    Documents: 'DOCUMENTS',
    Cache: 'CACHE'
  }
}));

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_dc_1';
  return {
    id,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000001',
    workDate: '2026-12-03',
    originalServiceDate: '2026-12-03',
    customerName: 'Cauvery Mills',
    location: 'Erode Industrial Estate',
    contactNumber: '9842100001',
    billNumber: '421',
    paymentMode: 'GPay',
    totalTanks: 2,
    tanks: [
      { tankIndex: 1, tankType: 'OHT', length: 10, breadth: 10, height: 6, capacityLitres: 16990 },
      { tankIndex: 2, tankType: 'UG', length: 12, breadth: 8, height: 6, capacityLitres: 16310 }
    ],
    billValuePaise: 500000,
    discountPaise: 20000,
    finalValuePaise: 480000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-12-03T10:00:00Z'),
    updatedAt: new Date('2026-12-03T10:00:00Z'),
    ...overrides
  };
}

function makeAccount(overrides: Partial<DailyAccountsRecord> = {}): DailyAccountsRecord {
  return {
    id: overrides.id || 'acc_2026-12-03',
    entryDate: '2026-12-03',
    year: 2026,
    calendarYear: 2026,
    official: {
      refreshmentPaise: 0,
      transportPaise: 120000,
      sparesHOPaise: 140000,
      staffAttendanceCount: 0,
      staffAttendanceExpensePaise: 0,
      staffSalaryPaise: 0,
      salaryEntries: [],
      notes: 'Generator fuel & crew bata',
      totalOfficialPaise: 260000
    },
    personal: {
      transportPaise: 0,
      refreshmentPaise: 25000,
      groceriesVegMilkPaise: 0,
      lunchDinnerPaise: 0,
      otherPaise: 0,
      notes: 'Evening snacks',
      totalPersonalPaise: 25000
    },
    dailyGrandTotalPaise: 285000,
    revisionsCount: 1,
    createdAt: new Date('2026-12-03T18:00:00Z'),
    updatedAt: new Date('2026-12-03T18:00:00Z'),
    ...overrides
  };
}

describe('Task 31 — Download Center (Date-Range Excel & PDF Exports)', () => {
  beforeEach(() => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    vi.mocked(Capacitor.isPluginAvailable).mockReturnValue(false);
    resetPdfNotificationDeduplicationForTesting();
    setPdfDownloadNotificationHandlerForTesting(null);
  });

  afterEach(async () => {
    cleanup();
    setPdfDownloadNotificationHandlerForTesting(null);
    resetPdfNotificationDeduplicationForTesting();
    await resetSqliteConnectionForTesting();
    vi.restoreAllMocks();
  });

  it('1. Generates exact meaningful filenames in DD-MM-YYYY format', () => {
    expect(buildDownloadCenterFileName('site', 'xlsx', '2026-12-01', '2026-12-31')).toBe(
      'VWS_Site_Details_01-12-2026_to_31-12-2026.xlsx'
    );
    expect(buildDownloadCenterFileName('site', 'pdf', '2026-12-01', '2026-12-31')).toBe(
      'VWS_Site_Details_01-12-2026_to_31-12-2026.pdf'
    );
    expect(buildDownloadCenterFileName('account', 'xlsx', '2026-01-05', '2026-12-04')).toBe(
      'VWS_Account_Details_05-01-2026_to_04-12-2026.xlsx'
    );
    expect(buildDownloadCenterFileName('account', 'pdf', '2026-01-05', '2026-12-04')).toBe(
      'VWS_Account_Details_05-01-2026_to_04-12-2026.pdf'
    );
  });

  it('2. Filters inclusive date boundaries strictly and excludes out-of-range, soft-deleted, superseded, and missing-date records', () => {
    const startHit = makeSite({ id: 's_start', siteNumber: 1, workDate: '2026-12-01' });
    const endHit = makeSite({ id: 's_end', siteNumber: 2, workDate: '2026-12-10' });
    const beforeRange = makeSite({ id: 's_before', siteNumber: 3, workDate: '2026-11-30' });
    const afterRange = makeSite({ id: 's_after', siteNumber: 4, workDate: '2026-12-11' });
    const deletedSite = makeSite({ id: 's_del', siteNumber: 5, workDate: '2026-12-05', isDeleted: true });
    const supersededSite = makeSite({
      id: 's_old',
      siteNumber: 6,
      workDate: '2026-12-05',
      status: 'SUPERSEDED',
      isLatestValidVersion: false
    });
    const missingDateSite = makeSite({ id: 's_nodate', siteNumber: 7, workDate: '' });

    const filtered = filterValidActiveSitesForRange(
      [startHit, endHit, beforeRange, afterRange, deletedSite, supersededSite, missingDateSite],
      '2026-12-01',
      '2026-12-10'
    );

    expect(filtered.map((s) => s.id)).toEqual(['s_start', 's_end']);
  });

  it('3. Builds multi-tank Site Details Excel & PDF without losing tank rows or double-counting site totals', async () => {
    const multiTankSite = makeSite({
      id: 's_multi',
      siteNumber: 12,
      workDate: '2026-12-03',
      customerName: 'Siva Textiles',
      contactNumber: '9842212345',
      location: 'Perundurai SIPCOT',
      billNumber: 'BK-901',
      paymentMode: 'Transfer',
      billValuePaise: 500000,
      discountPaise: 20000,
      finalValuePaise: 480000,
      totalTanks: 2,
      tanks: [
        { tankIndex: 1, tankType: 'OHT', length: 10, breadth: 10, height: 6, capacityLitres: 16990 },
        { tankIndex: 2, tankType: 'UG', length: 12, breadth: 8, height: 6, capacityLitres: 16310 }
      ]
    });

    const summary = buildDownloadCenterSiteExportData([multiTankSite], '2026-12-01', '2026-12-31');
    expect(summary.siteCount).toBe(1);
    expect(summary.rows).toHaveLength(2);
    expect(summary.rows[0].isPrimarySiteRow).toBe(true);
    expect(summary.rows[1].isPrimarySiteRow).toBe(false);
    // Primary row carries site billing total; secondary row carries null so no double-counting
    expect(summary.rows[0].siteBillingTotalRupees).toBe(4800);
    expect(summary.rows[1].siteBillingTotalRupees).toBeNull();
    expect(summary.totalBillingRupees).toBe(4800);
    expect(summary.totalPaidRupees).toBe(4800);
    expect(summary.totalBalanceDueRupees).toBe(0);

    const workbook = await buildDownloadCenterSiteWorkbook(
      [multiTankSite],
      '2026-12-01',
      '2026-12-31',
      DEFAULT_BUSINESS_BRANDING
    );
    const sheet = workbook.getWorksheet('Site Details');
    expect(sheet).toBeDefined();
    expect((sheet!.views?.[0] as { ySplit?: number } | undefined)?.ySplit).toBe(2);
    expect(String(sheet!.getRow(1).getCell(1).value)).toContain('SITE DETAILS EXPORT');
    expect(String(sheet!.getRow(1).getCell(1).value)).toContain('01/12/2026 to 31/12/2026');

    const headerValues = sheet!.getRow(2).values as Array<unknown>;
    expect(headerValues).toContain('Site No.');
    expect(headerValues).toContain('Tank Type');
    expect(headerValues).toContain('Bill Book No.');
    expect(headerValues).toContain('Site Billing Total (₹)');
    expect(headerValues).toContain('Payment Mode');

    // Data rows at 3 & 4, Total row at 5 with SUM formula covering primary + blank secondary
    expect(sheet!.getRow(3).getCell(2).value).toBe('03/12/2026');
    expect(sheet!.getRow(3).getCell(7).value).toBe('OHT');
    expect(sheet!.getRow(4).getCell(7).value).toBe('UG');
    expect(sheet!.getRow(3).getCell(13).value).toBe(4800);
    expect(sheet!.getRow(4).getCell(13).value).toBeNull();
    const totalCell = sheet!.getRow(5).getCell(13).value as { formula: string; result: number };
    expect(totalCell.formula).toBe('SUM(M3:M4)');
    expect(totalCell.result).toBe(4800);

    const pdfDoc = await generateDownloadCenterSitePdfDocument(
      [multiTankSite],
      '2026-12-01',
      '2026-12-31',
      DEFAULT_BUSINESS_BRANDING
    );
    expect(pdfDoc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(pdfDoc.output('blob').size).toBeGreaterThan(500);
  });

  it('4. Builds Account Details Excel & PDF combining deduplicated Income, Official Expense, and Personal Expense without double-counting', async () => {
    const siteSameIdDupA = makeSite({
      id: 's_acc_1',
      siteNumber: 21,
      workDate: '2026-12-03',
      paymentMode: 'GPay',
      finalValuePaise: 480000
    });
    const siteSameIdDupB = makeSite({
      id: 's_acc_1',
      siteNumber: 21,
      workDate: '2026-12-03',
      paymentMode: 'GPay',
      finalValuePaise: 480000
    });
    const outOfRangeSite = makeSite({
      id: 's_acc_out',
      siteNumber: 22,
      workDate: '2026-11-30',
      finalValuePaise: 900000
    });
    const inRangeAccount = makeAccount({ entryDate: '2026-12-03' });
    const outOfRangeAccount = makeAccount({ id: 'acc_out', entryDate: '2026-11-30' });

    const accSummary = buildDownloadCenterAccountExportData(
      [siteSameIdDupA, siteSameIdDupB, outOfRangeSite],
      [inRangeAccount, outOfRangeAccount],
      '2026-12-01',
      '2026-12-31'
    );

    expect(accSummary.totalIncomeRupees).toBe(4800);
    expect(accSummary.totalOfficialExpenseRupees).toBe(2600);
    expect(accSummary.totalPersonalExpenseRupees).toBe(250);
    expect(accSummary.totalExpenseRupees).toBe(2850);
    expect(accSummary.netBalanceRupees).toBe(1950);
    expect(accSummary.rows.length).toBeGreaterThanOrEqual(4);
    expect(accSummary.rows.map((r) => r.transactionType)).toEqual([
      'Income',
      'Official Expense',
      'Official Expense',
      'Personal Expense'
    ]);

    const workbook = await buildDownloadCenterAccountWorkbook(
      [siteSameIdDupA, siteSameIdDupB],
      [inRangeAccount],
      '2026-12-01',
      '2026-12-31',
      DEFAULT_BUSINESS_BRANDING
    );
    const sheet = workbook.getWorksheet('Account Details');
    expect(sheet).toBeDefined();
    expect((sheet!.views?.[0] as { ySplit?: number } | undefined)?.ySplit).toBe(2);
    expect(sheet!.getRow(3).getCell(1).value).toBe('03/12/2026');

    const pdfDoc = await generateDownloadCenterAccountPdfDocument(
      [siteSameIdDupA],
      [inRangeAccount],
      '2026-12-01',
      '2026-12-31',
      DEFAULT_BUSINESS_BRANDING
    );
    expect(pdfDoc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
    expect(pdfDoc.output('blob').size).toBeGreaterThan(500);
  });

  it('5. Download Center UI validates From <= To, handles empty range, loads accounts on range change, and executes all 4 exports', async () => {
    const createObjectUrlSpy = vi.fn(() => 'blob:mock-vws-url');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { writable: true, value: createObjectUrlSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { writable: true, value: revokeObjectUrlSpy });
    const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const onFetchAccountsForRange = vi.fn().mockResolvedValue([makeAccount()]);

    render(
      <DownloadCenterScreen
        selectedYear={2026}
        sites={[makeSite()]}
        accounts={[makeAccount()]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onFetchAccountsForRange={onFetchAccountsForRange}
      />
    );

    const fromInput = screen.getByLabelText('From Date') as HTMLInputElement;
    const toInput = screen.getByLabelText('To Date') as HTMLInputElement;

    // Set invalid range From > To
    fireEvent.change(fromInput, { target: { value: '20/12/2026' } });
    fireEvent.change(toInput, { target: { value: '05/12/2026' } });
    expect(screen.getByText(/From Date cannot be later than To Date/i)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('download-site-excel'));
    expect(anchorClickSpy).not.toHaveBeenCalled();

    // Set valid empty range (no sites or accounts in Jan 2026)
    onFetchAccountsForRange.mockResolvedValueOnce([]);
    fireEvent.change(fromInput, { target: { value: '01/01/2026' } });
    fireEvent.change(toInput, { target: { value: '05/01/2026' } });
    await waitFor(() => expect(onFetchAccountsForRange).toHaveBeenCalledWith('2026-01-01', '2026-01-05'));

    fireEvent.click(screen.getByTestId('download-site-excel'));
    expect(await screen.findByText(/No site records found for/i)).toBeInTheDocument();
    expect(anchorClickSpy).not.toHaveBeenCalled();

    // Change date range back to Dec 2026 and execute all 4 exports
    onFetchAccountsForRange.mockResolvedValueOnce([makeAccount()]);
    fireEvent.change(fromInput, { target: { value: '01/12/2026' } });
    fireEvent.change(toInput, { target: { value: '31/12/2026' } });
    await waitFor(() => expect(onFetchAccountsForRange).toHaveBeenCalledWith('2026-12-01', '2026-12-31'));

    fireEvent.click(screen.getByTestId('download-site-excel'));
    await waitFor(() => expect(screen.getByText(/VWS_Site_Details_01-12-2026_to_31-12-2026\.xlsx/i)).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('download-site-pdf'));
    await waitFor(() => expect(screen.getByText(/VWS_Site_Details_01-12-2026_to_31-12-2026\.pdf/i)).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('download-account-excel'));
    await waitFor(() => expect(screen.getByText(/VWS_Account_Details_01-12-2026_to_31-12-2026\.xlsx/i)).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('download-account-pdf'));
    await waitFor(() => expect(screen.getByText(/VWS_Account_Details_01-12-2026_to_31-12-2026\.pdf/i)).toBeInTheDocument());

    expect(anchorClickSpy).toHaveBeenCalledTimes(4);
  });

  it('6. Triggers Android Download Notification after verified save, handles denied permission gracefully, deduplicates, and never notifies on failure', async () => {
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    const notifSpy = vi.fn().mockResolvedValue({
      notified: true,
      verified: true,
      permissionGranted: true,
      notificationId: 3101
    });
    setPdfDownloadNotificationHandlerForTesting(notifSpy);

    const site = makeSite();
    const account = makeAccount();

    // 1. Successful native Excel export triggers notification with exact saved filename
    vi.mocked(Filesystem.stat)
      .mockRejectedValueOnce(new Error('ENOENT')) // unique check
      .mockResolvedValueOnce({ type: 'file', size: 4096, ctime: 1, mtime: 1, uri: 'file:///docs/VWS_Site_Details_01-12-2026_to_31-12-2026.xlsx' });
    vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Site_Details_01-12-2026_to_31-12-2026.xlsx'
    });

    const siteExcelRes = await downloadDownloadCenterSiteExcel([site], '2026-12-01', '2026-12-31', DEFAULT_BUSINESS_BRANDING);
    expect(siteExcelRes.success).toBe(true);
    expect(siteExcelRes.fileName).toBe('VWS_Site_Details_01-12-2026_to_31-12-2026.xlsx');
    expect(siteExcelRes.notificationShown).toBe(true);
    expect(notifSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Download Completed',
        fileName: 'VWS_Site_Details_01-12-2026_to_31-12-2026.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      })
    );

    // 2. Notification permission denied does NOT fail or block Account PDF export
    notifSpy.mockResolvedValueOnce({
      notified: false,
      verified: true,
      permissionGranted: false,
      permissionDenied: true
    });
    vi.mocked(Filesystem.stat)
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockResolvedValueOnce({ type: 'file', size: 6000, ctime: 1, mtime: 1, uri: 'file:///docs/VWS_Account_Details_01-12-2026_to_31-12-2026.pdf' });
    vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Account_Details_01-12-2026_to_31-12-2026.pdf'
    });

    const accPdfRes = await downloadDownloadCenterAccountPdf([site], [account], '2026-12-01', '2026-12-31', DEFAULT_BUSINESS_BRANDING);
    expect(accPdfRes.success).toBe(true);
    expect(accPdfRes.fileName).toBe('VWS_Account_Details_01-12-2026_to_31-12-2026.pdf');
    expect(accPdfRes.notificationShown).toBe(false);
    expect(accPdfRes.notificationPermissionDenied).toBe(true);

    // 3. Deduplication guard prevents duplicate notifications for identical downloadKey
    const firstKey = await verifyAndNotifyFileDownloaded({
      fileName: 'VWS_Site_Details_01-12-2026_to_31-12-2026.pdf',
      fileUri: 'file:///docs/a.pdf',
      mimeType: 'application/pdf',
      title: 'Download Completed',
      body: 'VWS file saved: VWS_Site_Details_01-12-2026_to_31-12-2026.pdf',
      downloadKey: 'dc-dup-key'
    });
    expect(firstKey.notified).toBe(true);
    const secondKey = await verifyAndNotifyFileDownloaded({
      fileName: 'VWS_Site_Details_01-12-2026_to_31-12-2026.pdf',
      fileUri: 'file:///docs/a.pdf',
      mimeType: 'application/pdf',
      title: 'Download Completed',
      body: 'VWS file saved: VWS_Site_Details_01-12-2026_to_31-12-2026.pdf',
      downloadKey: 'dc-dup-key'
    });
    expect(secondKey.notified).toBe(false);
    expect(secondKey.deduplicated).toBe(true);

    // 4. Failed verification after native write NEVER posts a notification
    const countBeforeFail = notifSpy.mock.calls.length;
    vi.mocked(Filesystem.stat)
      .mockRejectedValueOnce(new Error('ENOENT')) // unique filename check
      .mockResolvedValueOnce({ type: 'file', size: 0, ctime: 1, mtime: 1, uri: 'file:///docs/empty.pdf' }); // zero-byte verification fail
    vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/empty.pdf'
    });

    await expect(
      saveDownloadCenterExportAndNotify({
        fileName: 'VWS_Site_Details_01-12-2026_to_31-12-2026.pdf',
        blob: new Blob(['bad'], { type: 'application/pdf' }),
        mimeType: 'application/pdf'
      })
    ).rejects.toThrow();
    expect(notifSpy).toHaveBeenCalledTimes(countBeforeFail);

    // Also test Site PDF exporter call
    vi.mocked(Filesystem.stat)
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockResolvedValueOnce({ type: 'file', size: 5000, ctime: 1, mtime: 1, uri: 'file:///docs/VWS_Site_Details_01-12-2026_to_31-12-2026.pdf' });
    vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Site_Details_01-12-2026_to_31-12-2026.pdf'
    });
    const sitePdfRes = await downloadDownloadCenterSitePdf([site], '2026-12-01', '2026-12-31', DEFAULT_BUSINESS_BRANDING);
    expect(sitePdfRes.success).toBe(true);
    expect(sitePdfRes.notificationShown).toBe(true);

    // Also test Account Excel exporter call
    vi.mocked(Filesystem.stat)
      .mockRejectedValueOnce(new Error('ENOENT'))
      .mockResolvedValueOnce({ type: 'file', size: 4200, ctime: 1, mtime: 1, uri: 'file:///docs/VWS_Account_Details_01-12-2026_to_31-12-2026.xlsx' });
    vi.mocked(Filesystem.writeFile).mockResolvedValueOnce({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Account_Details_01-12-2026_to_31-12-2026.xlsx'
    });
    const accExcelRes = await downloadDownloadCenterAccountExcel([site], [account], '2026-12-01', '2026-12-31', DEFAULT_BUSINESS_BRANDING);
    expect(accExcelRes.success).toBe(true);
    expect(accExcelRes.notificationShown).toBe(true);
  });

  it('7. StandaloneAppShell exposes strictly 6 main-menu items ending with Download and opens Download Center wired to SQLite', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const accRepo = new SqliteAccountsRepository(driver);
    await siteRepo.createSite({
      workDate: '2026-12-03',
      customerName: 'Cauvery Mills',
      location: 'Erode Industrial Estate',
      contactNumber: '9842100001',
      billNumber: '421',
      paymentMode: 'GPay',
      billValuePaise: 500000,
      discountPaise: 20000,
      tanks: [{ tankType: 'OHT', length: 10, breadth: 10, height: 6 }]
    });
    await accRepo.saveDailyAccounts({
      entryDate: '2026-12-03',
      official: {
        refreshmentPaise: 0,
        transportPaise: 100000,
        sparesHOPaise: 0,
        staffAttendanceCount: 0,
        staffAttendanceExpensePaise: 0,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: [],
        notes: 'Fuel'
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 25000,
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 0,
        otherPaise: 0,
        notes: 'Tea'
      }
    });

    render(<StandaloneAppShell driverOverride={driver} />);

    await waitFor(() => {
      expect(screen.getByTestId('standalone-db-badge')).toHaveTextContent(
        `SQLite v${CURRENT_SQLITE_SCHEMA_VERSION}`
      );
    });

    const desktopNav = screen.getByRole('navigation', { name: 'Desktop Navigation' });
    expect(within(desktopNav).getAllByRole('button').map((b) => b.textContent?.trim())).toEqual([
      'Dashboard',
      'Site Details',
      'Accounts',
      'Report',
      'Bill',
      'Download'
    ]);

    fireEvent.click(within(desktopNav).getByRole('button', { name: 'Download' }));
    expect(await screen.findByRole('heading', { name: /^Download Center$/i })).toBeInTheDocument();

    const siteSection = screen.getByTestId('download-section-sites');
    expect(within(siteSection).getByText('1')).toBeInTheDocument();
    expect(within(siteSection).getByText(/4,800/)).toBeInTheDocument();

    const accountSection = screen.getByTestId('download-section-accounts');
    expect(within(accountSection).getByText(/1,250/)).toBeInTheDocument();
  });
});
