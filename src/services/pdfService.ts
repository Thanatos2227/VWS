import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  BusinessBrandingConfig,
  DailyAccountsRecord,
  InvoiceRecord,
  SiteRecord
} from '../types/database';
import { formatIndianRupees, toRupees } from '../utils/money';
import {
  buildDailyLedgerExportSummary,
  LedgerExpenseEntry,
  validateDateRange
} from '../utils/ledgerExport';
import {
  FileSaveResult,
  SaveFileOptions,
  saveFileToDevice
} from '../utils/fileDownloader';
import { registerCalibriFont } from './pdfFontService';
import { filterActiveSitesByDateRange } from './excelService';
import { DEFAULT_BUSINESS_BRANDING, normalizeBusinessBranding } from './brandingService';

function formatPdfCurrency(rupees: number, usesCalibri: boolean): string {
  const formatted = formatIndianRupees(rupees);
  return usesCalibri ? formatted : formatted.replace('₹', 'Rs. ');
}

function getImageFormatFromDataUrl(dataUrl: string): 'PNG' | 'JPEG' | 'WEBP' {
  if (/^data:image\/(jpeg|jpg)/i.test(dataUrl)) return 'JPEG';
  if (/^data:image\/webp/i.test(dataUrl)) return 'WEBP';
  return 'PNG';
}

function safeAddDataUrlImage(
  doc: jsPDF,
  dataUrl: string | null | undefined,
  x: number,
  y: number,
  maxW: number,
  maxH: number
): boolean {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return false;
  try {
    const props = doc.getImageProperties(dataUrl);
    const scale = Math.min(maxW / Math.max(1, props.width), maxH / Math.max(1, props.height));
    const w = props.width * scale;
    const h = props.height * scale;
    doc.addImage(dataUrl, getImageFormatFromDataUrl(dataUrl), x, y, w, h, undefined, 'FAST');
    return true;
  } catch {
    return false;
  }
}

function formatInvoiceDateTimeSafe(invoiceDateTimeIso?: string, invoiceDate?: string): string {
  const raw = invoiceDateTimeIso || invoiceDate || '';
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short'
    });
  }
  return invoiceDate || 'N/A';
}

