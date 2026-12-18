// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { CustomersScreen } from '../../src/components/customers/CustomersScreen';
import { SiteListScreen } from '../../src/components/sites/SiteListScreen';
import { BillingScreen } from '../../src/components/billing/BillingScreen';
import { BrandingSettingsScreen } from '../../src/components/billing/BrandingSettingsScreen';
import { AccountsScreen } from '../../src/components/accounts/AccountsScreen';
import { ReportsScreen } from '../../src/components/reports/ReportsScreen';
import { RemindersScreen } from '../../src/components/reminders/RemindersScreen';
import { BackupScreen } from '../../src/components/backup/BackupScreen';
import { RecycleBinScreen } from '../../src/components/sites/RecycleBinScreen';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import {
  generateCustomerDetailsPdfDocument,
  generateFinancialReportPdfDocument,
  generateInvoicePdfDocument,
  generateOfficialExpensesPdfDocument
} from '../../src/services/pdfService';
import {
  buildCustomerDetailsRangeWorkbook,
  buildOfficialExpensesRangeWorkbook
} from '../../src/services/excelService';
import { buildInvoicePreviewFromSite } from '../../src/services/invoiceService';
import type { DailyAccountsRecord, SiteRecord } from '../../src/types/database';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

afterEach(() => {
  cleanup();
});

function makeSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_t28_1';
  return {
    id,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000001',
    workDate: '2026-06-15',
    originalServiceDate: '2026-06-15',
    customerName: 'T. Seeni Sulip',
    location: 'Perundurai, Erode',
    contactNumber: '9842101234',
    billNumber: '101',
    paymentMode: 'Online',
    totalTanks: 1,
    tanks: [{ tankIndex: 1, tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 }],
    billValuePaise: 450000,
    discountPaise: 0,
    finalValuePaise: 450000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-06-15T10:00:00Z'),
    updatedAt: new Date('2026-06-15T10:00:00Z'),
    ...overrides
  };
}

function makeAccount(overrides: Partial<DailyAccountsRecord> = {}): DailyAccountsRecord {
  return {
    entryDate: '2026-06-15',
    calendarYear: 2026,
    official: {
      refreshmentPaise: 10000,
      transportPaise: 20000,
      sparesHOPaise: 0,
      staffAttendanceCount: 2,
      staffAttendanceExpensePaise: 50000,
      staffSalaryPaise: 0,
      notes: 'Cleaning supplies',
      totalOfficialPaise: 80000
    },
    personal: {
      transportPaise: 5000,
      refreshmentPaise: 0,
      groceriesVegMilkPaise: 15000,
      lunchDinnerPaise: 0,
      otherPaise: 0,
      totalPersonalPaise: 20000
    },
    dailyGrandTotalPaise: 100000,
    revisionsCount: 0,
    isDeleted: false,
    ...overrides
  };
}

function extractPdfText(doc: { output: (type: 'arraybuffer') => ArrayBuffer }): string {
  return Buffer.from(doc.output('arraybuffer')).toString('latin1');
}

