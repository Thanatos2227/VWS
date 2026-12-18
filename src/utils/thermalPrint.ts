import { Capacitor } from '@capacitor/core';

export type ThermalPaperSize = '80mm' | '58mm';
export type InvoiceLayoutMode = 'thermal' | 'minimal';

export interface ThermalPaperSpec {
  size: ThermalPaperSize;
  label: string;
  widthMm: number;
  marginMm: number;
  contentWidthMm: number;
  previewMaxWidthPx: number;
  mediaMilsWidth: number;
  mediaMilsHeight: number;
}

export const THERMAL_PAPER_SPECS: Record<ThermalPaperSize, ThermalPaperSpec> = {
  '80mm': {
    size: '80mm',
    label: '80 mm',
    widthMm: 80,
    marginMm: 3,
    contentWidthMm: 74,
    previewMaxWidthPx: 360,
    mediaMilsWidth: 3150,
    mediaMilsHeight: 11693
  },
  '58mm': {
    size: '58mm',
    label: '58 mm',
    widthMm: 58,
    marginMm: 2,
    contentWidthMm: 54,
    previewMaxWidthPx: 290,
    mediaMilsWidth: 2283,
    mediaMilsHeight: 11693
  }
};

const STORAGE_KEY = 'vws_thermal_paper_size';
const LAYOUT_STORAGE_KEY = 'vws_invoice_layout_mode';

export function normalizeInvoiceLayoutMode(raw?: string | null): InvoiceLayoutMode {
  return raw === 'minimal' ? 'minimal' : 'thermal';
}

export function loadPreferredInvoiceLayout(): InvoiceLayoutMode {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return normalizeInvoiceLayoutMode(window.localStorage.getItem(LAYOUT_STORAGE_KEY));
    }
  } catch {
    // Ignore storage access errors in restricted runtimes
  }
  return 'thermal';
}

export function savePreferredInvoiceLayout(layout: InvoiceLayoutMode): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LAYOUT_STORAGE_KEY, normalizeInvoiceLayoutMode(layout));
    }
  } catch {
    // Ignore storage access errors
  }
}

export function normalizeThermalPaperSize(raw?: string | null): ThermalPaperSize {
  return raw === '58mm' ? '58mm' : '80mm';
}

export function loadPreferredThermalPaperSize(): ThermalPaperSize {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return normalizeThermalPaperSize(window.localStorage.getItem(STORAGE_KEY));
    }
  } catch {
    // Ignore storage access errors in restricted runtimes
  }
  return '80mm';
}

export function savePreferredThermalPaperSize(size: ThermalPaperSize): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, normalizeThermalPaperSize(size));
    }
  } catch {
    // Ignore storage access errors
  }
}

export function sanitizeVwsInvoiceCompanyName(
  businessName?: string | null,
  brandTagline?: string | null
): string {
  const candidates = [businessName, brandTagline];
  for (const raw of candidates) {
    const cleaned = String(raw || '')
      .replace(/TANKRO\s*\/?\s*/gi, '')
      .replace(/Easy\s*Bill\s*Generator/gi, '')
      .trim();
    if (cleaned) {
      return cleaned.toUpperCase() === 'VETRI WATER SOLUTIONS' ? 'VETRI WATER SOLUTIONS' : cleaned;
    }
  }
  return 'VETRI WATER SOLUTIONS';
}

export function sanitizeVwsFranchiseLabel(franchiseLabel?: string | null): string {
  const cleaned = String(franchiseLabel || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/TANKRO\s*\/?\s*/gi, '')
    .replace(/Easy\s*Bill\s*Generator/gi, '')
    .trim();
  return cleaned;
}

