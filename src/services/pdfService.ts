import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  BusinessBrandingConfig,
  DailyAccountsRecord,
  InvoiceRecord,
  SiteRecord
} from '../types/database';
import { formatCustomerDisplayName } from '../utils/customerPrefix';
import { formatIndianRupees, toRupees } from '../utils/money';
import {
  computeInvoiceRowTotalPaise,
  formatAmountInWordsINR,
  formatTankCapacityDisplay,
  formatTankMeasurementDisplay,
  resolveInvoiceItemDetailsType
} from '../utils/invoiceMath';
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
import { verifyAndNotifyInvoicePdfDownloaded } from '../utils/downloadNotification';
import {
  normalizeInvoiceLayoutMode,
  normalizeThermalPaperSize,
  sanitizeVwsFranchiseLabel,
  sanitizeVwsInvoiceCompanyName,
  sanitizeVwsInvoiceFooter,
  sanitizeVwsServicesList,
  THERMAL_PAPER_SPECS,
  type InvoiceLayoutMode,
  type ThermalPaperSize
} from '../utils/thermalPrint';
import { registerCalibriFont } from './pdfFontService';
import { filterActiveSitesByDateRange } from './excelService';
import { DEFAULT_BUSINESS_BRANDING, normalizeBusinessBranding } from './brandingService';
import {
  buildDownloadCenterAccountExportData,
  buildDownloadCenterFileName,
  buildDownloadCenterSiteExportData,
  saveDownloadCenterExportAndNotify
} from './downloadCenterService';
import type { PdfDownloadNotificationResult } from '../utils/downloadNotification';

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

export function buildSafeInvoicePdfFileName(invoiceNumber: string): string {
  const sanitized = String(invoiceNumber || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  const safeNum = sanitized || 'Bill';
  return `VWS_Invoice_${safeNum}.pdf`;
}

function formatInvoiceDateOnlySafe(
  invoiceDate?: string,
  invoiceDateTimeIso?: string
): string {
  const isoMatch = String(invoiceDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }

  const raw = invoiceDateTimeIso || invoiceDate || '';
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const day = String(parsed.getDate()).padStart(2, '0');
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const year = parsed.getFullYear();
    return `${day}/${month}/${year}`;
  }
  return invoiceDate || 'N/A';
}

const MANDATORY_INVOICE_COLUMNS = ['Qty', 'Details', 'Measurement', 'Capacity', 'Rate per Tank', 'Total'];

function buildInvoiceSixColumnPdfRows(invoice: InvoiceRecord, usesCalibri: boolean): string[][] {
  if (!Array.isArray(invoice.items) || invoice.items.length === 0) {
    return [
      [
        '1',
        'Tank Cleaning',
        '—',
        '—',
        formatPdfCurrency(toRupees(invoice.subtotalPaise), usesCalibri),
        formatPdfCurrency(toRupees(invoice.subtotalPaise), usesCalibri)
      ]
    ];
  }
  return invoice.items.map((item) => [
    String(item.qty),
    resolveInvoiceItemDetailsType(item),
    formatTankMeasurementDisplay(item.measurements),
    formatTankCapacityDisplay(item.capacityLitres),
    formatPdfCurrency(toRupees(item.ratePaise), usesCalibri),
    formatPdfCurrency(toRupees(computeInvoiceRowTotalPaise(item)), usesCalibri)
  ]);
}

function getInvoiceTaxPaiseSafe(invoice: InvoiceRecord): number {
  const raw = Number((invoice as { taxPaise?: number }).taxPaise);
  return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
}

function formatFranchiseDisplayPdf(franchiseLabel?: string | null): string {
  const cleaned = sanitizeVwsFranchiseLabel(franchiseLabel);
  if (!cleaned) return '';
  return /franchise/i.test(cleaned) ? cleaned : `Franchisee: ${cleaned}`;
}

function drawSingleLineCenteredFooter(
  doc: jsPDF,
  footerText: string,
  fontName: 'Calibri' | 'helvetica',
  centerX: number,
  cursorY: number,
  maxWidth: number,
  initialFontSize: number,
  minFontSize: number
): void {
  const singleLine = sanitizeVwsInvoiceFooter(footerText);
  let fontSize = initialFontSize;
  doc.setFont(fontName, 'normal');
  doc.setFontSize(fontSize);
  while (fontSize > minFontSize && doc.getTextWidth(singleLine) > maxWidth) {
    fontSize = Number((fontSize - 0.3).toFixed(1));
    doc.setFontSize(fontSize);
  }
  doc.text(singleLine, centerX, cursorY, { align: 'center' });
}