describe('Task 28 — Description Cleanup & Dashboard Download Removal', () => {
  it('removes Dashboard download controls and descriptive copy while retaining summary & navigation actions', () => {
    render(
      <DashboardScreen
        selectedYear={2026}
        sites={[makeSite()]}
        allSites={[makeSite()]}
        accounts={[makeAccount()]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );

    expect(screen.getByRole('heading', { name: /^Dashboard$/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Download/i })).toBeNull();
    expect(screen.queryByText(/Download PDF/i)).toBeNull();
    expect(screen.queryByText(/VWS Operations Cockpit/i)).toBeNull();
    expect(screen.queryByText(/Real-time Active Ledger/i)).toBeNull();
    expect(screen.queryByText(/Live overview of water tank cleaning/i)).toBeNull();
    expect(screen.queryByText(/Collected customer revenue/i)).toBeNull();
    expect(screen.queryByText(/Official & personal expenses/i)).toBeNull();

    expect(screen.getByTestId('summary-card-income')).toBeInTheDocument();
    expect(screen.getByTestId('summary-card-expense')).toBeInTheDocument();
    expect(screen.getByTestId('summary-card-balance')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /New Site Entry/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Daily Expense/i })).toBeInTheDocument();
  });

  it('removes unnecessary descriptive prose across all business screens while preserving export buttons elsewhere', () => {
    const { rerender } = render(
      <CustomersScreen
        customers={[]}
        sites={[]}
        invoices={[]}
        onOpenSiteRecord={vi.fn()}
      />
    );
    expect(screen.getByRole('heading', { name: /^Customers$/i })).toBeInTheDocument();
    expect(screen.queryByText(/Duplicate Phone Protection Active/i)).toBeNull();

    rerender(
      <SiteListScreen
        sites={[makeSite()]}
        selectedYear={2026}
        onOpenNewSiteModal={vi.fn()}
        onEditSite={vi.fn()}
        onViewHistory={vi.fn()}
        onDeleteSite={vi.fn().mockResolvedValue(undefined)}
        onOpenBackup={vi.fn()}
      />
    );
    expect(screen.getByRole('heading', { name: /^Site Details$/i })).toBeInTheDocument();
    expect(screen.queryByText(/excludes superseded versions/i)).toBeNull();
    expect(screen.queryByText(/Customer Details Export/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /Export as Excel/i })).toBeNull();
    expect(screen.getByTestId('site-list-backup-btn')).toBeInTheDocument();

    rerender(
      <BillingScreen
        sites={[makeSite()]}
        invoices={[]}
        branding={DEFAULT_BUSINESS_BRANDING}
        onOpenSiteRecord={vi.fn()}
        onOpenBrandingSettings={vi.fn()}
      />
    );
    expect(screen.getByRole('heading', { name: /^Bill$/i })).toBeInTheDocument();
    expect(screen.queryByText(/Generate official invoices from Site Details/i)).toBeNull();

    rerender(
      <BrandingSettingsScreen
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );
    expect(screen.getByRole('heading', { name: /^Branding Settings$/i })).toBeInTheDocument();
    expect(screen.queryByText(/Changes persist securely across restarts/i)).toBeNull();

    rerender(
      <AccountsScreen
        selectedYear={2026}
        accounts={[makeAccount()]}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );
    expect(screen.getByRole('heading', { name: /^Daily Accounts$/i })).toBeInTheDocument();
    expect(screen.queryByText(/Official business operating costs vs personal/i)).toBeNull();
    expect(screen.queryByText(/Includes Wages \+ Tea \+ Bata/i)).toBeNull();
    expect(screen.queryByText(/do not double count here/i)).toBeNull();

    rerender(
      <ReportsScreen
        selectedYear={2026}
        sites={[makeSite()]}
        allSites={[makeSite()]}
        accounts={[makeAccount()]}
        customers={[]}
        invoices={[]}
        branding={DEFAULT_BUSINESS_BRANDING}
      />
    );
    expect(screen.getByRole('heading', { name: /^Reports$/i })).toBeInTheDocument();
    expect(screen.queryByText(/verified in integer paise/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Export Year 2026 Workbook/i })).toBeInTheDocument();

    rerender(
      <RemindersScreen
        annualReminders={[]}
        customReminders={[]}
        customers={[]}
        onSelectAnnualReminder={vi.fn()}
        onMarkAnnualRead={vi.fn()}
      />
    );
    expect(screen.getByRole('heading', { name: /^Reminders$/i })).toBeInTheDocument();
    expect(screen.queryByText(/Automatic annual tank cleaning anniversaries \+ custom/i)).toBeNull();

    rerender(
      <BackupScreen
        selectedYear={2026}
        sites={[makeSite()]}
        accounts={[makeAccount()]}
      />
    );
    expect(screen.getByRole('heading', { name: /^Backup$/i })).toBeInTheDocument();
    expect(screen.queryByText(/Owner Responsibility:/i)).toBeNull();
    expect(screen.queryByText(/Validates schema version, SHA-256 checksum/i)).toBeNull();
    expect(screen.getByRole('button', { name: /Download 2026 Excel \(\.xlsx\)/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export Complete JSON & SHA-256/i })).toBeInTheDocument();

    rerender(
      <RecycleBinScreen
        deletedSites={[]}
        onRestoreSite={vi.fn()}
      />
    );
    expect(screen.getByRole('heading', { name: /^Recycle Bin$/i })).toBeInTheDocument();
    expect(screen.queryByText(/held securely here for 30 days/i)).toBeNull();
  });

  it('removes decorative footers/subtitles from generated PDF and Excel reports while preserving formulas & totals', async () => {
    const site = makeSite();
    const account = makeAccount();
    const invoice = buildInvoicePreviewFromSite(site, DEFAULT_BUSINESS_BRANDING);

    const invText = extractPdfText(await generateInvoicePdfDocument(invoice));
    expect(invText).not.toContain('Thank you for your business!');

    const custPdfText = extractPdfText(
      await generateCustomerDetailsPdfDocument([site], '2026-06-01', '2026-06-30', DEFAULT_BUSINESS_BRANDING)
    );
    expect(custPdfText).not.toContain('Confidential Business Report');

    const ledPdfText = extractPdfText(
      await generateOfficialExpensesPdfDocument([account], '2026-06-01', '2026-06-30', DEFAULT_BUSINESS_BRANDING)
    );
    expect(ledPdfText).not.toContain('Confidential Business Report');

    const finPdfText = extractPdfText(
      await generateFinancialReportPdfDocument([site], [account], '2026-06-01', '2026-06-30', DEFAULT_BUSINESS_BRANDING)
    );
    expect(finPdfText).not.toContain('Active Site Collections');
    expect(finPdfText).not.toContain('Closing Balance = Total Income');

    const custWb = await buildCustomerDetailsRangeWorkbook([site], '2026-06-01', '2026-06-30', DEFAULT_BUSINESS_BRANDING);
    const custSheet = custWb.getWorksheet('Customer Details Export')!;
    expect(custSheet.getRow(2).getCell(1).value).toBe('Date');
    expect(custSheet.getRow(4).getCell(11).value).toEqual({ formula: 'SUM(K3:K3)', result: 4500 });

    const expWb = await buildOfficialExpensesRangeWorkbook([account], '2026-06-01', '2026-06-30', DEFAULT_BUSINESS_BRANDING);
    const expSheet = expWb.getWorksheet('Daily Accounts Ledger')!;
    expect(expSheet.getRow(2).getCell(1).value).toBe('Date');
    expect(expSheet.getRow(8).getCell(7).value).toEqual({ formula: 'SUMIF(B3:B7, "Official", G3:G7)', result: 800 });
    expect(expSheet.getRow(9).getCell(7).value).toEqual({ formula: 'SUMIF(B3:B7, "Personal", G3:G7)', result: 200 });
    expect(expSheet.getRow(10).getCell(7).value).toEqual({ formula: 'G8 + G9', result: 1000 });
  });
});