export function sanitizeVwsInvoiceFooter(thankYouMessage?: string | null): string {
  const raw = String(thankYouMessage || '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/TANKRO/gi, '')
    .replace(/Easy\s*Bill\s*Generator/gi, '')
    .trim();
  if (!raw || /^thank you for your business[!.]?$/i.test(raw)) {
    return 'Thank you for choosing Vetri Water Solutions.';
  }
  return raw;
}

export function sanitizeVwsServicesList(services?: string[] | null): string[] {
  if (!Array.isArray(services)) return [];
  return services
    .map((s) =>
      String(s || '')
        .replace(/TANKRO\s*\/?\s*/gi, '')
        .replace(/Easy\s*Bill\s*Generator/gi, '')
        .trim()
    )
    .filter(Boolean);
}

export interface ThermalPrintPayload {
  fileName: string;
  layout?: InvoiceLayoutMode;
  paperSize: ThermalPaperSize;
  pdfBase64?: string;
}

export interface ThermalPrintResult {
  printed: boolean;
  method: 'ANDROID_PRINT_MANAGER' | 'BROWSER_PRINT';
  layout?: InvoiceLayoutMode;
  paperSize: ThermalPaperSize;
  error?: string;
}

interface VwsThermalPrintNative {
  printPdf(options: {
    fileName: string;
    base64Pdf: string;
    paperSize: ThermalPaperSize;
    layout?: InvoiceLayoutMode;
  }): Promise<{ started: boolean; jobName?: string }>;
}

function getThermalPrintPlugin(): VwsThermalPrintNative | null {
  const capAny = Capacitor as unknown as {
    Plugins?: { VwsThermalPrint?: VwsThermalPrintNative };
    registerPlugin?: <T>(pluginName: string) => T;
  };
  if (capAny.Plugins?.VwsThermalPrint?.printPdf) {
    return capAny.Plugins.VwsThermalPrint;
  }
  if (
    typeof Capacitor.isPluginAvailable === 'function' &&
    Capacitor.isPluginAvailable('VwsThermalPrint') &&
    typeof capAny.registerPlugin === 'function'
  ) {
    return capAny.registerPlugin<VwsThermalPrintNative>('VwsThermalPrint');
  }
  return null;
}

type ThermalPrintTestHandler = (payload: ThermalPrintPayload) => Promise<ThermalPrintResult>;
let testThermalPrintHandler: ThermalPrintTestHandler | null = null;

export function setThermalPrintHandlerForTesting(handler: ThermalPrintTestHandler | null): void {
  testThermalPrintHandler = handler;
}

function injectThermalPrintPageStyle(layout: InvoiceLayoutMode, paperSize: ThermalPaperSize): void {
  if (typeof document === 'undefined') return;
  const spec = THERMAL_PAPER_SPECS[paperSize];
  let styleEl = document.getElementById('vws-thermal-page-style') as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'vws-thermal-page-style';
    document.head.appendChild(styleEl);
  }
  if (layout === 'minimal') {
    styleEl.textContent = `
      @media print {
        @page {
          size: A4 portrait;
          margin: 10mm;
        }
        #vws-printable-invoice {
          width: 100% !important;
          max-width: 190mm !important;
          margin: 0 auto !important;
          padding: 0 !important;
          background: #ffffff !important;
          border: none !important;
          box-shadow: none !important;
        }
      }
    `;
    return;
  }
  styleEl.textContent = `
    @media print {
      @page {
        size: ${spec.widthMm}mm auto;
        margin: 2mm;
      }
      #vws-printable-invoice {
        width: ${spec.contentWidthMm}mm !important;
        max-width: ${spec.contentWidthMm}mm !important;
        margin: 0 auto !important;
        padding: 1.5mm !important;
        background: #ffffff !important;
        color: #000000 !important;
        border: none !important;
        box-shadow: none !important;
        font-size: ${paperSize === '58mm' ? '8.5px' : '9.5px'} !important;
        line-height: 1.28 !important;
      }
      #vws-printable-invoice * {
        color: #000000 !important;
        box-shadow: none !important;
      }
    }
  `;
}

async function blobToArrayBufferSafe(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error || new Error('Failed to read PDF blob'));
    reader.readAsArrayBuffer(blob);
  });
}

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blobToArrayBufferSafe(blob));
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

export function canUseNativeOrTestThermalPrint(): boolean {
  return Boolean(testThermalPrintHandler || Capacitor.isNativePlatform());
}

export async function printThermalInvoice(params: {
  invoiceNumber: string;
  layout?: InvoiceLayoutMode;
  paperSize: ThermalPaperSize;
  createPdfBlob: () => Promise<Blob>;
}): Promise<ThermalPrintResult> {
  const layout = normalizeInvoiceLayoutMode(params.layout);
  const paperSize = normalizeThermalPaperSize(params.paperSize);
  const safeNum =
    String(params.invoiceNumber || '')
      .trim()
      .replace(/[^A-Za-z0-9_-]/g, '_') || 'Bill';
  const fileName =
    layout === 'minimal'
      ? `VWS_Invoice_${safeNum}_minimal.pdf`
      : `VWS_Invoice_${safeNum}_${paperSize}.pdf`;

  if (testThermalPrintHandler) {
    const blob = await params.createPdfBlob();
    const pdfBase64 = await blobToBase64(blob);
    return testThermalPrintHandler({ fileName, layout, paperSize, pdfBase64 });
  }

  if (Capacitor.isNativePlatform()) {
    const plugin = getThermalPrintPlugin();
    if (plugin) {
      const blob = await params.createPdfBlob();
      const base64Pdf = await blobToBase64(blob);
      const res = await plugin.printPdf({ fileName, base64Pdf, paperSize, layout });
      return {
        printed: Boolean(res?.started),
        method: 'ANDROID_PRINT_MANAGER',
        layout,
        paperSize
      };
    }
  }

  injectThermalPrintPageStyle(layout, paperSize);
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
    return {
      printed: true,
      method: 'BROWSER_PRINT',
      layout,
      paperSize
    };
  }

  return {
    printed: false,
    method: 'BROWSER_PRINT',
    layout,
    paperSize,
    error: 'Printing is unavailable in the current environment.'
  };
}