function renderThermalInvoicePdfContent(
  doc: jsPDF,
  invoice: InvoiceRecord,
  paperSize: ThermalPaperSize,
  fontName: 'Calibri' | 'helvetica',
  usesCalibri: boolean
): number {
  const spec = THERMAL_PAPER_SPECS[paperSize];
  const is58 = paperSize === '58mm';
  const pageWidth = spec.widthMm;
  const margin = spec.marginMm;
  const contentWidth = spec.contentWidthMm;
  const centerX = pageWidth / 2;
  const rightX = pageWidth - margin;

  const branding = normalizeBusinessBranding(invoice.brandingSnapshot || DEFAULT_BUSINESS_BRANDING);
  const companyName = sanitizeVwsInvoiceCompanyName(branding.businessName, branding.brandTagline);
  const franchiseDisplay = formatFranchiseDisplayPdf(branding.franchiseLabel);
  const servicesList = sanitizeVwsServicesList(branding.servicesList);
  const footerText = sanitizeVwsInvoiceFooter(branding.thankYouMessage);
  const taxPaise = getInvoiceTaxPaiseSafe(invoice);

  let cursorY = is58 ? 3.5 : 4.5;

  // A. Centered Company Header (Logo + VETRI WATER SOLUTIONS + Franchisee + Address + Contact)
  const logoMaxW = is58 ? 15 : 18;
  const logoMaxH = is58 ? 9 : 11;
  const logoDrawn = branding.logoDataUrl
    ? safeAddDataUrlImage(doc, branding.logoDataUrl, centerX - logoMaxW / 2, cursorY, logoMaxW, logoMaxH)
    : false;
  if (logoDrawn) {
    cursorY += logoMaxH + 1.8;
  } else {
    const badgeW = is58 ? 10 : 11.5;
    const badgeH = is58 ? 6 : 7;
    doc.setFillColor(0, 0, 0);
    doc.roundedRect(centerX - badgeW / 2, cursorY, badgeW, badgeH, 1.2, 1.2, 'F');
    doc.setFont(fontName, 'bold');
    doc.setFontSize(is58 ? 7.2 : 8.2);
    doc.setTextColor(255, 255, 255);
    doc.text('VWS', centerX, cursorY + (is58 ? 4.2 : 4.8), { align: 'center' });
    cursorY += badgeH + 2;
  }

  doc.setTextColor(0, 0, 0);
  doc.setFont(fontName, 'bold');
  doc.setFontSize(is58 ? 9.2 : 10.5);
  const companyLines = doc.splitTextToSize(companyName, contentWidth) as string[];
  companyLines.forEach((line) => {
    doc.text(line, centerX, cursorY, { align: 'center' });
    cursorY += is58 ? 3.5 : 4.0;
  });

  if (franchiseDisplay) {
    doc.setFont(fontName, 'bold');
    doc.setFontSize(is58 ? 6.6 : 7.4);
    const frLines = doc.splitTextToSize(franchiseDisplay, contentWidth) as string[];
    frLines.forEach((line) => {
      doc.text(line, centerX, cursorY, { align: 'center' });
      cursorY += is58 ? 2.9 : 3.3;
    });
  }

  doc.setFont(fontName, 'normal');
  doc.setFontSize(is58 ? 6.5 : 7.5);
  if (branding.serviceAreas) {
    const areaLines = doc.splitTextToSize(branding.serviceAreas, contentWidth) as string[];
    areaLines.forEach((line) => {
      doc.text(line, centerX, cursorY, { align: 'center' });
      cursorY += is58 ? 2.8 : 3.2;
    });
  }
  if (branding.phoneNumber) {
    doc.text(`Ph: ${branding.phoneNumber}`, centerX, cursorY, { align: 'center' });
    cursorY += is58 ? 2.9 : 3.3;
  }

  // Thin horizontal separator + Service Bill banner
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += is58 ? 3.1 : 3.6;

  doc.setFont(fontName, 'bold');
  doc.setFontSize(is58 ? 8.2 : 9.2);
  doc.text('Service Bill', centerX, cursorY, { align: 'center' });
  cursorY += is58 ? 1.8 : 2.1;
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += is58 ? 3.0 : 3.4;

  // B. Compact Left-Aligned Receipt & Customer Information (no extra indent)
  const invoiceDateLabel = formatInvoiceDateOnlySafe(
    invoice.invoiceDate,
    invoice.invoiceDateTimeIso
  );
  const drawMetaLine = (label: string, val: string, boldVal = false) => {
    doc.setFont(fontName, 'bold');
    doc.setFontSize(is58 ? 6.6 : 7.4);
    doc.setTextColor(0, 0, 0);
    const labelText = `${label}: `;
    const labelW = doc.getTextWidth(labelText);
    doc.text(labelText, margin, cursorY);
    doc.setFont(fontName, boldVal ? 'bold' : 'normal');
    const wrapped = doc.splitTextToSize(val, Math.max(18, contentWidth - labelW)) as string[];
    wrapped.forEach((line, idx) => {
      doc.text(line, idx === 0 ? margin + labelW : margin, cursorY);
      cursorY += is58 ? 2.8 : 3.2;
    });
  };

  drawMetaLine('Receipt No.', invoice.invoiceNumber || 'Pending', true);
  drawMetaLine('Receipt Date', invoiceDateLabel);
  drawMetaLine('Customer', formatCustomerDisplayName(invoice.customerName, invoice.customerPrefix) || 'Customer', true);
  if (invoice.customerLocation) {
    drawMetaLine('Address', invoice.customerLocation);
  }
  if (invoice.customerContact) {
    drawMetaLine('Mobile', invoice.customerContact);
  }
  drawMetaLine('Payment Mode', invoice.paymentMode || 'Cash', true);

  cursorY += 0.6;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += 1.8;

  // C. Mandatory 6-Column Billing Table: Qty | Details | Measurement | Capacity | Rate per Tank | Total
  const tableRows = buildInvoiceSixColumnPdfRows(invoice, usesCalibri);
  const colWidths = is58
    ? { qty: 5.0, details: 8.0, meas: 11.5, cap: 9.5, rate: 10.0, total: 10.0 }
    : { qty: 6.5, details: 11.5, meas: 15.0, cap: 12.0, rate: 14.5, total: 14.5 };

  autoTable(doc, {
    startY: cursorY,
    margin: { top: 2, left: margin, right: margin, bottom: 2 },
    showHead: 'firstPage',
    head: [MANDATORY_INVOICE_COLUMNS],
    body: tableRows,
    theme: 'plain',
    styles: {
      font: fontName,
      fontSize: is58 ? 4.6 : 5.4,
      cellPadding: is58
        ? { top: 0.8, right: 0.35, bottom: 0.8, left: 0.35 }
        : { top: 1.0, right: 0.5, bottom: 1.0, left: 0.5 },
      overflow: 'linebreak',
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold',
      fillColor: [0, 0, 0],
      textColor: [255, 255, 255],
      fontSize: is58 ? 4.7 : 5.5
    },
    columnStyles: {
      0: { cellWidth: colWidths.qty, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: colWidths.details, halign: 'left', fontStyle: 'bold' },
      2: { cellWidth: colWidths.meas, halign: 'left' },
      3: { cellWidth: colWidths.cap, halign: 'right' },
      4: { cellWidth: colWidths.rate, halign: 'right' },
      5: { cellWidth: colWidths.total, halign: 'right', fontStyle: 'bold' }
    },
    didDrawCell: (data) => {
      if (data.section === 'body') {
        doc.setDrawColor(160, 160, 160);
        doc.setLineWidth(data.row.index === tableRows.length - 1 ? 0.25 : 0.1);
        if (data.row.index === tableRows.length - 1) {
          doc.setDrawColor(0, 0, 0);
        }
        doc.line(
          data.cell.x,
          data.cell.y + data.cell.height,
          data.cell.x + data.cell.width,
          data.cell.y + data.cell.height
        );
      }
    }
  });

  cursorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || cursorY + 12) + 3.5;

  // D. Financial Summary (Subtotal, Conditional Discount/Tax, Grand Total, Paid Amount — ZERO Due Amount)
  const drawSummaryLine = (label: string, value: string, bold = false, fontSize = is58 ? 7 : 8) => {
    doc.setFont(fontName, bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(0, 0, 0);
    doc.text(label, margin, cursorY);
    doc.text(value, rightX, cursorY, { align: 'right' });
    cursorY += is58 ? 3.4 : 3.9;
  };

  drawSummaryLine('Subtotal', formatPdfCurrency(toRupees(invoice.subtotalPaise), usesCalibri));
  if (invoice.discountPaise > 0) {
    drawSummaryLine('Discount', `- ${formatPdfCurrency(toRupees(invoice.discountPaise), usesCalibri)}`);
  }
  const extraChargesList = Array.isArray(invoice.extraCharges) ? invoice.extraCharges : [];
  const extraChargesPaise =
    Number(invoice.extraChargesPaise) ||
    extraChargesList.reduce((sum, item) => sum + (Number(item.amountPaise) || 0), 0);
  if (extraChargesList.length > 0) {
    extraChargesList.forEach((charge) => {
      if ((charge.amountPaise || 0) > 0 || charge.description) {
        drawSummaryLine(
          charge.description || 'Extra Charge',
          `+ ${formatPdfCurrency(toRupees(charge.amountPaise), usesCalibri)}`
        );
      }
    });
  } else if (extraChargesPaise > 0) {
    drawSummaryLine('Extra Charges', `+ ${formatPdfCurrency(toRupees(extraChargesPaise), usesCalibri)}`);
  }
  if (taxPaise > 0) {
    drawSummaryLine('Tax', formatPdfCurrency(toRupees(taxPaise), usesCalibri));
  }

  cursorY += 0.2;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.35);
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += is58 ? 3.6 : 4.2;
  drawSummaryLine(
    'Grand Total',
    formatPdfCurrency(toRupees(invoice.totalPaise), usesCalibri),
    true,
    is58 ? 8.8 : 10
  );
  doc.line(margin, cursorY - 2.1, rightX, cursorY - 2.1);
  cursorY += 2.2;

  drawSummaryLine('Paid Amount', formatPdfCurrency(toRupees(invoice.paidPaise), usesCalibri), true);

  // Amount in Words
  const wordsText = formatAmountInWordsINR(invoice.totalPaise);
  doc.setFont(fontName, 'bold');
  doc.setFontSize(is58 ? 6.4 : 7.2);
  doc.setTextColor(0, 0, 0);
  const wordsLines = doc.splitTextToSize(`In Words: ${wordsText}`, contentWidth) as string[];
  wordsLines.forEach((line) => {
    doc.text(line, margin, cursorY);
    cursorY += is58 ? 2.9 : 3.3;
  });

  // E. Our Service (Left) & Authorised Signatory (Right) on the SAME Horizontal Line
  cursorY += 1.5;
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.25);
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += is58 ? 3.0 : 3.4;

  const bandStartY = cursorY;
  const sigW = is58 ? 22 : 28;
  const sigH = is58 ? 7.5 : 9.5;
  const serviceMaxW = Math.max(22, contentWidth - sigW - 3);

  let serviceEndY = bandStartY;
  if (servicesList.length > 0) {
    doc.setFont(fontName, 'bold');
    doc.setFontSize(is58 ? 6.0 : 6.8);
    doc.setTextColor(0, 0, 0);
    doc.text('Our Service', margin, serviceEndY);
    serviceEndY += is58 ? 2.7 : 3.1;

    doc.setFont(fontName, 'normal');
    doc.setFontSize(is58 ? 5.6 : 6.4);
    const svcLines = doc.splitTextToSize(servicesList.join(', '), serviceMaxW) as string[];
    svcLines.forEach((line) => {
      doc.text(line, margin, serviceEndY);
      serviceEndY += is58 ? 2.5 : 2.9;
    });
  }

  let sigEndY = bandStartY;
  doc.setFont(fontName, 'bold');
  doc.setFontSize(is58 ? 6.2 : 7.0);
  doc.setTextColor(0, 0, 0);
  doc.text('AUTHORISED SIGNATORY', rightX, sigEndY, { align: 'right' });
  sigEndY += 1.2;

  if (branding.signatureDataUrl) {
    safeAddDataUrlImage(doc, branding.signatureDataUrl, rightX - sigW, sigEndY, sigW, sigH);
  }
  sigEndY += sigH + 1.2;

  doc.setLineWidth(0.25);
  doc.line(rightX - sigW, sigEndY, rightX, sigEndY);
  sigEndY += is58 ? 2.8 : 3.2;

  doc.setFont(fontName, 'bold');
  doc.setFontSize(is58 ? 6.4 : 7.2);
  doc.text(companyName, rightX, sigEndY, { align: 'right' });
  sigEndY += is58 ? 3.2 : 3.6;

  cursorY = Math.max(serviceEndY + 2, sigEndY);

  // F. Single-Line Centered Footer (never split by newlines)
  doc.setDrawColor(0, 0, 0);
  doc.setLineWidth(0.2);
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += is58 ? 3.0 : 3.5;

  drawSingleLineCenteredFooter(
    doc,
    footerText,
    fontName,
    centerX,
    cursorY,
    contentWidth,
    is58 ? 6.2 : 7.0,
    4.2
  );
  cursorY += is58 ? 3.0 : 3.4;

  return cursorY;
}

