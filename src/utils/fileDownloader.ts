import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export type SaveMethod = 'NATIVE_FILESYSTEM' | 'BROWSER_DOWNLOAD' | 'NONE';

export interface FileSaveResult {
  success: boolean;
  saveMethod?: SaveMethod;
  fallbackFromNative?: boolean;
  fileName?: string;
  mimeType?: string;
  path?: string;
  shared?: boolean;
  shareCancelled?: boolean;
  notificationShown?: boolean;
  notificationPermissionDenied?: boolean;
  nativeError?: string;
  error?: string;
}

export interface SaveFileOptions {
  shareAfterSave?: boolean;
  shareTitle?: string;
  preventOverwrite?: boolean;
}

/**
 * Formats a truthful, user-facing summary of how a file export/share completed.
 */
export function describeFileSaveOutcome(res: FileSaveResult): string {
  const name = res.fileName || 'file';
  if (!res.success) {
    return res.error || `Failed to save ${name}.`;
  }
  if (res.saveMethod === 'NATIVE_FILESYSTEM') {
    if (res.shared) {
      return `Saved "${name}" to Documents/VWS_Backups and opened Android Share sheet.`;
    }
    if (res.shareCancelled) {
      return `Saved "${name}" to Documents/VWS_Backups (Share sheet dismissed).`;
    }
    return `Saved "${name}" to Documents/VWS_Backups.`;
  }
  if (res.fallbackFromNative) {
    return `Saved "${name}" via browser download fallback (native Documents write failed: ${res.nativeError || 'unavailable'}).`;
  }
  return `Downloaded "${name}".`;
}

/**
 * Formats a truthful share outcome without claiming success unless native Share completed.
 */
export function describeShareOutcome(res: FileSaveResult): { ok: boolean; message: string } {
  const name = res.fileName || 'file';
  if (!res.success) {
    return { ok: false, message: res.error || `Failed to save ${name} for sharing.` };
  }
  if (res.saveMethod === 'NATIVE_FILESYSTEM') {
    if (res.shared) {
      return { ok: true, message: `Shared "${name}" via Android Share.` };
    }
    if (res.shareCancelled) {
      return {
        ok: false,
        message: `Saved "${name}" to Documents/VWS_Backups, but sharing was cancelled or did not complete.`
      };
    }
    return { ok: false, message: `Saved "${name}", but sharing did not complete.` };
  }
  return {
    ok: false,
    message: `Downloaded "${name}" in browser (native Android Share is unavailable in browser).`
  };
}

async function resolveUniqueNativeFileName(baseSafeName: string): Promise<string> {
  if (typeof Filesystem.stat !== 'function') {
    return baseSafeName;
  }

  const dotIdx = baseSafeName.lastIndexOf('.');
  const stem = dotIdx > 0 ? baseSafeName.slice(0, dotIdx) : baseSafeName;
  const ext = dotIdx > 0 ? baseSafeName.slice(dotIdx) : '';

  for (let attempt = 0; attempt < 50; attempt++) {
    const candidate = attempt === 0 ? baseSafeName : `${stem}_(${attempt})${ext}`;
    try {
      await Filesystem.stat({
        path: `VWS_Backups/${candidate}`,
        directory: Directory.Documents
      });
      // File exists; keep scanning
    } catch {
      // Stat throws when target file does not exist -> safe non-overwriting filename
      return candidate;
    }
  }

  return `${stem}_${Date.now()}${ext}`;
}

/**
 * Validates and normalizes a download filename to a single flat path segment,
 * rejecting directory traversal (`..`, `/`, `\`) and control characters.
 */
