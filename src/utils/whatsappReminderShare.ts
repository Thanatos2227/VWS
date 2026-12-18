import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { saveFileToDevice } from './fileDownloader';
import type { GeneratedServiceReminderJpeg } from './serviceReminderJpeg';

export type ReminderShareOutcomeStatus =
  | 'SHARE_COMPLETED'
  | 'SHARE_CANCELLED'
  | 'WHATSAPP_UNAVAILABLE_FALLBACK'
  | 'SHARE_FAILED';

export interface ReminderShareResult {
  status: ReminderShareOutcomeStatus;
  shareInitiated: boolean;
  shareCompleted: boolean;
  shareCancelled: boolean;
  targetPackage?: string;
  fileName: string;
  savedUri?: string;
  fallbackWhatsAppUrl: string;
  message: string;
}

export function normalizePhoneForWhatsApp(rawPhone: string): string {
  const digits = String(rawPhone || '').replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export function buildWhatsAppChatUrl(rawPhone: string, prefillText: string): string {
  const waPhone = normalizePhoneForWhatsApp(rawPhone);
  const encoded = encodeURIComponent(prefillText || '');
  return waPhone ? `https://wa.me/${waPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

async function blobToArrayBufferSafe(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer();
  }
  if (typeof Response === 'function') {
    return new Response(blob).arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read JPEG Blob as ArrayBuffer.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader failed on JPEG Blob.'));
    reader.readAsArrayBuffer(blob);
  });
}

async function blobToBase64String(blob: Blob): Promise<string> {
  const buffer = await blobToArrayBufferSafe(blob);
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function isShareCancelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /cancel|canceled|cancelled|dismiss|abort/i.test(msg);
}

/**
 * Shares a generated Service Reminder JPEG via Android Share Sheet (supporting WhatsApp)
 * without ever marking a reminder sent automatically or sending background messages.
 */
export async function shareServiceReminderJpeg(params: {
  jpeg: GeneratedServiceReminderJpeg;
  customerPhone: string;
  shareMessage: string;
}): Promise<ReminderShareResult> {
  const { jpeg, customerPhone, shareMessage } = params;
  const fallbackWhatsAppUrl = buildWhatsAppChatUrl(customerPhone, shareMessage);
  const effectiveMessage = shareMessage || jpeg.content.whatsappPrefillMessage;

  if (Capacitor.isNativePlatform()) {
    let savedUri: string | undefined;
    try {
      const base64Data = await blobToBase64String(jpeg.blob);
      try {
        const cacheWrite = await Filesystem.writeFile({
          path: `VWS_Reminders/${jpeg.fileName}`,
          data: base64Data,
          directory: Directory.Cache,
          recursive: true
        });
        savedUri = cacheWrite.uri;
      } catch {
        const docsWrite = await Filesystem.writeFile({
          path: `VWS_Backups/${jpeg.fileName}`,
          data: base64Data,
          directory: Directory.Documents,
          recursive: true
        });
        savedUri = docsWrite.uri;
      }

      let canShareNative = typeof Share.share === 'function';
      if (canShareNative && typeof Share.canShare === 'function') {
        try {
          const capability = await Share.canShare();
          canShareNative = Boolean(capability?.value);
        } catch {
          // Proceed carefully if canShare probe throws
        }
      }

      if (!canShareNative || !savedUri) {
        return {
          status: 'WHATSAPP_UNAVAILABLE_FALLBACK',
          shareInitiated: true,
          shareCompleted: false,
          shareCancelled: false,
          fileName: jpeg.fileName,
          savedUri,
          fallbackWhatsAppUrl,
          message:
            'WhatsApp / Android native share is unavailable on this device. Saved JPEG so you can attach it manually via WhatsApp Chat.'
        };
      }

      const shareRes = await Share.share({
        title: `Service Reminder — ${jpeg.content.customerDisplayName}`,
        text: effectiveMessage,
        files: [savedUri],
        dialogTitle: 'Share Service Reminder via WhatsApp'
      });

      const targetPackage = String(
        (shareRes as { activityType?: string } | undefined)?.activityType || ''
      ).trim();

      return {
        status: 'SHARE_COMPLETED',
        shareInitiated: true,
        shareCompleted: true,
        shareCancelled: false,
        targetPackage: targetPackage || undefined,
        fileName: jpeg.fileName,
        savedUri,
        fallbackWhatsAppUrl,
        message: targetPackage
          ? `Share sheet completed (${targetPackage}). If you sent the reminder in WhatsApp, click "Mark Reminder Sent" to confirm.`
          : 'Android share sheet finished. If you finished sending via WhatsApp, click "Mark Reminder Sent" to confirm.'
      };
    } catch (err: unknown) {
      if (isShareCancelError(err)) {
        return {
          status: 'SHARE_CANCELLED',
          shareInitiated: true,
          shareCompleted: false,
          shareCancelled: true,
          fileName: jpeg.fileName,
          savedUri,
          fallbackWhatsAppUrl,
          message:
            'Sharing was cancelled before completing. Reminder status was not changed.'
        };
      }

      const fallbackSave = await saveFileToDevice(jpeg.fileName, jpeg.blob, 'image/jpeg');
      return {
        status: 'WHATSAPP_UNAVAILABLE_FALLBACK',
        shareInitiated: true,
        shareCompleted: false,
        shareCancelled: false,
        fileName: fallbackSave.fileName || jpeg.fileName,
        savedUri: fallbackSave.path || savedUri,
        fallbackWhatsAppUrl,
        message: `WhatsApp share sheet unavailable (${err instanceof Error ? err.message : 'unavailable'}). Downloaded JPEG so you can attach it in WhatsApp.`
      };
    }
  }

  // Web / non-native fallback: save JPEG locally and offer manual WhatsApp Chat text link
  const downloadRes = await saveFileToDevice(jpeg.fileName, jpeg.blob, 'image/jpeg');
  if (!downloadRes.success) {
    return {
      status: 'SHARE_FAILED',
      shareInitiated: true,
      shareCompleted: false,
      shareCancelled: false,
      fileName: jpeg.fileName,
      fallbackWhatsAppUrl,
      message: downloadRes.error || 'Failed to prepare JPEG for sharing.'
    };
  }

  return {
    status: 'WHATSAPP_UNAVAILABLE_FALLBACK',
    shareInitiated: true,
    shareCompleted: false,
    shareCancelled: false,
    fileName: downloadRes.fileName || jpeg.fileName,
    savedUri: downloadRes.path,
    fallbackWhatsAppUrl,
    message:
      'Downloaded service reminder JPEG. Use "Open WhatsApp Chat" below to open the customer chat and attach the downloaded JPEG manually.'
  };
}