async function generateMinimalInvoicePdfDocument(invoice: InvoiceRecord): Promise<jsPDF> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });
  const fontName = await registerCalibriFont(doc);
  const usesCalibri = fontName === 'Calibri';

  const pageWidth = doc.internal.pageSize.getWidth(); // 210 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 297 mm
  const margin = 12;
  const rightX = pageWidth - margin; // 198 mm
  const contentWidth = rightX - margin;

  const branding = normalizeBusinessBranding(invoice.brandingSnapshot || DEFAULT_BUSINESS_BRANDING);
  const companyName = sanitizeVwsInvoiceCompanyName(branding.businessName, branding.brandTagline);
  const franchiseDisplay = formatFranchiseDisplayPdf(branding.franchiseLabel);
  const servicesList = sanitizeVwsServicesList(branding.servicesList);
  const footerText = sanitizeVwsInvoiceFooter(branding.thankYouMessage);
  const taxPaise = getInvoiceTaxPaiseSafe(invoice);
  const invoiceDateLabel = formatInvoiceDateOnlySafe(
    invoice.invoiceDate,
    invoice.invoiceDateTimeIso
  );

  // Subtle top accent bar
  doc.setFillColor(234, 88, 12);
  doc.rect(0, 0, pageWidth, 2.2, 'F');

  // A. Compact Company Header (Left) + Service Bill & Left-Aligned Receipt Metadata
  let cursorY = 10;
  const logoDrawn = branding.logoDataUrl
    ? safeAddDataUrlImage(doc, branding.logoDataUrl, margin, cursorY, 22, 13)
    : false;
  if (logoDrawn) {
    cursorY += 15.5;
  } else {
    doc.setFillColor(234, 88, 12);
    doc.roundedRect(margin, cursorY, 13, 8.5, 1.6, 1.6, 'F');
    doc.setFont(fontName, 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text('VWS', margin + 6.5, cursorY + 5.6, { align: 'center' });
    cursorY += 12;
  }

  doc.setTextColor(15, 23, 42);
  doc.setFont(fontName, 'bold');
  doc.setFontSize(13);
  const companyLines = doc.splitTextToSize(companyName, contentWidth) as string[];
  companyLines.forEach((line) => {
    doc.text(line, margin, cursorY);
    cursorY += 5.0;
  });

  if (franchiseDisplay) {
    doc.setFont(fontName, 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    const frLines = doc.splitTextToSize(franchiseDisplay, contentWidth) as string[];
    frLines.forEach((line) => {
      doc.text(line, margin, cursorY);
      cursorY += 4.2;
    });
  }

  doc.setFont(fontName, 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  if (branding.serviceAreas) {
    const areaLines = doc.splitTextToSize(branding.serviceAreas, contentWidth) as string[];
    areaLines.forEach((line) => {
      doc.text(line, margin, cursorY);
      cursorY += 3.9;
    });
  }
  if (branding.phoneNumber) {
    doc.setFont(fontName, 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`Mob: ${branding.phoneNumber}`, margin, cursorY);
    cursorY += 4.4;
  }

  cursorY += 1.5;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.35);
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += 5.2;

  // Left-aligned Service Bill Title, Receipt No., and Receipt Date (never right-aligned)
  doc.setFont(fontName, 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(234, 88, 12);
  doc.text('Service Bill', margin, cursorY);
  cursorY += 5.2;

  doc.setFont(fontName, 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(`Receipt No.: ${invoice.invoiceNumber || 'Pending'}`, margin, cursorY);
  cursorY += 4.4;

  doc.setFont(fontName, 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(51, 65, 85);
  doc.text(`Receipt Date: ${invoiceDateLabel}`, margin, cursorY);
  cursorY += 4.5;

  doc.setDrawColor(226, 232, 240);
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += 4.8;

  // B. Compact Left-Aligned Customer & Payment Info
  doc.setFont(fontName, 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(234, 88, 12);
  doc.text('BILLED TO', margin, cursorY);
  cursorY += 4.2;

  doc.setFont(fontName, 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  const custNameLines = doc.splitTextToSize(
    formatCustomerDisplayName(invoice.customerName, invoice.customerPrefix) || 'Customer',
    contentWidth
  ) as string[];
  custNameLines.forEach((line) => {
    doc.text(line, margin, cursorY);
    cursorY += 4.4;
  });

  doc.setFont(fontName, 'normal');
  doc.setFontSize(8.6);
  doc.setTextColor(51, 65, 85);
  if (invoice.customerLocation) {
    const locLines = doc.splitTextToSize(`Address: ${invoice.customerLocation}`, contentWidth) as string[];
    locLines.forEach((line) => {
      doc.text(line, margin, cursorY);
      cursorY += 4.0;
    });
  }
  if (invoice.customerContact) {
    doc.setFont(fontName, 'bold');
    doc.text(`Mobile: ${invoice.customerContact}`, margin, cursorY);
    cursorY += 4.1;
  }
  doc.setFont(fontName, 'normal');
  doc.text(`Payment Mode: ${invoice.paymentMode || 'Cash'}`, margin, cursorY);
  cursorY += 4.5;

  // C. Full-Width 6-Column Billing Table: Qty | Details | Measurement | Capacity | Rate per Tank | Total
  const tableRows = buildInvoiceSixColumnPdfRows(invoice, usesCalibri);
  const colWidths = { qty: 14, details: 28, meas: 46, cap: 28, rate: 35, total: 35 };

  autoTable(doc, {
    startY: cursorY,
    margin: { top: 12, left: margin, right: margin, bottom: 20 },
    showHead: 'everyPage',
    head: [MANDATORY_INVOICE_COLUMNS],
    body: tableRows,
    theme: 'plain',
    styles: {
      font: fontName,
      fontSize: 8.6,
      cellPadding: { top: 2.4, right: 2.0, bottom: 2.4, left: 2.0 },
      overflow: 'linebreak',
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0
    },
    headStyles: {
      font: fontName,
      fontStyle: 'bold',
      fillColor: [248, 250, 252],
      textColor: [15, 23, 42],
      fontSize: 8.4
    },
    columnStyles: {
      0: { cellWidth: colWidths.qty, halign: 'center', fontStyle: 'bold' },
      1: { cellWidth: colWidths.details, halign: 'left', fontStyle: 'bold' },
      2: { cellWidth: colWidths.meas, halign: 'left' },
      3: { cellWidth: colWidths.cap, halign: 'right' },
      4: { cellWidth: colWidths.rate, halign: 'right' },
      5: { cellWidth: colWidths.total, halign: 'right', fontStyle: 'bold' }
    },
    didDrawCell: (data) => {
      if (data.section === 'head') {
        doc.setDrawColor(234, 88, 12);
        doc.setLineWidth(0.45);
        doc.line(
          data.cell.x,
          data.cell.y + data.cell.height,
          data.cell.x + data.cell.width,
          data.cell.y + data.cell.height
        );
      } else if (data.section === 'body') {
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(data.row.index === tableRows.length - 1 ? 0.35 : 0.15);
        doc.line(
          data.cell.x,
          data.cell.y + data.cell.height,
          data.cell.x + data.cell.width,
          data.cell.y + data.cell.height
        );
      }
    }
  });

  cursorY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || cursorY + 20) + 6;
  if (cursorY > pageHeight - 68) {
    doc.addPage();
    cursorY = 16;
  }

  // D. Minimal Financial Summary (Right) + Amount in Words (Left) — ZERO Due Amount
  const leftNoteStartY = cursorY;
  let noteY = leftNoteStartY;
  const wordsText = formatAmountInWordsINR(invoice.totalPaise);
  doc.setFont(fontName, 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(51, 65, 85);
  doc.text('AMOUNT IN WORDS', margin, noteY);
  noteY += 4.0;
  doc.setFont(fontName, 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(15, 23, 42);
  const wordsLines = doc.splitTextToSize(wordsText, 102) as string[];
  wordsLines.forEach((line) => {
    doc.text(line, margin, noteY);
    noteY += 4.0;
  });

  const sumX = 124;
  let sumY = leftNoteStartY;
  const drawMinimalSummaryRow = (label: string, value: string, bold = false) => {
    doc.setFont(fontName, bold ? 'bold' : 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(15, 23, 42);
    doc.text(label, sumX, sumY);
    doc.text(value, rightX, sumY, { align: 'right' });
    sumY += 5.2;
  };

  drawMinimalSummaryRow('Subtotal', formatPdfCurrency(toRupees(invoice.subtotalPaise), usesCalibri));
  if (invoice.discountPaise > 0) {
    drawMinimalSummaryRow('Discount', `- ${formatPdfCurrency(toRupees(invoice.discountPaise), usesCalibri)}`);
  }
  const minExtraChargesList = Array.isArray(invoice.extraCharges) ? invoice.extraCharges : [];
  const minExtraChargesPaise =
    Number(invoice.extraChargesPaise) ||
    minExtraChargesList.reduce((sum, item) => sum + (Number(item.amountPaise) || 0), 0);
  if (minExtraChargesList.length > 0) {
    minExtraChargesList.forEach((charge) => {
      if ((charge.amountPaise || 0) > 0 || charge.description) {
        drawMinimalSummaryRow(
          charge.description || 'Extra Charge',
          `+ ${formatPdfCurrency(toRupees(charge.amountPaise), usesCalibri)}`
        );
      }
    });
  } else if (minExtraChargesPaise > 0) {
    drawMinimalSummaryRow('Extra Charges', `+ ${formatPdfCurrency(toRupees(minExtraChargesPaise), usesCalibri)}`);
  }
  if (taxPaise > 0) {
    drawMinimalSummaryRow('Tax', formatPdfCurrency(toRupees(taxPaise), usesCalibri));
  }

  // Prominent Grand Total band
  doc.setFillColor(234, 88, 12);
  doc.roundedRect(sumX - 2, sumY - 4.0, rightX - sumX + 2, 7.8, 1.2, 1.2, 'F');
  doc.setFont(fontName, 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(255, 255, 255);
  doc.text('Grand Total', sumX + 1, sumY + 1.1);
  doc.text(formatPdfCurrency(toRupees(invoice.totalPaise), usesCalibri), rightX - 1.5, sumY + 1.1, {
    align: 'right'
  });
  sumY += 8.8;

  drawMinimalSummaryRow('Paid Amount', formatPdfCurrency(toRupees(invoice.paidPaise), usesCalibri), true);

  // E. Our Service (Left) & Authorised Signatory (Right) on the SAME Horizontal Line
  cursorY = Math.max(noteY, sumY) + 8;
  if (cursorY > pageHeight - 44) {
    doc.addPage();
    cursorY = 18;
  }

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(margin, cursorY - 3, rightX, cursorY - 3);

  const bandStartY = cursorY + 1.5;
  let serviceEndY = bandStartY;
  if (servicesList.length > 0) {
    doc.setFont(fontName, 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(15, 23, 42);
    doc.text('OUR SERVICE', margin, serviceEndY);
    serviceEndY += 4.0;
    doc.setFont(fontName, 'normal');
    doc.setFontSize(8.4);
    doc.setTextColor(71, 85, 105);
    const svcLines = doc.splitTextToSize(servicesList.join(', '), 112) as string[];
    svcLines.forEach((line) => {
      doc.text(line, margin, serviceEndY);
      serviceEndY += 3.9;
    });
  }

  let sigEndY = bandStartY;
  doc.setFont(fontName, 'bold');
  doc.setFontSize(8.4);
  doc.setTextColor(234, 88, 12);
  doc.text('AUTHORISED SIGNATORY', rightX, sigEndY, { align: 'right' });
  sigEndY += 2.2;

  if (branding.signatureDataUrl) {
    safeAddDataUrlImage(doc, branding.signatureDataUrl, rightX - 44, sigEndY, 44, 14);
  }
  sigEndY += 15.5;

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.35);
  doc.line(rightX - 48, sigEndY, rightX, sigEndY);
  sigEndY += 4.2;

  doc.setFont(fontName, 'bold');
  doc.setFontSize(9.2);
  doc.setTextColor(15, 23, 42);
  doc.text(companyName, rightX, sigEndY, { align: 'right' });
  sigEndY += 6;

  cursorY = Math.max(serviceEndY + 4, sigEndY);

  // F. Single-Line Centered Footer (never split by newlines)
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(margin, cursorY, rightX, cursorY);
  cursorY += 5.2;

  doc.setTextColor(71, 85, 105);
  drawSingleLineCenteredFooter(
    doc,
    footerText,
    fontName,
    pageWidth / 2,
    cursorY,
    contentWidth,
    8.6,
    5.5
  );

  return doc;
}

export interface InvoicePdfOptions {
  layout?: InvoiceLayoutMode;
  paperSize?: ThermalPaperSize;
}

export async function generateInvoicePdfDocument(
  invoice: InvoiceRecord,
  options?: InvoicePdfOptions
): Promise<jsPDF> {
  const layout = normalizeInvoiceLayoutMode(options?.layout);
  if (layout === 'minimal') {
    return generateMinimalInvoicePdfDocument(invoice);
  }

  const paperSize = normalizeThermalPaperSize(options?.paperSize);
  const spec = THERMAL_PAPER_SPECS[paperSize];

  // Pass 1: measure exact required roll height on scratch page with same font metrics
  const measureDoc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [spec.widthMm, 2000]
  });
  const fontName = await registerCalibriFont(measureDoc);
  const usesCalibri = fontName === 'Calibri';
  const measuredEndY = renderThermalInvoicePdfContent(measureDoc, invoice, paperSize, fontName, usesCalibri);
  const exactHeightMm = Math.max(95, Math.ceil(measuredEndY + 4));

  // Pass 2: render onto exact-sized continuous thermal roll document (no A4 squeezing or truncation)
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [spec.widthMm, exactHeightMm]
  });
  const finalFont = await registerCalibriFont(doc);
  renderThermalInvoicePdfContent(doc, invoice, paperSize, finalFont, finalFont === 'Calibri');

  return doc;
}

export async function generateInvoicePdfBlob(
  invoice: InvoiceRecord,
  options?: InvoicePdfOptions
): Promise<Blob> {
  const doc = await generateInvoicePdfDocument(invoice, options);
  return doc.output('blob');
}

let invoiceDownloadSeq = 0;

export async function downloadInvoicePdf(
  invoice: InvoiceRecord,
  options?: SaveFileOptions & InvoicePdfOptions
): Promise<FileSaveResult> {
  const layout = normalizeInvoiceLayoutMode(options?.layout);
  const paperSize = normalizeThermalPaperSize(options?.paperSize);
  const blob = await generateInvoicePdfBlob(invoice, { layout, paperSize });
  const fileName = buildSafeInvoicePdfFileName(invoice.invoiceNumber);
  const res = await saveFileToDevice(fileName, blob, 'application/pdf', {
    ...options,
    preventOverwrite: options?.preventOverwrite ?? true
  });
  if (!res.success) {
    throw new Error(res.error || 'Failed to save Invoice PDF.');
  }

  if (res.saveMethod === 'NATIVE_FILESYSTEM' && !res.fallbackFromNative) {
    const savedFileName = res.fileName || fileName;
    const downloadKey = `inv_${invoice.invoiceId}_${++invoiceDownloadSeq}_${Date.now()}_${savedFileName}`;
    const notifResult = await verifyAndNotifyInvoicePdfDownloaded({
      fileName: savedFileName,
      fileUri: res.path,
      downloadKey,
      requestPermission: !options?.shareAfterSave
    });
    if (!notifResult.verified) {
      throw new Error(notifResult.error || 'Saved Invoice PDF could not be verified on device.');
    }
    return {
      ...res,
      notificationShown: notifResult.notified,
      notificationPermissionDenied: notifResult.permissionDenied
    };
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
  let finalSum = 0;

  const bodyRows = filtered.map((s) => {
    const gross = toRupees(s.billValuePaise);
    const finalVal = toRupees(s.finalValuePaise);
    grossSum += gross;
    finalSum += finalVal;

    const tankTypes = s.tanks.map((t) => t.tankType).join('\n');
    const dims = s.tanks
      .map((t) =>
        Number(t.length) > 0 && Number(t.breadth) > 0 && Number(t.height) > 0
          ? `${t.length}x${t.breadth}x${t.height} ft`
          : t.measurementMode === 'SINTEX' || String(t.tankType || '').toLowerCase() === 'sintex'
            ? 'Sintex'
            : '-'
      )
      .join('\n');
    const caps = s.tanks.map((t) => `${t.capacityLitres.toLocaleString('en-IN')} L`).join('\n');

    return [
      s.workDate,
      s.billNumber,
      formatCustomerDisplayName(s.customerName, s.customerPrefix),
      s.location,
      s.contactNumber,
      String(s.totalTanks),
      tankTypes,
      dims,
      caps,
      formatPdfCurrency(gross, usesCalibri),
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
        'Bill No.',
        'Customer Name',
        'Location',
        'Contact',
        'Tanks',
        'Type',
        'Measurements',
        'Capacity (L)',
        'Gross (₹)',
        'Final (₹)',
        'Mode'
      ]
    ],
    body:
      bodyRows.length > 0
        ? bodyRows
        : [['—', '—', 'No records', '', '', '', '', '', '', '', '', '']],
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
      0: { cellWidth: 21 },
      1: { cellWidth: 20 },
      2: { cellWidth: 38 },
      3: { cellWidth: 36 },
      4: { cellWidth: 24 },
      5: { cellWidth: 11, halign: 'center' },
      6: { cellWidth: 14 },
      7: { cellWidth: 27 },
      8: { cellWidth: 22 },
      9: { cellWidth: 21, halign: 'right' },
      10: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
      11: { cellWidth: 17, halign: 'center' }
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
    `Total Active Sites: ${filtered.length}   |   Gross: ${formatPdfCurrency(grossSum, usesCalibri)}   |   Final Net Billing: ${formatPdfCurrency(finalSum, usesCalibri)}`,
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
        : [['—', 'Official', 'No records', '—', '—', formatPdfCurrency(0, usesCalibri)]],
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
  const officialCatSummary = Object.entries(summary.officialCategoryTotalsPaise)
    .filter(([, paise]) => paise > 0)
    .map(([cat, paise]) => `${cat}: ${formatPdfCurrency(toRupees(paise), usesCalibri)}`)
    .join('  |  ') || 'No official expenses recorded';
  doc.text(officialCatSummary, margin + 3, cursorY + 9.5, { maxWidth: contentWidth - 6 });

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
        : [['—', 'Personal', 'No records', '—', formatPdfCurrency(0, usesCalibri)]],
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
  const personalCatSummary = Object.entries(summary.personalCategoryTotalsPaise)
    .filter(([, paise]) => paise > 0)
    .map(([cat, paise]) => `${cat}: ${formatPdfCurrency(toRupees(paise), usesCalibri)}`)
    .join('  |  ') || 'No personal expenses recorded';
  doc.text(personalCatSummary, margin + 3, cursorY + 9.5, { maxWidth: contentWidth - 6 });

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
      customerName: formatCustomerDisplayName(s.customerName, s.customerPrefix),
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

      if (Array.isArray(off.customEntries)) {
        for (const item of off.customEntries) {
          const catName = String(item?.categoryName || '').trim() || 'Official Expense';
          pushOfficial(catName, `${catName}${offNote}`, item?.amountPaise ?? 0);
        }
      }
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

      if (Array.isArray(pers.customEntries)) {
        for (const item of pers.customEntries) {
          const catName = String(item?.categoryName || '').trim() || 'Personal Expense';
          pushPersonal(catName, `${catName}${persNote}`, item?.amountPaise ?? 0);
        }
      }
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

    // Bottom Footer with Page Numbers on every page
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 11.5, pageWidth - margin, pageHeight - 11.5);
    doc.setFont(fontName, 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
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
  const cardH = 15;

  const kpiCards: Array<{
    title: string;
    value: string;
    fill: [number, number, number];
    border: [number, number, number];
    text: [number, number, number];
  }> = [
    {
      title: 'TOTAL INCOME',
      value: formatPdfCurrency(report.totalIncomeRupees, usesCalibri),
      fill: [236, 253, 245],
      border: [167, 243, 208],
      text: [4, 120, 87]
    },
    {
      title: 'TOTAL EXPENSES',
      value: formatPdfCurrency(report.totalExpenseRupees, usesCalibri),
      fill: [254, 242, 242],
      border: [254, 202, 202],
      text: [185, 28, 28]
    },
    {
      title: 'CLOSING BALANCE',
      value: formatPdfCurrency(report.closingBalanceRupees, usesCalibri),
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
  });

  // 2. Income Details Section
  y += cardH + 6;
  doc.setFont(fontName, 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text(`INCOME DETAILS (${report.incomeRows.length} Records)`, margin, y);

  const incomeTableBody = report.incomeRows.map((row) => [
    row.date,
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
              'No records',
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
      0: { cellWidth: 24 },
      1: { cellWidth: 78 },
      2: { cellWidth: 68 },
      3: { cellWidth: 34 },
      4: { cellWidth: 38, halign: 'right', fontStyle: 'bold' },
      5: { cellWidth: 31, halign: 'center' }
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
              'No records',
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

export async function generateDownloadCenterSitePdfDocument(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<jsPDF> {
  const data = buildDownloadCenterSiteExportData(sites, startDate, endDate);
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4'
  });

  const fontName = await registerCalibriFont(doc);
  const usesCalibri = fontName === 'Calibri';
  const margin = 10;

  const startY = addLandscapeReportHeader(
    doc,
    fontName,
    'SITE DETAILS EXPORT',
    data.startDateDisplay,
    data.endDateDisplay,
    branding
  );

  const bodyRows = data.rows.map((r) => [
    r.siteNumber,
    r.dateDisplay,
    r.customerName,
    r.contactNumber,
    r.address,
    r.billBookNumber,
    r.tankType,
    String(r.qty),
    r.measurement,
    r.capacityDisplay,
    formatPdfCurrency(r.ratePerTankRupees, usesCalibri),
    formatPdfCurrency(r.rowTotalRupees, usesCalibri),
    r.isPrimarySiteRow && r.siteBillingTotalRupees !== null
      ? formatPdfCurrency(r.siteBillingTotalRupees, usesCalibri)
      : '-',
    r.isPrimarySiteRow ? r.paymentMode : '-',
    r.isPrimarySiteRow && r.paidAmountRupees !== null
      ? formatPdfCurrency(r.paidAmountRupees, usesCalibri)
      : '-',
    r.isPrimarySiteRow && r.balanceDueRupees !== null
      ? formatPdfCurrency(r.balanceDueRupees, usesCalibri)
      : '-'
  ]);

  autoTable(doc, {
    startY,
    margin: { left: margin, right: margin, bottom: 14 },
    showHead: 'everyPage',
    head: [
      [
        'Site',
        'Date',
        'Customer',
        'Contact',
        'Address',
        'Bill No.',
        'Type',
        'Qty',
        'Size',
        'Capacity',
        'Rate/Tank',
        'Row Total',
        'Bill Total',
        'Mode',
        'Paid',
        'Due'
      ]
    ],
    body:
      bodyRows.length > 0
        ? bodyRows
        : [['—', '—', 'No records', '', '', '', '', '', '', '', '', '', '', '', '', '']],
    styles: {
      font: fontName,
      fontSize: 7.2,
      cellPadding: 1.5,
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
      fontSize: 7.5
    },
    columnStyles: {
      0: { cellWidth: 11 },
      1: { cellWidth: 17 },
      2: { cellWidth: 24 },
      3: { cellWidth: 19 },
      4: { cellWidth: 23 },
      5: { cellWidth: 15 },
      6: { cellWidth: 10 },
      7: { cellWidth: 8, halign: 'center' },
      8: { cellWidth: 19 },
      9: { cellWidth: 16, halign: 'right' },
      10: { cellWidth: 18, halign: 'right' },
      11: { cellWidth: 18, halign: 'right' },
      12: { cellWidth: 19, halign: 'right', fontStyle: 'bold' },
      13: { cellWidth: 14, halign: 'center' },
      14: { cellWidth: 18, halign: 'right' },
      15: { cellWidth: 14, halign: 'right' }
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
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text(
    `Sites: ${data.siteCount}   |   Total Billing: ${formatPdfCurrency(data.totalBillingRupees, usesCalibri)}   |   Total Paid: ${formatPdfCurrency(data.totalPaidRupees, usesCalibri)}   |   Balance Due: ${formatPdfCurrency(data.totalBalanceDueRupees, usesCalibri)}`,
    margin + 4,
    summaryY + 7.5
  );

  applyLandscapePageNumbers(doc, fontName);
  return doc;
}

export async function generateDownloadCenterAccountPdfDocument(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<jsPDF> {
  const data = buildDownloadCenterAccountExportData(sites, accounts, startDate, endDate);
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
    'ACCOUNT DETAILS EXPORT',
    data.startDateDisplay,
    data.endDateDisplay,
    branding
  );

  const bodyRows = data.rows.map((r) => [
    r.dateDisplay,
    r.transactionType,
    r.category,
    r.officialExpensePaise > 0 ? formatPdfCurrency(r.officialExpenseRupees, usesCalibri) : '-',
    r.personalExpensePaise > 0 ? formatPdfCurrency(r.personalExpenseRupees, usesCalibri) : '-',
    r.incomePaise > 0 ? formatPdfCurrency(r.incomeRupees, usesCalibri) : '-',
    r.description,
    r.paymentMode,
    formatPdfCurrency(r.amountRupees, usesCalibri)
  ]);

  autoTable(doc, {
    startY,
    margin: { left: margin, right: margin, bottom: 14 },
    showHead: 'everyPage',
    head: [
      [
        'Date',
        'Type',
        'Category',
        'Official (₹)',
        'Personal (₹)',
        'Income (₹)',
        'Description / Reference',
        'Mode',
        'Amount (₹)'
      ]
    ],
    body:
      bodyRows.length > 0
        ? bodyRows
        : [['—', '—', '—', '-', '-', '-', 'No records', '-', formatPdfCurrency(0, usesCalibri)]],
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
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontSize: 8.5
    },
    columnStyles: {
      0: { cellWidth: 22 },
      1: { cellWidth: 28 },
      2: { cellWidth: 32 },
      3: { cellWidth: 24, halign: 'right' },
      4: { cellWidth: 24, halign: 'right' },
      5: { cellWidth: 24, halign: 'right' },
      6: { cellWidth: 60 },
      7: { cellWidth: 18, halign: 'center' },
      8: { cellWidth: 28, halign: 'right', fontStyle: 'bold' }
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252]
    }
  });

  const endY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || startY + 20;
  const pageHeight = doc.internal.pageSize.getHeight();
  const pageWidth = doc.internal.pageSize.getWidth();
  const summaryY = endY + 8 > pageHeight - 28 ? (doc.addPage(), 22) : endY + 8;

  doc.setFillColor(241, 245, 249);
  doc.roundedRect(margin, summaryY, pageWidth - margin * 2, 18, 2, 2, 'F');
  const cols = [
    { label: 'Total Income', value: formatPdfCurrency(data.totalIncomeRupees, usesCalibri), color: [21, 128, 61] as [number, number, number] },
    { label: 'Official Expense', value: formatPdfCurrency(data.totalOfficialExpenseRupees, usesCalibri), color: [3, 105, 161] as [number, number, number] },
    { label: 'Personal Expense', value: formatPdfCurrency(data.totalPersonalExpenseRupees, usesCalibri), color: [15, 118, 110] as [number, number, number] },
    { label: 'Total Expense', value: formatPdfCurrency(data.totalExpenseRupees, usesCalibri), color: [185, 28, 28] as [number, number, number] },
    { label: 'Net Balance', value: formatPdfCurrency(data.netBalanceRupees, usesCalibri), color: [15, 23, 42] as [number, number, number] }
  ];
  const colW = (pageWidth - margin * 2 - 8) / cols.length;
  cols.forEach((c, idx) => {
    const cx = margin + 4 + idx * colW;
    doc.setFont(fontName, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(c.label, cx, summaryY + 6.5);
    doc.setFont(fontName, 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(...c.color);
    doc.text(c.value, cx, summaryY + 13.5);
  });

  applyLandscapePageNumbers(doc, fontName);
  return doc;
}

export async function downloadDownloadCenterSitePdf(
  sites: SiteRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<FileSaveResult & { notificationResult?: PdfDownloadNotificationResult }> {
  const fileName = buildDownloadCenterFileName('site', 'pdf', startDate, endDate);
  const doc = await generateDownloadCenterSitePdfDocument(sites, startDate, endDate, branding);
  const blob = doc.output('blob');
  return saveDownloadCenterExportAndNotify({
    fileName,
    blob,
    mimeType: 'application/pdf'
  });
}

export async function downloadDownloadCenterAccountPdf(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string,
  branding: BusinessBrandingConfig = DEFAULT_BUSINESS_BRANDING
): Promise<FileSaveResult & { notificationResult?: PdfDownloadNotificationResult }> {
  const fileName = buildDownloadCenterFileName('account', 'pdf', startDate, endDate);
  const doc = await generateDownloadCenterAccountPdfDocument(sites, accounts, startDate, endDate, branding);
  const blob = doc.output('blob');
  return saveDownloadCenterExportAndNotify({
    fileName,
    blob,
    mimeType: 'application/pdf'
  });
}