export function sanitizeDownloadFileName(rawName: string): string {
  if (!rawName || typeof rawName !== 'string') {
    throw new Error('Invalid file name: file name must be a non-empty string.');
  }
  const trimmed = rawName.trim();
  if (!trimmed || trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('\0')) {
    throw new Error(`Unsafe file name rejected: "${trimmed}".`);
  }
  const safe = trimmed.replace(/[<>:"|?*\x00-\x1F]/g, '_');
  if (!safe || safe === '.' || safe === '..') {
    throw new Error(`Unsafe file name rejected: "${trimmed}".`);
  }
  return safe;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x4000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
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
        reject(new Error('Failed to read Blob as ArrayBuffer.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader failed on Blob.'));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Saves an exported file natively (`Documents/VWS_Backups/...`) on Android or triggers a
 * browser download on Web (with explicit fallback telemetry if native write fails).
 * Never logs file contents.
 */
export async function saveFileToDevice(
  fileName: string,
  data: Blob | string | ArrayBuffer,
  mimeType: string,
  options?: SaveFileOptions
): Promise<FileSaveResult> {
  let safeFileName: string;
  try {
    safeFileName = sanitizeDownloadFileName(fileName);
  } catch (err: unknown) {
    return {
      success: false,
      saveMethod: 'NONE',
      fallbackFromNative: false,
      error: err instanceof Error ? err.message : 'Invalid file name.'
    };
  }

  const effectiveMime = (mimeType || '').trim() || 'application/octet-stream';
  let nativeFailureMessage: string | undefined;

  if (Capacitor.isNativePlatform()) {
    try {
      let base64Data: string;

      if (typeof data === 'string') {
        const encodedBytes = new TextEncoder().encode(data);
        base64Data = bytesToBase64(encodedBytes);
      } else {
        const arrayBuffer = data instanceof Blob ? await blobToArrayBuffer(data) : data;
        base64Data = bytesToBase64(new Uint8Array(arrayBuffer));
      }

      const targetFileName = options?.preventOverwrite
        ? await resolveUniqueNativeFileName(safeFileName)
        : safeFileName;

      const result = await Filesystem.writeFile({
        path: `VWS_Backups/${targetFileName}`,
        data: base64Data,
        directory: Directory.Documents,
        recursive: true
      });

      let shared = false;
      let shareCancelled = false;
      if (options?.shareAfterSave && result.uri) {
        try {
          await Share.share({
            title: options.shareTitle || targetFileName,
            text: targetFileName,
            url: result.uri,
            dialogTitle: options.shareTitle || 'Share Report'
          });
          shared = true;
        } catch (shareErr: unknown) {
          // Cancelling the share sheet must not mark an already-written file as failed
          shareCancelled = true;
          console.warn(
            `Native Share dialog cancelled or skipped for "${targetFileName}":`,
            shareErr instanceof Error ? shareErr.message : 'Share cancelled'
          );
        }
      }

      return {
        success: true,
        saveMethod: 'NATIVE_FILESYSTEM',
        fallbackFromNative: false,
        fileName: targetFileName,
        mimeType: effectiveMime,
        path: result.uri,
        shared,
        shareCancelled
      };
    } catch (err: unknown) {
      nativeFailureMessage =
        err instanceof Error ? err.message : 'Native Android Documents save failed';
      console.warn(
        `Native Filesystem write failed for "${safeFileName}", falling back to browser download:`,
        nativeFailureMessage
      );
    }
  }

  let objectUrl: string | null = null;
  let anchor: HTMLAnchorElement | null = null;
  try {
    const blob = data instanceof Blob ? data : new Blob([data], { type: effectiveMime });
    objectUrl = URL.createObjectURL(blob);
    anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = safeFileName;
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();

    return {
      success: true,
      saveMethod: 'BROWSER_DOWNLOAD',
      fallbackFromNative: Boolean(nativeFailureMessage),
      fileName: safeFileName,
      mimeType: effectiveMime,
      ...(nativeFailureMessage ? { nativeError: nativeFailureMessage } : {})
    };
  } catch (err: unknown) {
    const browserErr = err instanceof Error ? err.message : 'Unknown download failure';
    console.error(`File download failed for "${safeFileName}":`, browserErr);
    return {
      success: false,
      saveMethod: 'NONE',
      fallbackFromNative: Boolean(nativeFailureMessage),
      fileName: safeFileName,
      mimeType: effectiveMime,
      ...(nativeFailureMessage ? { nativeError: nativeFailureMessage } : {}),
      error: nativeFailureMessage
        ? `Android Documents save failed (${nativeFailureMessage}) and browser download fallback failed (${browserErr}).`
        : browserErr
    };
  } finally {
    if (anchor && anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}
