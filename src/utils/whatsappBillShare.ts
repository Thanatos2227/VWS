import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  buildSafeInvoicePdfFileName,
  downloadInvoicePdf,
  generateInvoicePdfBlob
} from '../services/pdfService';
import {
  loadPreferredInvoiceLayout,
  loadPreferredThermalPaperSize,
  type InvoiceLayoutMode,
  type ThermalPaperSize
} from './thermalPrint';
import { applyBrandingToInvoice } from '../services/invoiceService';
import type { BusinessBrandingConfig, InvoiceRecord } from '../types/database';
import { formatCustomerDisplayName } from './customerPrefix';
import { saveFileToDevice } from './fileDownloader';
import { formatIsoDateToDisplayDDMMYYYY } from './kolkataDate';
import { formatIndianRupees, toRupees } from './money';
import { buildWhatsAppChatUrl, normalizePhoneForWhatsApp } from './whatsappReminderShare';

export interface VwsWhatsAppSharePluginNative {
  sharePdfToWhatsApp(options: {
    fileName: string;
    base64Pdf: string;
    phoneDigits?: string;
    text?: string;
    chooserTitle?: string;
  }): Promise<{
    opened: boolean;
    whatsappAvailable: boolean;
    method: 'WHATSAPP_DIRECT' | 'ANDROID_SHARE_CHOOSER';
    targetPackage?: string;
    fileUri?: string;
  }>;
}

let cachedWhatsAppPlugin: VwsWhatsAppSharePluginNative | null = null;

function getNativeWhatsAppSharePlugin(): VwsWhatsAppSharePluginNative | null {
  if (!Capacitor.isNativePlatform()) return null;
  const capAny = Capacitor as unknown as {
    registerPlugin?: <T>(pluginName: string) => T;
    Plugins?: Record<string, unknown>;
  };
  if (typeof capAny.registerPlugin === 'function') {
    if (!cachedWhatsAppPlugin) {
      cachedWhatsAppPlugin = capAny.registerPlugin<VwsWhatsAppSharePluginNative>('VwsWhatsAppShare');
    }
    return cachedWhatsAppPlugin;
  }
  if (!cachedWhatsAppPlugin && typeof registerPlugin === 'function') {
    cachedWhatsAppPlugin = registerPlugin<VwsWhatsAppSharePluginNative>('VwsWhatsAppShare');
  }
  return cachedWhatsAppPlugin;
}

export type BillShareOutcomeStatus =
  | 'WHATSAPP_OPENED'
  | 'ANDROID_SHARE_FALLBACK_OPENED'
  | 'WHATSAPP_UNAVAILABLE_FALLBACK'
  | 'SHARE_CANCELLED'
  | 'SHARE_FAILED';

export interface BillWhatsAppShareResult {
  status: BillShareOutcomeStatus;
  shareInitiated: boolean;
  whatsappAvailable: boolean;
  targetPackage?: string;
  fileName: string;
  fileUri?: string;
  fallbackWhatsAppUrl: string;
  message: string;
}

