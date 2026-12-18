// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { DashboardScreen } from '../../src/components/dashboard/DashboardScreen';
import { InvoicePreviewModal } from '../../src/components/billing/InvoicePreviewModal';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { buildInvoicePreviewFromSite } from '../../src/services/invoiceService';
import { downloadInvoicePdf, generateInvoicePdfDocument } from '../../src/services/pdfService';
import * as fileDownloaderModule from '../../src/utils/fileDownloader';
import {
  computeInvoiceRowTotalPaise,
  formatAmountInWordsINR,
  formatTankCapacityDisplay,
  formatTankMeasurementDisplay
} from '../../src/utils/invoiceMath';
import type { InvoiceRecord, SiteRecord } from '../../src/types/database';

vi.mock('../../src/services/pdfFontService', () => ({
  registerCalibriFont: vi.fn().mockResolvedValue('Calibri')
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    isPluginAvailable: vi.fn(() => false)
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

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeMultiTankSite(overrides: Partial<SiteRecord> = {}): SiteRecord {
  const id = overrides.id || 'site_sec10_1';
  return {
    id,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000010',
    workDate: '2026-09-10',
    originalServiceDate: '2026-09-10',
    customerName: 'Kaveri Spinning Mills',
    location: 'Perundurai, Erode',
    contactNumber: '9842100010',
    billNumber: 'VWS-910',
    paymentMode: 'Online',
    totalTanks: 2,
    tanks: [
      { tankIndex: 1, tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 },
      { tankIndex: 2, tankType: 'UG', length: 12, breadth: 8, height: 6, capacityLitres: 16310 }
    ],
    billValuePaise: 500000,
    discountPaise: 50000,
    finalValuePaise: 450000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-09-10T10:15:00Z'),
    updatedAt: new Date('2026-09-10T10:15:00Z'),
    ...overrides
  };
}

describe('Task 28 Section 10 — Official VWS Orange Invoice Preview & PDF', () => {
  it('formats Indian Rupee Amount in Words, measurements, capacities, and Qty × Rate per Tank accurately', () => {
    expect(formatAmountInWordsINR(0)).toBe('Rupees Zero Only');
    expect(formatAmountInWordsINR(450000)).toBe('Rupees Four Thousand Five Hundred Only');
    expect(formatAmountInWordsINR(4200000)).toBe('Rupees Forty Two Thousand Only');
    expect(formatAmountInWordsINR(1250050)).toBe('Rupees Twelve Thousand Five Hundred and Fifty Paise Only');
    expect(formatAmountInWordsINR(15000000)).toBe('Rupees One Lakh Fifty Thousand Only');

    expect(formatTankMeasurementDisplay('10x8x6 ft')).toBe('10 × 8 × 6 ft');
    expect(formatTankMeasurementDisplay('')).toBe('—');
    expect(formatTankCapacityDisplay(13592)).toBe('13,592 L');
    expect(formatTankCapacityDisplay(0)).toBe('—');

    expect(computeInvoiceRowTotalPaise({ qty: 2, ratePaise: 1500000, amountPaise: 3000000 })).toBe(3000000);
  });

  it('renders 6-column tank table, orange Grand Total, Amount in Words, RIGHT-aligned signature, and all actions in InvoicePreviewModal', () => {
    const invoice = buildInvoicePreviewFromSite(makeMultiTankSite(), DEFAULT_BUSINESS_BRANDING);
    render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={invoice}
        isDraftPreview={false}
      />
    );

    const printable = document.getElementById('vws-printable-invoice')!;
    expect(printable).toBeInTheDocument();
    expect(within(printable).getByText('Service Bill')).toBeInTheDocument();
    expect(within(printable).queryByText(/TAX INVOICE/i)).toBeNull();
    expect(within(printable).getByText('VWS-910')).toBeInTheDocument();
    expect(within(printable).getByText('Kaveri Spinning Mills')).toBeInTheDocument();

    const table = within(printable).getByRole('table');
    const headers = within(table).getAllByRole('columnheader').map((h) => h.textContent?.trim());
    expect(headers).toEqual(['Qty', 'Details', 'Measurement', 'Capacity', 'Rate per Tank', 'Total']);

    const bodyRows = within(table).getAllByRole('row').slice(1);
    expect(bodyRows).toHaveLength(2);
    expect(within(bodyRows[0]).getAllByRole('cell').map((c) => c.textContent?.trim())).toEqual([
      '1',
      'OHT',
      '10 × 8 × 6 ft',
      '13,592 L',
      '₹2,272.76',
      '₹2,272.76'
    ]);
    expect(within(bodyRows[1]).getAllByRole('cell').map((c) => c.textContent?.trim())).toEqual([
      '1',
      'UG',
      '12 × 8 × 6 ft',
      '16,310 L',
      '₹2,727.24',
      '₹2,727.24'
    ]);

    expect(screen.getByTestId('invoice-amount-in-words')).toHaveTextContent(
      'Rupees Four Thousand Five Hundred Only'
    );
    expect(screen.getByTestId('invoice-grand-total')).toHaveTextContent('₹4,500.00');
    expect(within(printable).getByText('Paid Amount')).toBeInTheDocument();
    expect(within(printable).queryByText(/Balance Due|Due Amount|Outstanding Amount|Balance Pending/i)).toBeNull();

    // Right-aligned AUTHORISED SIGNATORY and left-aligned Our Service on SAME horizontal row
    const sigRow = screen.getByTestId('invoice-service-signature-row');
    expect(sigRow).toHaveClass('flex', 'flex-row', 'items-start', 'justify-between');
    expect(within(sigRow).getByTestId('invoice-our-service')).toHaveTextContent(/Our Service/i);
    const sigSection = screen.getByTestId('invoice-signature-section');
    expect(sigSection).toHaveClass('flex', 'justify-end');
    const sigTexts = within(sigSection).getAllByText(/AUTHORISED SIGNATORY/i);
    expect(sigTexts).toHaveLength(1);
    expect(within(sigSection).getByText(/Vetri Water Solutions/i)).toBeInTheDocument();
    expect(within(printable).queryByText(/Easy Bill Generator/i)).toBeNull();
    expect(within(printable).queryByText(/TANKRO/i)).toBeNull();

    // Print, Download PDF, Share PDF, and WhatsApp buttons are all present
    expect(screen.getByRole('button', { name: /^Print$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /WhatsApp/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Share PDF/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download PDF/i })).toBeInTheDocument();

    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: /^Print$/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);

    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    fireEvent.click(screen.getByRole('button', { name: /WhatsApp/i }));
    expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining('https://wa.me/919842100010'),
      '_blank',
      'noopener,noreferrer'
    );
  });

  it('supports Qty > 1 calculation (Qty × Rate per Tank) and matches preview layout in generated PDF', async () => {
    const groupedInvoice: InvoiceRecord = {
      ...buildInvoicePreviewFromSite(makeMultiTankSite(), DEFAULT_BUSINESS_BRANDING),
      items: [
        {
          tankIndex: 1,
          tankType: 'UG',
          description: 'Underground Sump (UG)',
          measurements: '10x8x6 ft',
          capacityLitres: 4000,
          qty: 2,
          ratePaise: 1500000,
          amountPaise: 3000000
        }
      ],
      subtotalPaise: 3000000,
      discountPaise: 0,
      totalPaise: 3000000,
      paidPaise: 3000000,
      duePaise: 0
    };

    const doc = await generateInvoicePdfDocument(groupedInvoice);
    const pdfRaw = Buffer.from(doc.output('arraybuffer')).toString('latin1');
    const compact = pdfRaw.replace(/[\s\u0000]+/g, '');

    expect(compact).toContain('ServiceBill');
    expect(compact).not.toContain('TAXINVOICE');
    expect(compact).toContain('Qty');
    expect(compact).toContain('Details');
    expect(compact).toContain('Measurement');
    expect(compact).toContain('Capacity');
    expect(compact).toContain('Rateper');
    expect(compact).toContain('Total');
    expect(compact).toContain('10×8×6ft');
    expect(compact).toContain('4,000L');
    expect(compact).toContain('AUTHORISEDSIGNATORY');
    expect(compact).toContain('VETRIWATERSOLUTIONS');
    expect(compact).toContain('RupeesThirtyThousandOnly');
    expect(compact).toContain('30,000.00');
    expect(compact).not.toContain('BalanceDue');
    expect(compact).not.toContain('EasyBillGenerator');
    expect(compact).toContain('OurService');
  });

  it('downloads selected invoice PDF cleanly as VWS_Invoice_INV-0001.pdf, prevents overwriting on Android, and stays enabled when Dashboard Download is removed', async () => {
    const { unmount } = render(
      <DashboardScreen
        selectedYear={2026}
        sites={[makeMultiTankSite()]}
        allSites={[makeMultiTankSite()]}
        accounts={[]}
        onOpenNewSiteModal={vi.fn()}
        onOpenAccountsEntry={vi.fn()}
        onNavigateToTab={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: /Download/i })).toBeNull();
    unmount();

    const inv0001 = buildInvoicePreviewFromSite(
      makeMultiTankSite({ billNumber: 'INV-0001' }),
      DEFAULT_BUSINESS_BRANDING
    );

    const saveSpy = vi.spyOn(fileDownloaderModule, 'saveFileToDevice').mockResolvedValue({
      success: true,
      saveMethod: 'BROWSER_DOWNLOAD',
      fileName: 'VWS_Invoice_INV-0001.pdf',
      mimeType: 'application/pdf'
    });

    render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={inv0001}
        isDraftPreview={false}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /^Download PDF$/i }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        'VWS_Invoice_INV-0001.pdf',
        expect.any(Blob),
        'application/pdf',
        expect.objectContaining({ preventOverwrite: true })
      );
    });
    expect(screen.getByText(/Downloaded "VWS_Invoice_INV-0001\.pdf"/i)).toBeInTheDocument();

    // Native Android offline overwrite prevention check
    saveSpy.mockRestore();
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.stat)
      .mockResolvedValueOnce({ type: 'file', size: 1200, ctime: 1, mtime: 1, uri: 'file:///existing.pdf' })
      .mockRejectedValueOnce(new Error('ENOENT'));
    const writeSpy = vi.mocked(Filesystem.writeFile).mockResolvedValue({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/VWS_Invoice_INV-0001_(1).pdf'
    });

    const nativeRes = await downloadInvoicePdf(inv0001);
    expect(nativeRes.success).toBe(true);
    expect(nativeRes.fileName).toBe('VWS_Invoice_INV-0001_(1).pdf');
    expect(writeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'VWS_Backups/VWS_Invoice_INV-0001_(1).pdf',
        directory: Directory.Documents
      })
    );
  });
});