function buildSafeInvoicePdfFileName(invoiceNumber: string): string {
  const sanitized = String(invoiceNumber || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const safeNum = sanitized || 'Bill';
  return `VWS_Invoice_${safeNum}.pdf`;
}

export async function generateInvoicePdfDocument(invoice: InvoiceRecord): Promise<jsPDF> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const fontName = await registerCalibriFont(doc);
  const usesCalibri = fontName === 'Calibri';
  const branding = normalizeBusinessBranding(invoice.brandingSnapshot || DEFAULT_BUSINESS_BRANDING);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  const footerReservedBottom = 26;

  // Top Header Band
  doc.setFillColor(2, 132, 199); // VWS Sky-600
  doc.rect(0, 0, pageWidth, 4, 'F');

  let headerTextX = margin;
  const logoDrawn = branding.logoDataUrl
    ? safeAddDataUrlImage(doc, branding.logoDataUrl, margin, 10, 26, 20)
    : false;
  if (logoDrawn) {
    headerTextX = margin + 30;
  } else {
    doc.setFillColor(2, 132, 199);
    doc.roundedRect(margin, 10, 16, 16, 3, 3, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont(fontName, 'bold');
    doc.setFontSize(11);
    doc.text('VWS', margin + 8, 19.5, { align: 'center' });
    headerTextX = margin + 20;
  }

  const rightColMaxW = 64;
  const leftColMaxW = Math.max(52, pageWidth - margin - headerTextX - rightColMaxW - 4);

  let leftY = 14.5;
  doc.setTextColor(15, 23, 42);
  doc.setFont(fontName, 'bold');
  doc.setFontSize(15.5);
  const titleLines = doc.splitTextToSize(
    branding.brandTagline || branding.businessName,
    leftColMaxW
  ) as string[];
  doc.text(titleLines, headerTextX, leftY);
  leftY += titleLines.length * 5.6;

  if (branding.franchiseLabel) {
    doc.setFont(fontName, 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(3, 105, 161);
    const franchiseLines = doc.splitTextToSize(branding.franchiseLabel, leftColMaxW) as string[];
    doc.text(franchiseLines, headerTextX, leftY);
    leftY += franchiseLines.length * 4.5;
  }

  doc.setFont(fontName, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  const areaLines = doc.splitTextToSize(branding.serviceAreas, leftColMaxW) as string[];
  doc.text(areaLines, headerTextX, leftY);
  leftY += areaLines.length * 4.3;

  doc.text(`Phone: ${branding.phoneNumber}`, headerTextX, leftY);
  leftY += 4.5;

  // Right side INVOICE title
  doc.setFont(fontName, 'bold');
  doc.setFontSize(20);
  doc.setTextColor(2, 132, 199);
  doc.text('INVOICE', pageWidth - margin, 16, { align: 'right' });

  let rightY = 22;
  doc.setFont(fontName, 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(51, 65, 85);
  const invNoLines = doc.splitTextToSize(
    `Invoice No: ${invoice.invoiceNumber || 'N/A'}`,
    rightColMaxW
  ) as string[];
  invNoLines.forEach((line) => {
    doc.text(line, pageWidth - margin, rightY, { align: 'right' });
    rightY += 4.6;
  });

  const dateDisplay = formatInvoiceDateTimeSafe(invoice.invoiceDateTimeIso, invoice.invoiceDate);
  doc.text(`Date & Time: ${dateDisplay}`, pageWidth - margin, rightY, { align: 'right' });
  rightY += 4.6;
  doc.text(`Work Date: ${invoice.invoiceDate || 'N/A'}`, pageWidth - margin, rightY, { align: 'right' });
  rightY += 4.5;

  const dividerY = Math.max(36, leftY + 1, rightY + 1, logoDrawn ? 32 : 28);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(margin, dividerY, pageWidth - margin, dividerY);

  // Bill To Card with adaptive wrapping so long names/locations never clip or collide
  const cardY = dividerY + 4;
  const cardLeftMaxW = contentWidth * 0.62 - 6;
  const cardRightMaxW = contentWidth * 0.38 - 6;

  doc.setFont(fontName, 'bold');
  doc.setFontSize(11);
  const custNameLines = doc.splitTextToSize(invoice.customerName || 'Customer', cardLeftMaxW) as string[];

  doc.setFont(fontName, 'normal');
  doc.setFontSize(9.5);
  const custLocLines = doc.splitTextToSize(
    `Location: ${invoice.customerLocation || 'N/A'}`,
    cardLeftMaxW
  ) as string[];
  const custMobileLines = doc.splitTextToSize(
    `Mobile: ${invoice.customerContact || 'N/A'}`,
    cardLeftMaxW
  ) as string[];

  const leftCardContentH =
    9.5 + custNameLines.length * 4.8 + custLocLines.length * 4.3 + custMobileLines.length * 4.3 + 2.5;
  const rightCardContentH = 22;
  const cardHeight = Math.max(24, leftCardContentH, rightCardContentH);

  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, cardY, contentWidth, cardHeight, 2, 2, 'FD');

  doc.setFont(fontName, 'bold');
  doc.setFontSize(9);
  doc.setTextColor(3, 105, 161);
  doc.text('BILL TO (CUSTOMER DETAILS)', margin + 4, cardY + 5.5);
  doc.text(
    doc.splitTextToSize(`Customer ID: ${invoice.customerId || 'Unassigned'}`, cardRightMaxW) as string[],
    pageWidth - margin - 4,
    cardY + 5.5,
    { align: 'right' }
  );

  let cardTextY = cardY + 11.2;
  doc.setFont(fontName, 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(custNameLines, margin + 4, cardTextY);
  cardTextY += custNameLines.length * 4.8;

  doc.setFont(fontName, 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  doc.text(custLocLines, margin + 4, cardTextY);
  cardTextY += custLocLines.length * 4.3;
  doc.text(custMobileLines, margin + 4, cardTextY);

  doc.setFont(fontName, 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`Payment Mode: ${invoice.paymentMode}`, pageWidth - margin - 4, cardY + 11.5, { align: 'right' });
  doc.setFont(fontName, 'normal');
  doc.setTextColor(22, 163, 74);
  doc.text('Status: Paid in Full', pageWidth - margin - 4, cardY + 17, { align: 'right' });

  // Itemized Table
  const tableRows =
    invoice.items.length > 0
      ? invoice.items.map((item) => [
          item.description,
          String(item.qty),
          formatPdfCurrency(toRupees(item.ratePaise), usesCalibri),
          formatPdfCurrency(toRupees(item.amountPaise), usesCalibri)
        ])
      : [['Tank Cleaning Service', '1', formatPdfCurrency(toRupees(invoice.subtotalPaise), usesCalibri), formatPdfCurrency(toRupees(invoice.subtotalPaise), usesCalibri)]];

  autoTable(doc, {
    startY: cardY + cardHeight + 5,
    margin: { top: 18, left: margin, right: margin, bottom: 22 },
    showHead: 'everyPage',
    head: [['Item', 'Qty', 'Rate', 'Amount']],
    body: tableRows,
    styles: {
      font: fontName,
      fontSize: 9.5,
      cellPadding: 3.5,
      overflow: 'linebreak',
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.25
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold',
      fillColor: [2, 132, 199],
      textColor: [255, 255, 255],
      fontSize: 10
    },
    columnStyles: {
      0: { cellWidth: 'auto', halign: 'left' },
      1: { cellWidth: 16, halign: 'center' },
      2: { cellWidth: 34, halign: 'right' },
      3: { cellWidth: 34, halign: 'right', fontStyle: 'bold' }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  const tableEndY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 120;
  let totalsY = tableEndY + 8;

  // Totals Block (Right aligned)
  const totalsBoxX = pageWidth - margin - 76;
  const totalsBoxW = 76;
  const totalsLines: Array<{ label: string; value: string; bold?: boolean; accent?: boolean }> = [
    { label: 'Subtotal', value: formatPdfCurrency(toRupees(invoice.subtotalPaise), usesCalibri) }
  ];
  if (invoice.discountPaise > 0) {
    totalsLines.push({
      label: 'Discount',
      value: `- ${formatPdfCurrency(toRupees(invoice.discountPaise), usesCalibri)}`
    });
  }
  totalsLines.push(
    { label: 'Total', value: formatPdfCurrency(toRupees(invoice.totalPaise), usesCalibri), bold: true, accent: true },
    { label: 'Paid', value: formatPdfCurrency(toRupees(invoice.paidPaise), usesCalibri), bold: true },
    { label: 'Due', value: formatPdfCurrency(toRupees(invoice.duePaise), usesCalibri), bold: true }
  );

  const totalsBoxH = totalsLines.length * 7 + 5;
  if (totalsY + totalsBoxH > pageHeight - footerReservedBottom) {
    doc.addPage();
    totalsY = 20;
  }

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(totalsBoxX, totalsY, totalsBoxW, totalsBoxH, 2, 2, 'FD');

  let lineY = totalsY + 6;
  totalsLines.forEach((entry) => {
    doc.setFont(fontName, entry.bold ? 'bold' : 'normal');
    doc.setFontSize(entry.accent ? 11 : 9.5);
    if (entry.accent) {
      doc.setTextColor(3, 105, 161);
    } else {
      doc.setTextColor(15, 23, 42);
    }
    doc.text(entry.label, totalsBoxX + 4, lineY);
    doc.text(entry.value, totalsBoxX + totalsBoxW - 4, lineY, { align: 'right' });
    lineY += 7;
  });

  // Footer Section: Our Services (left) + Authorized Signatory (right)
  const wrappedServices = branding.servicesList.map((srv) =>
    doc.splitTextToSize(`• ${srv}`, contentWidth - 62) as string[]
  );
  const serviceLineCount = wrappedServices.reduce((sum, lines) => sum + lines.length, 0);
  const servicesBlockH = 9 + serviceLineCount * 4.8;
  const sigBlockH = 26;
  const footerBlockH = Math.max(servicesBlockH, sigBlockH);

  let footerStartY = Math.max(lineY + 10, 210);
  if (footerStartY + footerBlockH > pageHeight - footerReservedBottom) {
    if (lineY + 10 + footerBlockH <= pageHeight - footerReservedBottom) {
      footerStartY = lineY + 10;
    } else {
      doc.addPage();
      footerStartY = 22;
    }
  }

  doc.setDrawColor(226, 232, 240);
  doc.line(margin, footerStartY - 4, pageWidth - margin, footerStartY - 4);

  doc.setFont(fontName, 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Our Services:', margin, footerStartY + 2);

  doc.setFont(fontName, 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  let serviceY = footerStartY + 7.5;
  wrappedServices.forEach((lines) => {
    doc.text(lines, margin + 2, serviceY);
    serviceY += lines.length * 4.8;
  });

  // Authorized Signature on Right
  const sigRightX = pageWidth - margin;
  if (branding.signatureDataUrl) {
    safeAddDataUrlImage(doc, branding.signatureDataUrl, sigRightX - 42, footerStartY, 42, 16);
  }
  doc.setDrawColor(148, 163, 184);
  doc.line(sigRightX - 46, footerStartY + 18, sigRightX, footerStartY + 18);
  doc.setFont(fontName, 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(branding.authorizedSignatoryLabel || 'Authorized Signatory', sigRightX, footerStartY + 23, {
    align: 'right'
  });

  // Bottom Thank-you & Branding Bar on final page
  const bottomY = pageHeight - 22;
  doc.setFont(fontName, 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(2, 132, 199);
  doc.text(branding.thankYouMessage || 'Thank you for your business!', pageWidth / 2, bottomY, {
    align: 'center'
  });
  doc.setFont(fontName, 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  const contactLine = doc.splitTextToSize(
    `${branding.businessName} • ${branding.serviceAreas} • Ph: ${branding.phoneNumber}`,
    contentWidth
  ) as string[];
  doc.text(contactLine[0] || branding.businessName, pageWidth / 2, bottomY + 5, {
    align: 'center'
  });

  // Apply consistent continuation headers & Page X of Y numbering across all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    if (i > 1) {
      doc.setFillColor(2, 132, 199);
      doc.rect(0, 0, pageWidth, 3, 'F');
      doc.setFont(fontName, 'bold');
      doc.setFontSize(9);
      doc.setTextColor(3, 105, 161);
      doc.text(
        `${branding.businessName} — Invoice #${invoice.invoiceNumber} (Continued)`,
        margin,
        11
      );
      doc.setFont(fontName, 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(invoice.customerName || '', pageWidth - margin, 11, { align: 'right' });
    }
    doc.setFont(fontName, 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Invoice #${invoice.invoiceNumber || 'N/A'}`, margin, pageHeight - 8);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 8, { align: 'right' });
  }

  return doc;
}

export async function generateInvoicePdfBlob(invoice: InvoiceRecord): Promise<Blob> {
  const doc = await generateInvoicePdfDocument(invoice);
  return doc.output('blob');
}

export async function downloadInvoicePdf(
  invoice: InvoiceRecord,
  options?: SaveFileOptions
): Promise<FileSaveResult> {
  const blob = await generateInvoicePdfBlob(invoice);
  const fileName = buildSafeInvoicePdfFileName(invoice.invoiceNumber);
  const res = await saveFileToDevice(fileName, blob, 'application/pdf', {
    ...options,
    preventOverwrite: options?.preventOverwrite ?? true
  });
  if (!res.success) {
    throw new Error(res.error || 'Failed to save Invoice PDF.');
  }
  return res;
}

function addLandscapeReportHeader(
  doc: jsPDF,
  fontName: 'Calibri' | 'helvetica',
  title: string,
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 12;

  let textX = margin;
  if (branding.logoDataUrl) {
    safeAddDataUrlImage(doc, branding.logoDataUrl, margin, 8, 22, 14);
    textX = margin + 25;
  }

  doc.setFont(fontName, 'bold');
  doc.setFontSize(14);
  doc.setTextColor(2, 132, 199);
  doc.text(branding.businessName.toUpperCase(), textX, 13);

  doc.setFont(fontName, 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(title, textX, 18.5);

  doc.setFont(fontName, 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Date Range: ${startDate} to ${endDate}   •   ${branding.serviceAreas}   •   Ph: ${branding.phoneNumber}`,
    pageWidth - margin,
    13,
    { align: 'right' }
  );
  doc.text(`Generated: ${new Date().toLocaleDateString('en-IN')}`, pageWidth - margin, 18.5, {
    align: 'right'
  });

  doc.setDrawColor(203, 213, 225);
  doc.line(margin, 23, pageWidth - margin, 23);
  return 27;
}

function applyLandscapePageNumbers(doc: jsPDF, fontName: 'Calibri' | 'helvetica'): void {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont(fontName, 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - 12, pageHeight - 7, { align: 'right' });
    doc.text('Vetri Water Solutions — Confidential Business Report', 12, pageHeight - 7);
  }
}

export async function generateCustomerDetailsPdfDocument(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<jsPDF> {
  const filtered = filterActiveSitesByDateRange(sites, startDate, endDate);
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const fontName = await registerCalibriFont(doc);
  const usesCalibri = fontName === 'Calibri';
  const margin = 12;

  const startY = addLandscapeReportHeader(
    doc,
    fontName,
    'CUSTOMER DETAILS & SITE BILLING REPORT',
    startDate,
    endDate,
    branding
  );

  let grossSum = 0;
  let discountSum = 0;
  let finalSum = 0;

  const bodyRows = filtered.map((s) => {
    const gross = toRupees(s.billValuePaise);
    const disc = toRupees(s.discountPaise);
    const finalVal = toRupees(s.finalValuePaise);
    grossSum += gross;
    discountSum += disc;
    finalSum += finalVal;

    const tankTypes = s.tanks.map((t) => t.tankType).join('\n');
    const dims = s.tanks.map((t) => `${t.length}x${t.breadth}x${t.height} ft`).join('\n');
    const caps = s.tanks.map((t) => `${t.capacityLitres.toLocaleString('en-IN')} L`).join('\n');

    return [
      s.workDate,
      s.customerId || '-',
      s.billNumber,
      s.customerName,
      s.location,
      s.contactNumber,
      String(s.totalTanks),
      tankTypes,
      dims,
      caps,
      formatPdfCurrency(gross, usesCalibri),
      formatPdfCurrency(disc, usesCalibri),
      formatPdfCurrency(finalVal, usesCalibri),
      s.paymentMode
    ];
  });

  autoTable(doc, {
    startY,
    margin: { left: margin, right: margin, bottom: 14 },
    showHead: 'everyPage',
    head: [
      [
        'Date',
        'Cust. ID',
        'Bill No.',
        'Customer Name',
        'Location',
        'Contact',
        'Tanks',
        'Type',
        'Measurements',
        'Capacity (L)',
        'Gross (₹)',
        'Disc (₹)',
        'Final (₹)',
        'Mode'
      ]
    ],
    body:
      bodyRows.length > 0
        ? bodyRows
        : [['—', '—', '—', 'No customer site records found in selected date range', '', '', '', '', '', '', '', '', '', '']],
    styles: {
      font: fontName,
      fontSize: 8,
      cellPadding: 2,
      overflow: 'linebreak',
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold',
      fillColor: [2, 132, 199],
      textColor: [255, 255, 255],
      fontSize: 8.5
    },
    columnStyles: {
      0: { cellWidth: 18 },
      1: { cellWidth: 24 },
      2: { cellWidth: 16 },
      3: { cellWidth: 28 },
      4: { cellWidth: 26 },
      5: { cellWidth: 21 },
      6: { cellWidth: 10, halign: 'center' },
      7: { cellWidth: 12 },
      8: { cellWidth: 22 },
      9: { cellWidth: 20 },
      10: { cellWidth: 20, halign: 'right' },
      11: { cellWidth: 18, halign: 'right' },
      12: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
      13: { cellWidth: 16, halign: 'center' }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  const endY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 20;
  const summaryY = endY + 6 > doc.internal.pageSize.getHeight() - 22 ? (doc.addPage(), 20) : endY + 6;

  doc.setFillColor(241, 245, 249);
  doc.roundedRect(margin, summaryY, doc.internal.pageSize.getWidth() - margin * 2, 12, 2, 2, 'F');
  doc.setFont(fontName, 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Total Active Sites: ${filtered.length}   |   Gross: ${formatPdfCurrency(grossSum, usesCalibri)}   |   Discounts: ${formatPdfCurrency(discountSum, usesCalibri)}   |   Final Net Billing: ${formatPdfCurrency(finalSum, usesCalibri)}`,
    margin + 4,
    summaryY + 7.5
  );

  applyLandscapePageNumbers(doc, fontName);
  return doc;
}

export async function generateCustomerDetailsPdfBlob(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<Blob> {
  const doc = await generateCustomerDetailsPdfDocument(sites, startDate, endDate, branding);
  return doc.output('blob');
}

export async function downloadCustomerDetailsRangePdf(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<void> {
  const blob = await generateCustomerDetailsPdfBlob(sites, startDate, endDate, branding);
  const res = await saveFileToDevice(
    `VWS_Customer_Details_${startDate}_to_${endDate}.pdf`,
    blob,
    'application/pdf'
  );
  if (!res.success) {
    throw new Error(res.error || 'Failed to save Customer Details PDF.');
  }
}

export type DailyLedgerExpenseLine = LedgerExpenseEntry;

export interface OfficialExpenseLine {
  date: string;
  classification: 'Official' | 'Personal';
  category: string;
  details: string;
  staffCount: string;
  notes: string;
  amountPaise: number;
  amountRupees: number;
  paymentMode: string;
}

export function flattenOfficialExpensesForRange(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string
): OfficialExpenseLine[] {
  const summary = buildDailyLedgerExportSummary(accounts, startDate, endDate);
  return summary.allEntries.map((entry) => ({
    date: entry.date,
    classification: entry.classification,
    category: entry.category,
    details: entry.details,
    staffCount: entry.staffCount,
    notes: entry.notes,
    amountPaise: entry.amountPaise,
    amountRupees: entry.amountRupees,
    paymentMode: entry.paymentMode
  }));
}

function getLastAutoTableY(doc: jsPDF, fallbackY: number): number {
  return (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || fallbackY;
}

export async function generateOfficialExpensesPdfDocument(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<jsPDF> {
  const summary = buildDailyLedgerExportSummary(accounts, startDate, endDate);
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const fontName = await registerCalibriFont(doc);
  const usesCalibri = fontName === 'Calibri';
  const margin = 12;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;

  const ensureSpace = (currentY: number, neededHeight: number): number => {
    if (currentY + neededHeight > pageHeight - 16) {
      doc.addPage();
      return 16;
    }
    return currentY;
  };

  let cursorY = addLandscapeReportHeader(
    doc,
    fontName,
    'DAILY ACCOUNTS & EXPENSE LEDGER (OFFICIAL & PERSONAL)',
    startDate,
    endDate,
    branding
  );

  // A. OFFICIAL EXPENSES SECTION
  cursorY = ensureSpace(cursorY, 26);
  doc.setFillColor(224, 242, 254);
  doc.roundedRect(margin, cursorY, contentWidth, 8, 1.5, 1.5, 'F');
  doc.setFont(fontName, 'bold');
  doc.setFontSize(10);
  doc.setTextColor(3, 105, 161);
  doc.text('A. OFFICIAL EXPENSES', margin + 3, cursorY + 5.5);
  doc.text(
    `Official Subtotal: ${formatPdfCurrency(summary.totalOfficialRupees, usesCalibri)} (${summary.officialEntries.length} entries)`,
    pageWidth - margin - 3,
    cursorY + 5.5,
    { align: 'right' }
  );

  const officialRows = summary.officialEntries.map((line) => [
    line.date,
    line.category,
    line.details,
    line.staffCount,
    line.notes,
    formatPdfCurrency(line.amountRupees, usesCalibri)
  ]);

  autoTable(doc, {
    startY: cursorY + 10,
    margin: { left: margin, right: margin, bottom: 14 },
    showHead: 'everyPage',
    head: [['Date', 'Category', 'Description / Staff Breakdown', 'Staff Count', 'Notes', 'Amount (₹)']],
    body:
      officialRows.length > 0
        ? officialRows
        : [['—', 'Official', 'No official expenses recorded in selected date range', '—', '—', formatPdfCurrency(0, usesCalibri)]],
    styles: {
      font: fontName,
      fontSize: 8.5,
      cellPadding: 2.2,
      overflow: 'linebreak',
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold',
      fillColor: [2, 132, 199],
      textColor: [255, 255, 255],
      fontSize: 9
    },
    columnStyles: {
      0: { cellWidth: 26 },
      1: { cellWidth: 36, fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 24, halign: 'center' },
      4: { cellWidth: 42 },
      5: { cellWidth: 34, halign: 'right', fontStyle: 'bold' }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  cursorY = getLastAutoTableY(doc, cursorY + 24) + 3;
  cursorY = ensureSpace(cursorY, 14);
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(margin, cursorY, contentWidth, 12, 1.5, 1.5, 'F');
  doc.setFont(fontName, 'bold');
  doc.setFontSize(9);
  doc.setTextColor(3, 105, 161);
  doc.text(
    `Official Expenses Subtotal: ${formatPdfCurrency(summary.totalOfficialRupees, usesCalibri)}`,
    margin + 3,
    cursorY + 4.8
  );
  doc.setFont(fontName, 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Refreshment: ${formatPdfCurrency(toRupees(summary.officialCategoryTotalsPaise['Refreshment'] || 0), usesCalibri)}  |  Transport: ${formatPdfCurrency(toRupees(summary.officialCategoryTotalsPaise['Transport'] || 0), usesCalibri)}  |  Spares/HO: ${formatPdfCurrency(toRupees(summary.officialCategoryTotalsPaise['Spares / HO'] || 0), usesCalibri)}  |  Attendance: ${formatPdfCurrency(toRupees(summary.officialCategoryTotalsPaise['Staff Attendance'] || 0), usesCalibri)}  |  Salary: ${formatPdfCurrency(toRupees(summary.officialCategoryTotalsPaise['Staff Salary'] || 0), usesCalibri)}`,
    margin + 3,
    cursorY + 9.5
  );

  // B. PERSONAL EXPENSES SECTION
  cursorY = ensureSpace(cursorY + 17, 28);
  doc.setFillColor(204, 251, 241);
  doc.roundedRect(margin, cursorY, contentWidth, 8, 1.5, 1.5, 'F');
  doc.setFont(fontName, 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 118, 110);
  doc.text('B. PERSONAL EXPENSES', margin + 3, cursorY + 5.5);
  doc.text(
    `Personal Subtotal: ${formatPdfCurrency(summary.totalPersonalRupees, usesCalibri)} (${summary.personalEntries.length} entries)`,
    pageWidth - margin - 3,
    cursorY + 5.5,
    { align: 'right' }
  );

  const personalRows = summary.personalEntries.map((line) => [
    line.date,
    line.category,
    line.details,
    line.notes,
    formatPdfCurrency(line.amountRupees, usesCalibri)
  ]);

  autoTable(doc, {
    startY: cursorY + 10,
    margin: { left: margin, right: margin, bottom: 14 },
    showHead: 'everyPage',
    head: [['Date', 'Category', 'Description', 'Notes', 'Amount (₹)']],
    body:
      personalRows.length > 0
        ? personalRows
        : [['—', 'Personal', 'No personal expenses recorded in selected date range', '—', formatPdfCurrency(0, usesCalibri)]],
    styles: {
      font: fontName,
      fontSize: 8.5,
      cellPadding: 2.2,
      overflow: 'linebreak',
      textColor: [15, 23, 42],
      lineColor: [204, 251, 241],
      lineWidth: 0.2
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold',
      fillColor: [13, 148, 136],
      textColor: [255, 255, 255],
      fontSize: 9
    },
    columnStyles: {
      0: { cellWidth: 26 },
      1: { cellWidth: 48, fontStyle: 'bold' },
      2: { cellWidth: 'auto' },
      3: { cellWidth: 50 },
      4: { cellWidth: 34, halign: 'right', fontStyle: 'bold' }
    },
    alternateRowStyles: {
      fillColor: [240, 253, 250]
    }
  });

  cursorY = getLastAutoTableY(doc, cursorY + 24) + 3;
  cursorY = ensureSpace(cursorY, 14);
  doc.setFillColor(240, 253, 250);
  doc.roundedRect(margin, cursorY, contentWidth, 12, 1.5, 1.5, 'F');
  doc.setFont(fontName, 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 118, 110);
  doc.text(
    `Personal Expenses Subtotal: ${formatPdfCurrency(summary.totalPersonalRupees, usesCalibri)}`,
    margin + 3,
    cursorY + 4.8
  );
  doc.setFont(fontName, 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Transport: ${formatPdfCurrency(toRupees(summary.personalCategoryTotalsPaise['Transport'] || 0), usesCalibri)}  |  Refreshment: ${formatPdfCurrency(toRupees(summary.personalCategoryTotalsPaise['Refreshment'] || 0), usesCalibri)}  |  Groceries/Veg/Milk: ${formatPdfCurrency(toRupees(summary.personalCategoryTotalsPaise['Groceries / Vegetables / Milk'] || 0), usesCalibri)}  |  Lunch/Dinner: ${formatPdfCurrency(toRupees(summary.personalCategoryTotalsPaise['Lunch / Dinner'] || 0), usesCalibri)}  |  Other: ${formatPdfCurrency(toRupees(summary.personalCategoryTotalsPaise['Other Personal'] || 0), usesCalibri)}`,
    margin + 3,
    cursorY + 9.5
  );

  // C. DAILY & RANGE SUMMARY SECTION
  cursorY = ensureSpace(cursorY + 17, 36);
  doc.setFillColor(226, 232, 240);
  doc.roundedRect(margin, cursorY, contentWidth, 8, 1.5, 1.5, 'F');
  doc.setFont(fontName, 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('C. DAILY SUMMARY & COMBINED EXPENSE TOTALS', margin + 3, cursorY + 5.5);
  doc.text(
    `Combined Total: ${formatPdfCurrency(summary.combinedTotalRupees, usesCalibri)} (${summary.daySummaries.length} day(s))`,
    pageWidth - margin - 3,
    cursorY + 5.5,
    { align: 'right' }
  );

  if (summary.daySummaries.length > 0) {
    const dailyRows = summary.daySummaries.map((d) => [
      d.date,
      String(d.staffAttendanceCount),
      formatPdfCurrency(d.officialRupees, usesCalibri),
      formatPdfCurrency(d.personalRupees, usesCalibri),
      formatPdfCurrency(d.combinedRupees, usesCalibri),
      d.notes
    ]);

    autoTable(doc, {
      startY: cursorY + 10,
      margin: { left: margin, right: margin, bottom: 14 },
      showHead: 'everyPage',
      head: [['Date', 'Staff Count', 'Official Subtotal (₹)', 'Personal Subtotal (₹)', 'Combined Day Total (₹)', 'Notes']],
      body: dailyRows,
      styles: {
        font: fontName,
        fontSize: 8.5,
        cellPadding: 2.2,
        overflow: 'linebreak',
        textColor: [15, 23, 42],
        lineColor: [203, 213, 225],
        lineWidth: 0.2
      },
      headStyles: {
        font: fontName,
        fontStyle: 'bold',
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        fontSize: 9
      },
      columnStyles: {
        0: { cellWidth: 28, fontStyle: 'bold' },
        1: { cellWidth: 24, halign: 'center' },
        2: { cellWidth: 38, halign: 'right' },
        3: { cellWidth: 38, halign: 'right' },
        4: { cellWidth: 42, halign: 'right', fontStyle: 'bold' },
        5: { cellWidth: 'auto' }
      },
      alternateRowStyles: {
        fillColor: [248, 250, 252]
      }
    });

    cursorY = getLastAutoTableY(doc, cursorY + 24) + 4;
  } else {
    cursorY += 12;
  }

  cursorY = ensureSpace(cursorY, 18);
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(margin, cursorY, contentWidth, 16, 2, 2, 'F');
  doc.setFont(fontName, 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(255, 255, 255);
  doc.text(
    `Total Official Expenses: ${formatPdfCurrency(summary.totalOfficialRupees, usesCalibri)}`,
    margin + 5,
    cursorY + 6.5
  );
  doc.text(
    `Total Personal Expenses: ${formatPdfCurrency(summary.totalPersonalRupees, usesCalibri)}`,
    margin + contentWidth / 3 + 5,
    cursorY + 6.5
  );
  doc.setTextColor(125, 211, 252);
  doc.text(
    `Combined Total Expenses (Official + Personal): ${formatPdfCurrency(summary.combinedTotalRupees, usesCalibri)}`,
    margin + 5,
    cursorY + 12.5
  );

  applyLandscapePageNumbers(doc, fontName);
  return doc;
}

export const generateDailyLedgerPdfDocument = generateOfficialExpensesPdfDocument;

export async function generateOfficialExpensesPdfBlob(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<Blob> {
  const doc = await generateOfficialExpensesPdfDocument(accounts, startDate, endDate, branding);
  return doc.output('blob');
}

export const generateDailyLedgerPdfBlob = generateOfficialExpensesPdfBlob;

export async function downloadOfficialExpensesRangePdf(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING,
  options?: SaveFileOptions
): Promise<FileSaveResult> {
  const blob = await generateOfficialExpensesPdfBlob(accounts, startDate, endDate, branding);
  const res = await saveFileToDevice(
    `VWS_Daily_Accounts_Ledger_${startDate}_to_${endDate}.pdf`,
    blob,
    'application/pdf',
    {
      ...options,
      preventOverwrite: options?.preventOverwrite ?? true
    }
  );
  if (!res.success) {
    throw new Error(res.error || 'Failed to save Daily Accounts Ledger PDF.');
  }
  return res;
}

export const downloadDailyLedgerRangePdf = downloadOfficialExpensesRangePdf;

export interface FinancialReportIncomeRow {
  date: string;
  customerId: string;
  customerName: string;
  siteId: string;
  billNumber: string;
  amountPaise: number;
  amountRupees: number;
  paymentMode: string;
}

export interface FinancialReportExpenseRow {
  date: string;
  category: string;
  description: string;
  classification: 'Official' | 'Personal';
  amountPaise: number;
  amountRupees: number;
}

export interface FinancialReportData {
  startDate: string;
  endDate: string;
  incomeRows: FinancialReportIncomeRow[];
  expenseRows: FinancialReportExpenseRow[];
  totalIncomePaise: number;
  totalOfficialExpensePaise: number;
  totalPersonalExpensePaise: number;
  totalExpensePaise: number;
  closingBalancePaise: number;
  totalIncomeRupees: number;
  totalOfficialExpenseRupees: number;
  totalPersonalExpenseRupees: number;
  totalExpenseRupees: number;
  closingBalanceRupees: number;
}

export function buildFinancialReportFileName(startDate: string, endDate: string): string {
  return `VWS_Financial_Report_${startDate}_to_${endDate}.pdf`;
}

export function buildFinancialReportData(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string
): FinancialReportData {
  validateDateRange(startDate, endDate);

  // Deduplicate active, non-superseded, non-deleted site records within range
  const activeSitesByChain = new Map<string, SiteRecord>();
  for (const site of sites) {
    if (
      !site ||
      site.isDeleted ||
      !site.isLatestValidVersion ||
      site.status === 'SUPERSEDED' ||
      site.workDate < startDate ||
      site.workDate > endDate
    ) {
      continue;
    }
    const stableId = site.originalRecordId || site.id;
    const prev = activeSitesByChain.get(stableId);
    if (!prev || (site.version || 0) >= (prev.version || 0)) {
      activeSitesByChain.set(stableId, site);
    }
  }

  const sortedSites = Array.from(activeSitesByChain.values()).sort((a, b) =>
    a.workDate.localeCompare(b.workDate)
  );

  let totalIncomePaise = 0;
  const incomeRows: FinancialReportIncomeRow[] = sortedSites.map((s) => {
    const amountPaise = Math.round(Number(s.finalValuePaise) || 0);
    totalIncomePaise += amountPaise;
    return {
      date: s.workDate,
      customerId: s.customerId || '-',
      customerName: s.customerName,
      siteId: s.id,
      billNumber: s.billNumber,
      amountPaise,
      amountRupees: toRupees(amountPaise),
      paymentMode: s.paymentMode
    };
  });

  // Deduplicate non-deleted daily account records within range
  const accountsByDate = new Map<string, DailyAccountsRecord>();
  for (const acc of accounts) {
    if (!acc || acc.isDeleted || acc.entryDate < startDate || acc.entryDate > endDate) {
      continue;
    }
    const prev = accountsByDate.get(acc.entryDate);
    if (!prev || (acc.revisionsCount || 0) >= (prev.revisionsCount || 0)) {
      accountsByDate.set(acc.entryDate, acc);
    }
  }

  const sortedAccounts = Array.from(accountsByDate.values()).sort((a, b) =>
    a.entryDate.localeCompare(b.entryDate)
  );

  const expenseRows: FinancialReportExpenseRow[] = [];
  let totalOfficialExpensePaise = 0;
  let totalPersonalExpensePaise = 0;

  for (const acc of sortedAccounts) {
    const off = acc.official;
    const pers = acc.personal;

    if (off) {
      const offNote = off.notes ? ` (${off.notes})` : '';
      let emittedOfficialDayPaise = 0;

      const pushOfficial = (category: string, description: string, paise: number) => {
        const cleanPaise = Math.round(Number(paise) || 0);
        if (cleanPaise <= 0) return;
        emittedOfficialDayPaise += cleanPaise;
        expenseRows.push({
          date: acc.entryDate,
          category,
          description,
          classification: 'Official',
          amountPaise: cleanPaise,
          amountRupees: toRupees(cleanPaise)
        });
      };

      pushOfficial('Refreshment', `Official refreshment & tea${offNote}`, off.refreshmentPaise);
      pushOfficial('Transport', `Official transport & fuel${offNote}`, off.transportPaise);
      pushOfficial('Spares / HO', `Spares, maintenance & HO${offNote}`, off.sparesHOPaise);
      pushOfficial(
        'Staff Attendance',
        `Daily workers wages + tea + bata (${Math.max(0, off.staffAttendanceCount || 0)} staff)`,
        off.staffAttendanceExpensePaise
      );

      // Emit individual salary entries OR lump-sum staffSalaryPaise — never both
      const entries = Array.isArray(off.salaryEntries)
        ? off.salaryEntries.filter((e) => (Number(e.amountPaise) || 0) > 0)
        : [];
      const entriesSumPaise = entries.reduce(
        (sum, e) => sum + Math.round(Number(e.amountPaise) || 0),
        0
      );
      const lumpSumPaise = Math.round(Number(off.staffSalaryPaise) || 0);

      if (entries.length > 0 && (lumpSumPaise === 0 || entriesSumPaise === lumpSumPaise)) {
        for (const entry of entries) {
          pushOfficial(
            'Staff Salary',
            `${entry.staffName ? `${entry.staffName} — ` : ''}Staff salary${entry.notes ? ` (${entry.notes})` : ''}`,
            entry.amountPaise
          );
        }
      } else if (lumpSumPaise > 0) {
        pushOfficial('Staff Salary', `Staff salary disbursement${offNote}`, lumpSumPaise);
      }

      if (typeof off.totalOfficialPaise === 'number' && Number.isFinite(off.totalOfficialPaise)) {
        const storedOfficialPaise = Math.round(off.totalOfficialPaise);
        if (storedOfficialPaise > emittedOfficialDayPaise) {
          pushOfficial(
            'Other Official',
            `Additional official adjustment${offNote}`,
            storedOfficialPaise - emittedOfficialDayPaise
          );
        }
      }

      totalOfficialExpensePaise += emittedOfficialDayPaise;
    }

    if (pers) {
      const persNote = pers.notes ? ` (${pers.notes})` : '';
      let emittedPersonalDayPaise = 0;

      const pushPersonal = (category: string, description: string, paise: number) => {
        const cleanPaise = Math.round(Number(paise) || 0);
        if (cleanPaise <= 0) return;
        emittedPersonalDayPaise += cleanPaise;
        expenseRows.push({
          date: acc.entryDate,
          category,
          description,
          classification: 'Personal',
          amountPaise: cleanPaise,
          amountRupees: toRupees(cleanPaise)
        });
      };

      pushPersonal('Transport', `Personal transport${persNote}`, pers.transportPaise);
      pushPersonal('Refreshment', `Personal refreshment${persNote}`, pers.refreshmentPaise);
      pushPersonal('Groceries, Veg & Milk', `Groceries, vegetables & milk${persNote}`, pers.groceriesVegMilkPaise);
      pushPersonal('Lunch / Dinner', `Lunch / dinner expenses${persNote}`, pers.lunchDinnerPaise);
      pushPersonal('Other Personal', `Miscellaneous personal expense${persNote}`, pers.otherPaise);

      if (typeof pers.totalPersonalPaise === 'number' && Number.isFinite(pers.totalPersonalPaise)) {
        const storedPersonalPaise = Math.round(pers.totalPersonalPaise);
        if (storedPersonalPaise > emittedPersonalDayPaise) {
          pushPersonal(
            'Other Personal',
            `Additional personal expense${persNote}`,
            storedPersonalPaise - emittedPersonalDayPaise
          );
        }
      }

      totalPersonalExpensePaise += emittedPersonalDayPaise;
    }
  }

  const totalExpensePaise = totalOfficialExpensePaise + totalPersonalExpensePaise;
  const closingBalancePaise = totalIncomePaise - totalExpensePaise;

  return {
    startDate,
    endDate,
    incomeRows,
    expenseRows,
    totalIncomePaise,
    totalOfficialExpensePaise,
    totalPersonalExpensePaise,
    totalExpensePaise,
    closingBalancePaise,
    totalIncomeRupees: toRupees(totalIncomePaise),
    totalOfficialExpenseRupees: toRupees(totalOfficialExpensePaise),
    totalPersonalExpenseRupees: toRupees(totalPersonalExpensePaise),
    totalExpenseRupees: toRupees(totalExpensePaise),
    closingBalanceRupees: toRupees(closingBalancePaise)
  };
}

function drawFinancialReportPageChrome(
  doc: jsPDF,
  fontName: 'Calibri' | 'helvetica',
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig
): void {
  const totalPages = doc.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const generatedLabel = new Date().toLocaleDateString('en-IN', { dateStyle: 'medium' });

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);

    // Top accent bar
    doc.setFillColor(2, 132, 199);
    doc.rect(0, 0, pageWidth, 3, 'F');

    // Business logo (custom logo or VWS emblem badge)
    let textX = margin;
    if (branding.logoDataUrl) {
      safeAddDataUrlImage(doc, branding.logoDataUrl, margin, 6, 22, 14);
      textX = margin + 25;
    } else {
      doc.setFillColor(2, 132, 199);
      doc.roundedRect(margin, 6.5, 13, 13, 2.5, 2.5, 'F');
      doc.setFont(fontName, 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(255, 255, 255);
      doc.text('VWS', margin + 6.5, 14.3, { align: 'center' });
      textX = margin + 17;
    }

    // Header Title & Business Name
    doc.setFont(fontName, 'bold');
    doc.setFontSize(13.5);
    doc.setTextColor(2, 132, 199);
    doc.text(branding.businessName || 'Vetri Water Solutions', textX, 11.5);

    doc.setFont(fontName, 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Financial Summary', textX, 17.5);

    // Header Right: Selected Date Range & Generated Date
    doc.setFont(fontName, 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(`Date Range: ${startDate} to ${endDate}`, pageWidth - margin, 11.5, { align: 'right' });

    doc.setFont(fontName, 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      `Generated: ${generatedLabel}   •   Ph: ${branding.phoneNumber || '9994233342'}`,
      pageWidth - margin,
      17.5,
      { align: 'right' }
    );

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.line(margin, 22.5, pageWidth - margin, 22.5);

    // Bottom Footer with Date Range & Page Numbers on every page
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 11.5, pageWidth - margin, pageHeight - 11.5);
    doc.setFont(fontName, 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Vetri Water Solutions — Financial Summary (${startDate} to ${endDate})`,
      margin,
      pageHeight - 6.5
    );
    doc.text(`Page ${i} of ${totalPages}`, pageWidth - margin, pageHeight - 6.5, {
      align: 'right'
    });
  }
}

export async function generateFinancialReportPdfDocument(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<jsPDF> {
  const report = buildFinancialReportData(sites, accounts, startDate, endDate);
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const fontName = await registerCalibriFont(doc);
  const usesCalibri = fontName === 'Calibri';
  const margin = 12;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - margin * 2;
  const headerTopMargin = 27;

  // 1. Page 1 Financial Summary KPI Boxes (Income, Expenses, Closing Balance)
  let y = headerTopMargin;
  const cardGap = 5;
  const cardW = (contentWidth - cardGap * 2) / 3;
  const cardH = 19;

  const kpiCards: Array<{
    title: string;
    value: string;
    sub: string;
    fill: [number, number, number];
    border: [number, number, number];
    text: [number, number, number];
  }> = [
    {
      title: 'TOTAL INCOME',
      value: formatPdfCurrency(report.totalIncomeRupees, usesCalibri),
      sub: `${report.incomeRows.length} Active Site Collections`,
      fill: [236, 253, 245],
      border: [167, 243, 208],
      text: [4, 120, 87]
    },
    {
      title: 'TOTAL EXPENSES',
      value: formatPdfCurrency(report.totalExpenseRupees, usesCalibri),
      sub: `Official + Personal (${report.expenseRows.length} Entries)`,
      fill: [254, 242, 242],
      border: [254, 202, 202],
      text: [185, 28, 28]
    },
    {
      title: 'CLOSING BALANCE',
      value: formatPdfCurrency(report.closingBalanceRupees, usesCalibri),
      sub: 'Closing Balance = Total Income − Total Expenses',
      fill: [240, 249, 255],
      border: [186, 230, 253],
      text: [3, 105, 161]
    }
  ];

  kpiCards.forEach((card, idx) => {
    const x = margin + idx * (cardW + cardGap);
    doc.setFillColor(...card.fill);
    doc.setDrawColor(...card.border);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'FD');

    doc.setFont(fontName, 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...card.text);
    doc.text(card.title, x + 4, y + 5.5);

    doc.setFont(fontName, 'bold');
    doc.setFontSize(13.5);
    doc.text(card.value, x + 4, y + 12.2);

    doc.setFont(fontName, 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(card.sub, x + 4, y + 16.8);
  });

  // 2. Income Details Section
  y += cardH + 7;
  doc.setFont(fontName, 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`INCOME DETAILS (${report.incomeRows.length} Records)`, margin, y);

  const incomeTableBody = report.incomeRows.map((row) => [
    row.date,
    row.customerId,
    row.customerName,
    row.siteId,
    row.billNumber,
    formatPdfCurrency(row.amountRupees, usesCalibri),
    row.paymentMode
  ]);

  autoTable(doc, {
    startY: y + 3,
    margin: { top: headerTopMargin, left: margin, right: margin, bottom: 16 },
    showHead: 'everyPage',
    head: [
      [
        'Date',
        'Customer ID',
        'Customer Name',
        'Site ID',
        'Bill Number',
        'Amount Collected',
        'Payment Mode'
      ]
    ],
    body:
      incomeTableBody.length > 0
        ? incomeTableBody
        : [
            [
              '—',
              '—',
              'No collected income records found in selected date range',
              '—',
              '—',
              formatPdfCurrency(0, usesCalibri),
              '—'
            ]
          ],
    styles: {
      font: fontName,
      fontSize: 8.5,
      cellPadding: 2.3,
      overflow: 'linebreak',
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold',
      fillColor: [2, 132, 199],
      textColor: [255, 255, 255],
      fontSize: 8.5
    },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 30 },
      2: { cellWidth: 68 },
      3: { cellWidth: 61 },
      4: { cellWidth: 30 },
      5: { cellWidth: 36, halign: 'right', fontStyle: 'bold' },
      6: { cellWidth: 26, halign: 'center' }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  const incomeEndY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 20;

  // 3. Expense Details Section (start cleanly on next page if remaining height is tight)
  let expenseHeadingY = incomeEndY + 8;
  if (expenseHeadingY > pageHeight - 40) {
    doc.addPage();
    expenseHeadingY = headerTopMargin;
  }

  doc.setFont(fontName, 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`EXPENSE DETAILS (${report.expenseRows.length} Entries)`, margin, expenseHeadingY);

  const expenseTableBody = report.expenseRows.map((row) => [
    row.date,
    row.category,
    row.description,
    row.classification,
    formatPdfCurrency(row.amountRupees, usesCalibri)
  ]);

  autoTable(doc, {
    startY: expenseHeadingY + 3,
    margin: { top: headerTopMargin, left: margin, right: margin, bottom: 16 },
    showHead: 'everyPage',
    head: [['Date', 'Expense Category', 'Description', 'Official / Personal', 'Amount']],
    body:
      expenseTableBody.length > 0
        ? expenseTableBody
        : [
            [
              '—',
              '—',
              'No expense records found in selected date range',
              '—',
              formatPdfCurrency(0, usesCalibri)
            ]
          ],
    styles: {
      font: fontName,
      fontSize: 8.5,
      cellPadding: 2.3,
      overflow: 'linebreak',
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold',
      fillColor: [3, 105, 161],
      textColor: [255, 255, 255],
      fontSize: 8.5
    },
    columnStyles: {
      0: { cellWidth: 26 },
      1: { cellWidth: 46, fontStyle: 'bold' },
      2: { cellWidth: 129 },
      3: { cellWidth: 36, halign: 'center' },
      4: { cellWidth: 36, halign: 'right', fontStyle: 'bold' }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  const expenseEndY =
    (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ||
    expenseHeadingY + 20;

  // 4. Final Summary Block
  let finalSummaryY = expenseEndY + 8;
  if (finalSummaryY + 26 > pageHeight - 16) {
    doc.addPage();
    finalSummaryY = headerTopMargin;
  }

  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(margin, finalSummaryY, contentWidth, 24, 2.5, 2.5, 'FD');

  doc.setFont(fontName, 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('FINAL SUMMARY', margin + 4, finalSummaryY + 6.5);

  const summaryCols = [
    {
      label: 'Total Income',
      value: formatPdfCurrency(report.totalIncomeRupees, usesCalibri),
      color: [4, 120, 87] as [number, number, number]
    },
    {
      label: 'Total Official Expenses',
      value: formatPdfCurrency(report.totalOfficialExpenseRupees, usesCalibri),
      color: [185, 28, 28] as [number, number, number]
    },
    {
      label: 'Total Personal Expenses',
      value: formatPdfCurrency(report.totalPersonalExpenseRupees, usesCalibri),
      color: [185, 28, 28] as [number, number, number]
    },
    {
      label: 'Total Expenses',
      value: formatPdfCurrency(report.totalExpenseRupees, usesCalibri),
      color: [185, 28, 28] as [number, number, number]
    },
    {
      label: 'Net Balance',
      value: formatPdfCurrency(report.closingBalanceRupees, usesCalibri),
      color: [3, 105, 161] as [number, number, number]
    }
  ];

  const summaryColW = (contentWidth - 8) / summaryCols.length;
  summaryCols.forEach((col, idx) => {
    const colX = margin + 4 + idx * summaryColW;
    doc.setFont(fontName, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(col.label, colX, finalSummaryY + 13);

    doc.setFont(fontName, 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...col.color);
    doc.text(col.value, colX, finalSummaryY + 19.5);
  });

  // 5. Render header (logo, date range, generated date) and page numbers on EVERY page
  drawFinancialReportPageChrome(doc, fontName, startDate, endDate, branding);
  return doc;
}

export async function generateFinancialReportPdfBlob(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<Blob> {
  const doc = await generateFinancialReportPdfDocument(
    sites,
    accounts,
    startDate,
    endDate,
    branding
  );
  return doc.output('blob');
}

export async function downloadFinancialReportPdf(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING,
  options?: { shareAfterSave?: boolean }
): Promise<{ fileName: string; path?: string; shared?: boolean }> {
  const fileName = buildFinancialReportFileName(startDate, endDate);
  const blob = await generateFinancialReportPdfBlob(sites, accounts, startDate, endDate, branding);
  const res = await saveFileToDevice(fileName, blob, 'application/pdf', {
    shareAfterSave: Boolean(options?.shareAfterSave),
    shareTitle: `VWS Financial Summary (${startDate} to ${endDate})`
  });
  if (!res.success) {
    throw new Error(res.error || 'Failed to save Financial Summary PDF.');
  }
  return {
    fileName,
    path: res.path,
    shared: res.shared
  };
}