async function blobToBase64Pdf(blob: Blob): Promise<string> {
  let buffer: ArrayBuffer;
  if (typeof blob.arrayBuffer === 'function') {
    buffer = await blob.arrayBuffer();
  } else if (typeof FileReader !== 'undefined') {
    buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new Error('Failed to read PDF Blob as ArrayBuffer.'));
        }
      };
      reader.onerror = () => reject(reader.error || new Error('FileReader failed on PDF Blob.'));
      reader.readAsArrayBuffer(blob);
    });
  } else {
    buffer = await new Response(blob).arrayBuffer();
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Formats a concise customer-facing WhatsApp message for a saved Service Bill.
 * Strictly excludes Due Amount / Balance Due / Outstanding Amount per client rules.
 */
export function buildInvoiceWhatsAppMessage(
  invoice: InvoiceRecord,
  branding?: BusinessBrandingConfig | null
): string {
  const effective = applyBrandingToInvoice(invoice, branding);
  const companyName = effective.brandingSnapshot?.businessName || branding?.businessName || 'VETRI WATER SOLUTIONS';
  const franchiseLabel = effective.brandingSnapshot?.franchiseLabel?.trim() || '';
  const customerLabel = formatCustomerDisplayName(effective.customerName, effective.customerPrefix);
  const receiptDate = formatIsoDateToDisplayDDMMYYYY(effective.invoiceDate);

  const lines = [
    `${companyName} — Service Bill`,
    ...(franchiseLabel ? [franchiseLabel] : []),
    `Receipt No.: ${effective.invoiceNumber}`,
    `Receipt Date: ${receiptDate}`,
    `Customer: ${customerLabel}`,
    `Payment Mode: ${effective.paymentMode}`,
    `Grand Total: ${formatIndianRupees(toRupees(effective.totalPaise))}`,
    `Paid Amount: ${formatIndianRupees(toRupees(effective.paidPaise))}`,
    `Thank you for choosing ${companyName}.`
  ];
  return lines.join('\n');
}

/**
 * Generates the saved Service Bill PDF using existing template settings and launches
 * Android WhatsApp / native Share sheet without ever creating a duplicate invoice or
 * falsely claiming delivery before the owner confirms and sends inside WhatsApp.
 */
export async function shareInvoicePdfViaWhatsApp(params: {
  invoice: InvoiceRecord;
  branding?: BusinessBrandingConfig | null;
  customerPhone?: string;
  shareMessage?: string;
  layout?: InvoiceLayoutMode;
  paperSize?: ThermalPaperSize;
}): Promise<BillWhatsAppShareResult> {
  const effectiveInvoice = applyBrandingToInvoice(params.invoice, params.branding);
  const layout = params.layout || loadPreferredInvoiceLayout();
  const paperSize = params.paperSize || loadPreferredThermalPaperSize();
  const targetPhone = params.customerPhone ?? effectiveInvoice.customerContact ?? '';
  const phoneDigits = normalizePhoneForWhatsApp(targetPhone);
  const shareMessage =
    params.shareMessage?.trim() || buildInvoiceWhatsAppMessage(effectiveInvoice, params.branding);
  const fallbackWhatsAppUrl = buildWhatsAppChatUrl(targetPhone, shareMessage);
  const fileName = buildSafeInvoicePdfFileName(effectiveInvoice.invoiceNumber);

  const blob = await generateInvoicePdfBlob(effectiveInvoice, { layout, paperSize });

  if (Capacitor.isNativePlatform()) {
    const nativePlugin = getNativeWhatsAppSharePlugin();
    if (nativePlugin && typeof nativePlugin.sharePdfToWhatsApp === 'function') {
      try {
        const base64Pdf = await blobToBase64Pdf(blob);
        const nativeRes = await nativePlugin.sharePdfToWhatsApp({
          fileName,
          base64Pdf,
          phoneDigits,
          text: shareMessage,
          chooserTitle: `Share Service Bill #${effectiveInvoice.invoiceNumber}`
        });
        if (nativeRes.method === 'WHATSAPP_DIRECT') {
          return {
            status: 'WHATSAPP_OPENED',
            shareInitiated: true,
            whatsappAvailable: true,
            targetPackage: nativeRes.targetPackage,
            fileName,
            fileUri: nativeRes.fileUri,
            fallbackWhatsAppUrl,
            message:
              'WhatsApp opened with the Service Bill PDF attached and customer number prefilled. Please review and tap Send in WhatsApp — VWS does not auto-send or claim delivery.'
          };
        }
        return {
          status: 'ANDROID_SHARE_FALLBACK_OPENED',
          shareInitiated: true,
          whatsappAvailable: false,
          fileName,
          fileUri: nativeRes.fileUri,
          fallbackWhatsAppUrl,
          message:
            'WhatsApp was not available directly; opened the standard Android Share options with the Service Bill PDF attached.'
        };
      } catch (nativeErr) {
        const msg = nativeErr instanceof Error ? nativeErr.message : '';
        if (/cancel|dismiss|abort/i.test(msg)) {
          return {
            status: 'SHARE_CANCELLED',
            shareInitiated: true,
            whatsappAvailable: false,
            fileName,
            fallbackWhatsAppUrl,
            message: 'Sharing was cancelled before sending. Service Bill was not marked as sent.'
          };
        }
        // Fall through to standard Capacitor Share fallback below
      }
    }

    const capShareRes = await downloadInvoicePdf(effectiveInvoice, {
      layout,
      paperSize,
      shareAfterSave: true,
      shareTitle: `Service Bill #${effectiveInvoice.invoiceNumber}`
    });
    if (capShareRes.shared) {
      return {
        status: 'ANDROID_SHARE_FALLBACK_OPENED',
        shareInitiated: true,
        whatsappAvailable: false,
        fileName: capShareRes.fileName || fileName,
        fileUri: capShareRes.path,
        fallbackWhatsAppUrl,
        message:
          'Opened Android Share options with the Service Bill PDF attached. Verify and confirm sending inside your chosen app.'
      };
    }
    if (capShareRes.shareCancelled) {
      return {
        status: 'SHARE_CANCELLED',
        shareInitiated: true,
        whatsappAvailable: false,
        fileName: capShareRes.fileName || fileName,
        fileUri: capShareRes.path,
        fallbackWhatsAppUrl,
        message: 'Sharing was dismissed before sending. Saved Service Bill remains unchanged.'
      };
    }
    return {
      status: 'WHATSAPP_UNAVAILABLE_FALLBACK',
      shareInitiated: true,
      whatsappAvailable: false,
      fileName: capShareRes.fileName || fileName,
      fileUri: capShareRes.path,
      fallbackWhatsAppUrl,
      message:
        'Direct WhatsApp sharing is unavailable. Service Bill PDF has been saved; use standard Share or Open WhatsApp Chat below.'
    };
  }

  // Non-native / Desktop browser fallback
  const saveRes = await saveFileToDevice(fileName, blob, 'application/pdf', {
    preventOverwrite: true
  });
  if (!saveRes.success) {
    return {
      status: 'SHARE_FAILED',
      shareInitiated: true,
      whatsappAvailable: false,
      fileName,
      fallbackWhatsAppUrl,
      message: saveRes.error || 'Failed to generate Service Bill PDF for sharing.'
    };
  }

  return {
    status: 'WHATSAPP_UNAVAILABLE_FALLBACK',
    shareInitiated: true,
    whatsappAvailable: false,
    fileName: saveRes.fileName || fileName,
    fileUri: saveRes.path,
    fallbackWhatsAppUrl,
    message:
      'Service Bill PDF downloaded. Click "Open WhatsApp Chat" below to review the prefilled customer number and attach the PDF manually.'
  };
}
