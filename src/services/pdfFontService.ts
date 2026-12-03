
import { jsPDF } from 'jspdf';

let cachedRegularBase64: string | null = null;
let cachedBoldBase64: string | null = null;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x4000;

  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}

async function loadFontBase64(
  fontFilename: 'calibri.ttf' | 'calibrib.ttf'
): Promise<string | null> {
  try {
    if (typeof fetch === 'function') {
      const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/';
      const normalizedBase = base.endsWith('/') ? base : `${base}/`;
      const response = await fetch(`${normalizedBase}fonts/${fontFilename}`);

      if (response.ok) {
        const buffer = await response.arrayBuffer();
        return arrayBufferToBase64(buffer);
      }
    }
  } catch {
    // Font unavailable; use Helvetica fallback.
  }

  return null;
}

export async function registerCalibriFont(
  doc: jsPDF
): Promise<'Calibri' | 'helvetica'> {
  if (!cachedRegularBase64) {
    cachedRegularBase64 = await loadFontBase64('calibri.ttf');
  }

  if (!cachedBoldBase64) {
    cachedBoldBase64 = await loadFontBase64('calibrib.ttf');
  }

  if (!cachedRegularBase64) {
    doc.setFont('helvetica', 'normal');
    return 'helvetica';
  }

  doc.addFileToVFS('calibri.ttf', cachedRegularBase64);
  doc.addFont('calibri.ttf', 'Calibri', 'normal');

  if (cachedBoldBase64) {
    doc.addFileToVFS('calibrib.ttf', cachedBoldBase64);
    doc.addFont('calibrib.ttf', 'Calibri', 'bold');
  } else {
    doc.addFont('calibri.ttf', 'Calibri', 'bold');
  }

  doc.setFont('Calibri', 'normal');

  return 'Calibri';
}
