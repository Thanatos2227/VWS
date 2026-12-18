// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { InvoicePreviewModal } from '../../src/components/billing/InvoicePreviewModal';
import { DEFAULT_BUSINESS_BRANDING } from '../../src/services/brandingService';
import { buildInvoicePreviewFromSite } from '../../src/services/invoiceService';
import { downloadInvoicePdf, generateInvoicePdfDocument } from '../../src/services/pdfService';
import { setThermalPrintHandlerForTesting } from '../../src/utils/thermalPrint';
import * as fileDownloaderModule from '../../src/utils/fileDownloader';
import type { InvoiceRecord, SiteRecord } from '../../src/types/database';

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

function makeLongReceiptSite(): SiteRecord {
  const id = 'site_thermal_1';
  return {
    id,
    sequenceNumber: 101,
    siteNumber: 15,
    year: 2026,
    calendarYear: 2026,
    customerId: 'VWS-CUS-000101',
    workDate: '2026-12-04',
    originalServiceDate: '2026-12-04',
    customerName: 'Sri Lakshmi Narayana Spinning & Export Industries Pvt Ltd Unit IV',
    location: 'SIPCOT Industrial Growth Centre, Phase II, Perundurai, Erode 638052',
    contactNumber: '9842199999',
    billNumber: 'VWS-101',
    paymentMode: 'GPay',
    totalTanks: 6,
    tanks: [
      { tankIndex: 1, tankType: 'OHT', length: 12, breadth: 10, height: 8, capacityLitres: 27184 },
      { tankIndex: 2, tankType: 'UG', length: 14, breadth: 10, height: 7, capacityLitres: 27750 },
      { tankIndex: 3, tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 },
      { tankIndex: 4, tankType: 'UG', length: 10, breadth: 10, height: 6, capacityLitres: 16990 },
      { tankIndex: 5, tankType: 'OHT', length: 8, breadth: 8, height: 6, capacityLitres: 10873 },
      { tankIndex: 6, tankType: 'UG', length: 15, breadth: 10, height: 8, capacityLitres: 33980 }
    ],
    billValuePaise: 1500000,
    discountPaise: 50000,
    finalValuePaise: 1450000,
    version: 1,
    originalRecordId: id,
    previousRecordId: null,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-12-04T11:20:00Z'),
    updatedAt: new Date('2026-12-04T11:20:00Z')
  };
}

function extractCompactPdfText(doc: { output: (type: 'arraybuffer') => ArrayBuffer }): string {
  return Buffer.from(doc.output('arraybuffer')).toString('latin1').replace(/[\s\u0000]+/g, '');
}

describe('Task 33 — Thermal Receipt Invoice Design, 80mm/58mm Printing & Due Removal', () => {
  beforeEach(() => {
    window.localStorage.clear();
    setThermalPrintHandlerForTesting(null);
  });

  afterEach(() => {
    cleanup();
    setThermalPrintHandlerForTesting(null);
    vi.restoreAllMocks();
  });

  it('1-7. Renders compact Thermal receipt preview with mandatory 6 columns (Qty, Details, Measurement, Capacity, Rate per Tank, Total), Paid Amount, ZERO Due Amount, zero TANKRO, right signature, and Thank You footer', () => {
    const legacyTaintedBranding = {
      ...DEFAULT_BUSINESS_BRANDING,
      businessName: 'TANKRO / Vetri Water Solutions',
      thankYouMessage: 'Thank you for your business!'
    };
    const invoice: InvoiceRecord = {
      ...buildInvoicePreviewFromSite(makeLongReceiptSite(), legacyTaintedBranding),
      paidPaise: 1000000,
      duePaise: 450000 // Even when internal duePaise > 0, Due Amount must NEVER be shown on customer invoice
    };

    render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={invoice}
        isDraftPreview={false}
        siteNumber={15}
      />
    );

    const printable = document.getElementById('vws-printable-invoice')!;
    expect(printable).toHaveAttribute('data-invoice-layout', 'thermal');
    expect(printable).toHaveAttribute('data-paper-size', '80mm');
    expect(printable.style.maxWidth).toBe('360px');

    // No Due Amount / Balance Due / TANKRO / Easy Bill Generator anywhere in preview
    expect(within(printable).queryByText(/Due Amount|Balance Due|Outstanding Amount|Balance Pending/i)).toBeNull();
    expect(within(printable).queryByText(/TANKRO/i)).toBeNull();
    expect(within(printable).queryByText(/Easy Bill Generator/i)).toBeNull();

    // Header, metadata (Invoice Date only in DD/MM/YYYY, zero time/AM/PM), 6-column table, totals, paid amount, services, signature, footer
    expect(within(printable).getAllByText(/VETRI WATER SOLUTIONS/i).length).toBeGreaterThanOrEqual(2);
    expect(within(printable).getByText('Service Bill')).toBeInTheDocument();
    expect(within(printable).queryByText(/TAX INVOICE/i)).toBeNull();
    expect(within(printable).getByText(/Receipt No\.:\s*/i)).toBeInTheDocument();
    expect(within(printable).getByText(/Receipt Date:\s*/i)).toBeInTheDocument();
    expect(within(printable).getByText('04/12/2026')).toBeInTheDocument();
    expect(within(printable).queryByText(/Date & Time|\b\d{1,2}:\d{2}(\s?(am|pm))?\b/i)).toBeNull();
    expect(within(printable).getByText('VWS-101')).toBeInTheDocument();
    expect(within(printable).getByText('#15')).toBeInTheDocument();

    const table = within(printable).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent?.trim())).toEqual([
      'Qty',
      'Details',
      'Measurement',
      'Capacity',
      'Rate per Tank',
      'Total'
    ]);
    expect(within(table).getAllByRole('row').slice(1)).toHaveLength(6);

    expect(screen.getByTestId('invoice-grand-total')).toHaveTextContent('₹14,500.00');
    expect(within(printable).getByText('Paid Amount')).toBeInTheDocument();
    expect(within(printable).getByText('₹10,000.00')).toBeInTheDocument();

    expect(screen.getByTestId('invoice-signature-section')).toHaveClass('flex', 'justify-end');
    expect(within(screen.getByTestId('invoice-signature-section')).getByText('AUTHORISED SIGNATORY')).toBeInTheDocument();
    expect(screen.getByTestId('invoice-footer-message')).toHaveTextContent(
      'Thank you for choosing Vetri Water Solutions.'
    );
  });

  it('8-12. Generates 80mm (default) and 58mm thermal PDFs with dynamic page height and zero truncated signature/footer or Due Amount', async () => {
    const invoice = {
      ...buildInvoicePreviewFromSite(makeLongReceiptSite(), DEFAULT_BUSINESS_BRANDING),
      paidPaise: 1200000,
      duePaise: 250000
    };

    const doc80 = await generateInvoicePdfDocument(invoice);
    expect(doc80.getNumberOfPages()).toBe(1);
    expect(Math.round(doc80.internal.pageSize.getWidth())).toBe(80);
    expect(doc80.internal.pageSize.getHeight()).toBeGreaterThan(135);

    const text80 = extractCompactPdfText(doc80);
    expect(text80).toContain('VETRIWATERSOLUTIONS');
    expect(text80).toContain('ServiceBill');
    expect(text80).toContain('ReceiptNo.:');
    expect(text80).toContain('ReceiptDate:');
    expect(text80).not.toContain('TAXINVOICE');
    expect(text80).not.toContain('InvoiceNo:');
    expect(text80).not.toContain('InvoiceDate:');
    expect(text80).toContain('04/12/2026');
    expect(text80).not.toContain('Date&Time');
    expect(text80).not.toMatch(/\d{1,2}:\d{2}(am|pm)?/i);
    expect(text80).toContain('14,500.00');
    expect(text80).toContain('PaidAmount');
    expect(text80).toContain('12,000.00');
    expect(text80).toContain('AUTHORISEDSIGNATORY');
    expect(text80).toContain('ThankyouforchoosingVetriWaterSolutions.');
    expect(text80).not.toContain('BalanceDue');
    expect(text80).not.toContain('DueAmount');
    expect(text80).not.toContain('TANKRO');

    const doc58 = await generateInvoicePdfDocument(invoice, { paperSize: '58mm' });
    expect(doc58.getNumberOfPages()).toBe(1);
    expect(Math.round(doc58.internal.pageSize.getWidth())).toBe(58);
    expect(doc58.internal.pageSize.getHeight()).toBeGreaterThan(135);

    const text58 = extractCompactPdfText(doc58);
    expect(text58).toContain('AUTHORISEDSIGNATORY');
    expect(text58).toContain('ThankyouforchoosingVetriWaterSolutions.');
    expect(text58).not.toContain('BalanceDue');
  });

  it('13-15. Switches between 80mm and 58mm in preview, propagates selected size to Download PDF, Print, and excludes Due Amount from WhatsApp share while preserving internal duePaise', async () => {
    const invoice: InvoiceRecord = {
      ...buildInvoicePreviewFromSite(makeLongReceiptSite(), DEFAULT_BUSINESS_BRANDING),
      paidPaise: 1000000,
      duePaise: 450000
    };

    const printSpy = vi.fn().mockResolvedValue({
      printed: true,
      method: 'ANDROID_PRINT_MANAGER',
      paperSize: '58mm'
    });
    setThermalPrintHandlerForTesting(printSpy);

    const saveSpy = vi.spyOn(fileDownloaderModule, 'saveFileToDevice').mockResolvedValue({
      success: true,
      saveMethod: 'BROWSER_DOWNLOAD',
      fileName: 'VWS_Invoice_VWS-101.pdf',
      mimeType: 'application/pdf'
    });
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={invoice}
        isDraftPreview={false}
      />
    );

    fireEvent.click(screen.getByTestId('paper-size-58mm'));
    const printable = document.getElementById('vws-printable-invoice')!;
    expect(printable).toHaveAttribute('data-paper-size', '58mm');
    expect(printable.style.maxWidth).toBe('290px');
    expect(window.localStorage.getItem('vws_thermal_paper_size')).toBe('58mm');

    // Trigger Print -> receives 58mm thermal PDF payload
    fireEvent.click(screen.getByRole('button', { name: /^Print$/i }));
    await waitFor(() => {
      expect(printSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          fileName: 'VWS_Invoice_VWS-101_58mm.pdf',
          layout: 'thermal',
          paperSize: '58mm'
        })
      );
    });

    // Trigger Download PDF -> uses exact file name VWS_Invoice_VWS-101.pdf
    fireEvent.click(screen.getByRole('button', { name: /^Download PDF$/i }));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        'VWS_Invoice_VWS-101.pdf',
        expect.any(Blob),
        'application/pdf',
        expect.objectContaining({ preventOverwrite: true })
      );
    });

    // Trigger WhatsApp -> includes Receipt Date DD/MM/YYYY only, excludes time & Due / Balance Due
    fireEvent.click(screen.getByRole('button', { name: /WhatsApp/i }));
    expect(openSpy).toHaveBeenCalledTimes(1);
    const waUrl = String(openSpy.mock.calls[0][0]);
    const decodedMsg = decodeURIComponent(waUrl.split('text=')[1] || '');
    expect(decodedMsg).toContain('Service Bill');
    expect(decodedMsg).toContain('Receipt No.: VWS-101');
    expect(decodedMsg).toContain('Receipt Date: 04/12/2026');
    expect(decodedMsg).not.toMatch(/\b\d{1,2}:\d{2}(\s?(am|pm))?\b/i);
    expect(decodedMsg).toContain('Grand Total');
    expect(decodedMsg).toContain('Paid Amount');
    expect(decodedMsg).not.toMatch(/Due|Balance Due/i);

    // Internal invoice record timestamp & duePaise untouched
    expect(invoice.invoiceDateTimeIso).toBeTruthy();
    expect(invoice.duePaise).toBe(450000);

    // Verify downloadInvoicePdf helper honors paperSize: '58mm'
    const directRes = await downloadInvoicePdf(invoice, { paperSize: '58mm' });
    expect(directRes.success).toBe(true);
  });

  it('16-20. Supports switching to Minimal layout with mandatory 6-column table, A4 Minimal PDF, Print propagation, and zero Due Amount', async () => {
    const invoice: InvoiceRecord = {
      ...buildInvoicePreviewFromSite(makeLongReceiptSite(), DEFAULT_BUSINESS_BRANDING),
      items: [
        ...buildInvoicePreviewFromSite(makeLongReceiptSite(), DEFAULT_BUSINESS_BRANDING).items.slice(0, 2),
        {
          tankIndex: 3,
          tankType: 'UG',
          description: 'Underground Sump (UG)',
          measurements: '',
          capacityLitres: 0,
          qty: 1,
          ratePaise: 250000,
          amountPaise: 250000
        }
      ],
      paidPaise: 900000,
      duePaise: 550000
    };

    const printSpy = vi.fn().mockResolvedValue({
      printed: true,
      method: 'ANDROID_PRINT_MANAGER',
      layout: 'minimal',
      paperSize: '80mm'
    });
    setThermalPrintHandlerForTesting(printSpy);

    render(
      <InvoicePreviewModal
        isOpen={true}
        onClose={vi.fn()}
        invoice={invoice}
        isDraftPreview={false}
        siteNumber={15}
      />
    );

    // Switch to Minimal layout
    fireEvent.click(screen.getByTestId('invoice-layout-minimal'));
    expect(window.localStorage.getItem('vws_invoice_layout_mode')).toBe('minimal');

    const printable = document.getElementById('vws-printable-invoice')!;
    expect(printable).toHaveAttribute('data-invoice-layout', 'minimal');
    expect(printable).toHaveAttribute('data-paper-size', 'a4');
    // Thermal paper size bar hides when Minimal A4 layout is active
    expect(screen.queryByTestId('paper-size-80mm')).toBeNull();

    // Same 6-column structure and missing measurement/capacity rendered cleanly as "—" (never invented)
    const table = within(printable).getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent?.trim())).toEqual([
      'Qty',
      'Details',
      'Measurement',
      'Capacity',
      'Rate per Tank',
      'Total'
    ]);
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[2]).getAllByRole('cell').map((c) => c.textContent?.trim())).toEqual([
      '1',
      'UG',
      '—',
      '—',
      '₹2,500.00',
      '₹2,500.00'
    ]);

    expect(within(printable).getByText(/Billed To/i)).toBeInTheDocument();
    expect(within(printable).getByText(/Service Bill/i)).toBeInTheDocument();
    expect(within(printable).getByText(/Receipt No\.:/i)).toBeInTheDocument();
    expect(within(printable).getAllByText(/Receipt Date:/i).length).toBeGreaterThanOrEqual(1);
    expect(within(printable).getAllByText('04/12/2026').length).toBeGreaterThanOrEqual(1);
    expect(within(printable).queryByText(/Date & Time|^Time:|\b\d{1,2}:\d{2}(\s?(am|pm))?\b/i)).toBeNull();
    expect(within(printable).getByTestId('invoice-grand-total')).toHaveTextContent('₹14,500.00');
    expect(within(printable).getByText('Paid Amount')).toBeInTheDocument();
    expect(within(printable).getByText('₹9,000.00')).toBeInTheDocument();
    expect(within(printable).queryByText(/Due Amount|Balance Due|Outstanding Amount|Balance Pending/i)).toBeNull();
    expect(within(printable).queryByText(/TANKRO/i)).toBeNull();
    expect(screen.getByTestId('invoice-signature-section')).toHaveClass('flex', 'justify-end');
    expect(screen.getByTestId('invoice-footer-message')).toHaveTextContent(
      'Thank you for choosing Vetri Water Solutions.'
    );

    // Trigger Print -> receives Minimal layout PDF payload
    fireEvent.click(screen.getByRole('button', { name: /^Print$/i }));
    await waitFor(() => {
      expect(printSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          fileName: 'VWS_Invoice_VWS-101_minimal.pdf',
          layout: 'minimal'
        })
      );
    });

    // Generate Minimal A4 PDF directly and verify readability, columns, zero Due Amount, signature & footer
    const minimalDoc = await generateInvoicePdfDocument(invoice, { layout: 'minimal' });
    expect(minimalDoc.getNumberOfPages()).toBe(1);
    expect(Math.round(minimalDoc.internal.pageSize.getWidth())).toBe(210);
    expect(Math.round(minimalDoc.internal.pageSize.getHeight())).toBe(297);
    const compactMinimal = extractCompactPdfText(minimalDoc);
    expect(compactMinimal).toContain('VETRIWATERSOLUTIONS');
    expect(compactMinimal).toContain('ServiceBill');
    expect(compactMinimal).toContain('ReceiptNo.:VWS-101');
    expect(compactMinimal).toContain('ReceiptDate:04/12/2026');
    expect(compactMinimal).not.toContain('TAXINVOICE');
    expect(compactMinimal).not.toContain('InvoiceDate:');
    expect(compactMinimal).not.toContain('Date&Time');
    expect(compactMinimal).not.toContain('Time:');
    expect(compactMinimal).not.toMatch(/\d{1,2}:\d{2}(am|pm)?/i);
    expect(compactMinimal).toContain('BILLEDTO');
    expect(compactMinimal).toContain('Qty');
    expect(compactMinimal).toContain('Details');
    expect(compactMinimal).toContain('Measurement');
    expect(compactMinimal).toContain('Capacity');
    expect(compactMinimal).toContain('RateperTank');
    expect(compactMinimal).toContain('Total');
    expect(compactMinimal).toContain('14,500.00');
    expect(compactMinimal).toContain('PaidAmount');
    expect(compactMinimal).toContain('9,000.00');
    expect(compactMinimal).toContain('AUTHORISEDSIGNATORY');
    expect(compactMinimal).toContain('ThankyouforchoosingVetriWaterSolutions.');
    expect(compactMinimal).not.toContain('BalanceDue');
    expect(compactMinimal).not.toContain('DueAmount');
    expect(compactMinimal).not.toContain('TANKRO');

    // Internal balance unchanged
    expect(invoice.duePaise).toBe(550000);
  });
});
