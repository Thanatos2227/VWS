import type { BusinessBrandingData, NextDueCycleType } from '../types/database';
import { DEFAULT_BUSINESS_BRANDING, normalizeBusinessBranding } from '../services/brandingService';
import { formatIsoDateToDisplayDDMMYYYY } from './kolkataDate';
import type { NextDueEntry } from './nextDue';
import { sanitizeVwsFranchiseLabel, sanitizeVwsInvoiceFooter, sanitizeVwsServicesList } from './thermalPrint';

export const REMINDER_JPEG_WIDTH = 1080;
export const REMINDER_JPEG_HEIGHT = 1350;

export interface ServiceReminderCardContent {
  companyName: string;
  franchiseLabel: string;
  serviceAreas: string;
  businessPhone: string;
  servicesSummary: string;
  thankYouFooter: string;
  logoDataUrl: string | null;
  headerBadge: 'SERVICE REMINDER';
  customerDisplayName: string;
  customerPhone: string;
  siteLabel: string;
  siteAddress: string;
  lastCompletedDateDisplay: string;
  nextDueDateDisplay: string;
  serviceCycleShort: 'Six Months' | 'One Year';
  serviceCycleTitle: string;
  statusLabel: string;
  politeMessage: string;
  whatsappPrefillMessage: string;
}

export interface GeneratedServiceReminderJpeg {
  blob: Blob;
  dataUrl: string;
  fileName: string;
  width: number;
  height: number;
  mimeType: 'image/jpeg';
  content: ServiceReminderCardContent;
  usedFallbackEncoder: boolean;
}

export function getCycleDisplayPhrase(cycle: NextDueCycleType): 'Six Months' | 'One Year' {
  return cycle === '6_MONTH' ? 'Six Months' : 'One Year';
}

export function buildSafeReminderJpegFileName(entry: NextDueEntry): string {
  const cleanCust = entry.customerDisplayName
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28) || 'Customer';
  const cycleTag = entry.serviceCycle === '6_MONTH' ? '6Month' : '1Year';
  return `VWS_Service_Reminder_Site${entry.siteNumber}_${cleanCust}_${cycleTag}.jpg`;
}

/**
 * Builds sanitized, non-billing Service Reminder card content and prefilled polite message.
 * Strictly excludes invoice/receipt numbers, monetary amounts, payment demands, and fake booking claims.
 */
export function buildServiceReminderCardContent(
  entry: NextDueEntry,
  rawBranding?: Partial<BusinessBrandingData> | null
): ServiceReminderCardContent {
  const branding = normalizeBusinessBranding(rawBranding || DEFAULT_BUSINESS_BRANDING);
  const companyName = branding.businessName.toUpperCase() || 'VETRI WATER SOLUTIONS';
  const franchiseLabel = sanitizeVwsFranchiseLabel(branding.franchiseLabel);
  const serviceAreas = branding.serviceAreas || DEFAULT_BUSINESS_BRANDING.serviceAreas;
  const businessPhone = branding.phoneNumber || DEFAULT_BUSINESS_BRANDING.phoneNumber;
  const servicesList = sanitizeVwsServicesList(branding.servicesList);
  const servicesSummary = servicesList.join(' • ');
  const thankYouFooter = sanitizeVwsInvoiceFooter(branding.thankYouMessage);

  const lastCompletedDateDisplay = formatIsoDateToDisplayDDMMYYYY(entry.lastCompletedServiceDate);
  const nextDueDateDisplay = formatIsoDateToDisplayDDMMYYYY(entry.nextDueDate);
  const serviceCycleShort = getCycleDisplayPhrase(entry.serviceCycle);
  const serviceCycleTitle =
    entry.serviceCycle === '6_MONTH' ? 'Six-Month Service Cycle' : 'One-Year Service Cycle';

  const politeMessage =
    `Dear ${entry.customerDisplayName}, this is a courteous reminder from ${branding.businessName} ` +
    `that your ${serviceCycleShort.toLowerCase()} water tank cleaning follow-up for Site #${entry.siteNumber} ` +
    `(${entry.siteAddress}) is scheduled for ${nextDueDateDisplay} based on your previous service on ` +
    `${lastCompletedDateDisplay}. Please reply or call ${businessPhone} at your convenience if you would ` +
    `like to arrange a service visit (no appointment has been booked automatically).`;

  const whatsappPrefillMessage = [
    `Hello ${entry.customerDisplayName},`,
    '',
    `This is a gentle service reminder from *${branding.businessName}*.`,
    `• *Site No.:* Site #${entry.siteNumber}`,
    `• *Address:* ${entry.siteAddress}`,
    `• *Service Cycle:* ${serviceCycleShort}`,
    `• *Previous Service Date:* ${lastCompletedDateDisplay}`,
    `• *Upcoming Due Date:* ${nextDueDateDisplay}`,
    '',
    `Regular tank cleaning helps keep your stored water clean and hygienic. Please call or reply on ${businessPhone} when you are ready to schedule a visit (no appointment has been fixed automatically).`,
    '',
    `${thankYouFooter}`
  ].join('\n');

  return {
    companyName,
    franchiseLabel,
    serviceAreas,
    businessPhone,
    servicesSummary,
    thankYouFooter,
    logoDataUrl: branding.logoDataUrl ?? null,
    headerBadge: 'SERVICE REMINDER',
    customerDisplayName: entry.customerDisplayName,
    customerPhone: entry.contactNumber || '',
    siteLabel: `Site #${entry.siteNumber}`,
    siteAddress: entry.siteAddress,
    lastCompletedDateDisplay,
    nextDueDateDisplay,
    serviceCycleShort,
    serviceCycleTitle,
    statusLabel: entry.statusLabel,
    politeMessage,
    whatsappPrefillMessage
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function drawDefaultVwsLogo(ctx: CanvasRenderingContext2D, x: number, y: number, size: number): void {
  ctx.save();
  drawRoundedRectPath(ctx, x, y, size, size, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#BAE6FD';
  ctx.lineWidth = 3;
  ctx.stroke();

  const cx = x + size / 2;
  const topY = y + size * 0.16;
  const botY = y + size * 0.84;
  const rx = size * 0.27;

  ctx.beginPath();
  ctx.moveTo(cx, topY);
  ctx.bezierCurveTo(cx + rx * 1.15, y + size * 0.48, cx + rx, botY, cx, botY);
  ctx.bezierCurveTo(cx - rx, botY, cx - rx * 1.15, y + size * 0.48, cx, topY);
  ctx.closePath();
  const grad = ctx.createLinearGradient(cx, topY, cx, botY);
  grad.addColorStop(0, '#0284C7');
  grad.addColorStop(1, '#0EA5E9');
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = '#EA580C';
  ctx.lineWidth = Math.max(3, size * 0.045);
  ctx.beginPath();
  ctx.arc(cx, y + size * 0.62, size * 0.14, 0.2 * Math.PI, 0.9 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

async function loadImageSafe(dataUrl: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return null;
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

function buildMinimalBaselineJpegBytes(width: number, height: number): Uint8Array {
  // Minimal valid JFIF/SOF0 JPEG byte stream encoding exact target width & height for non-canvas test environments.
  const hiW = (width >> 8) & 0xff;
  const loW = width & 0xff;
  const hiH = (height >> 8) & 0xff;
  const loH = height & 0xff;
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xdb, 0x00, 0x43, 0x00,
    ...Array(64).fill(16),
    0xff, 0xc0, 0x00, 0x0b, 0x08, hiH, loH, hiW, loW, 0x01, 0x01, 0x11, 0x00,
    0xff, 0xc4, 0x00, 0x1f, 0x00,
    0x00, 0x01, 0x05, 0x01, 0x01, 0x01, 0x01, 0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b,
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00,
    0x7f,
    0xff, 0xd9 // EOI
  ]);
}

function bytesToBase64String(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function dataUrlToBlob(dataUrl: string, mimeType: string): Blob {
  const parts = dataUrl.split(',');
  const base64 = parts[1] || '';
  const binStr = atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

/**
 * Renders a mobile-friendly 1080×1350 JPEG Service Reminder card onto HTML5 Canvas
 * (with valid SOF0 JPEG fallback when running in headless jsdom without 2D canvas bindings).
 */
export async function generateServiceReminderJpeg(
  entry: NextDueEntry,
  rawBranding?: Partial<BusinessBrandingData> | null
): Promise<GeneratedServiceReminderJpeg> {
  const content = buildServiceReminderCardContent(entry, rawBranding);
  const fileName = buildSafeReminderJpegFileName(entry);

  const isJsdomEnv =
    typeof navigator !== 'undefined' && /jsdom/i.test(String(navigator.userAgent || ''));
  const canvas =
    !isJsdomEnv && typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (canvas) {
    canvas.width = REMINDER_JPEG_WIDTH;
    canvas.height = REMINDER_JPEG_HEIGHT;
  }

  let ctx: CanvasRenderingContext2D | null = null;
  if (canvas) {
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
  }
  if (!canvas || !ctx) {
    const bytes = buildMinimalBaselineJpegBytes(REMINDER_JPEG_WIDTH, REMINDER_JPEG_HEIGHT);
    const dataUrl = `data:image/jpeg;base64,${bytesToBase64String(bytes)}`;
    const blob = new Blob([bytes.slice().buffer], { type: 'image/jpeg' });
    return {
      blob,
      dataUrl,
      fileName,
      width: REMINDER_JPEG_WIDTH,
      height: REMINDER_JPEG_HEIGHT,
      mimeType: 'image/jpeg',
      content,
      usedFallbackEncoder: true
    };
  }

  const W = REMINDER_JPEG_WIDTH;
  const H = REMINDER_JPEG_HEIGHT;
  const PAD = 56;
  const INNER_W = W - PAD * 2;

  // Base background
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, W, H);

  // Outer card surface
  drawRoundedRectPath(ctx, 28, 28, W - 56, H - 56, 36);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Top Header Gradient
  ctx.save();
  drawRoundedRectPath(ctx, 28, 28, W - 56, 250, 36);
  ctx.clip();
  const headerGrad = ctx.createLinearGradient(0, 28, W, 278);
  headerGrad.addColorStop(0, '#0369A1');
  headerGrad.addColorStop(0.6, '#0284C7');
  headerGrad.addColorStop(1, '#0D9488');
  ctx.fillStyle = headerGrad;
  ctx.fillRect(28, 28, W - 56, 250);
  // Warm VWS orange accent ribbon at bottom of header
  ctx.fillStyle = '#EA580C';
  ctx.fillRect(28, 266, W - 56, 12);
  ctx.restore();

  // Logo + Business Name
  const logoSize = 112;
  const logoImg = content.logoDataUrl ? await loadImageSafe(content.logoDataUrl) : null;
  if (logoImg) {
    ctx.save();
    drawRoundedRectPath(ctx, PAD + 12, 62, logoSize, logoSize, 22);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.clip();
    const scale = Math.min((logoSize - 16) / logoImg.width, (logoSize - 16) / logoImg.height);
    const dw = logoImg.width * scale;
    const dh = logoImg.height * scale;
    ctx.drawImage(
      logoImg,
      PAD + 12 + (logoSize - dw) / 2,
      62 + (logoSize - dh) / 2,
      dw,
      dh
    );
    ctx.restore();
  } else {
    drawDefaultVwsLogo(ctx, PAD + 12, 62, logoSize);
  }

  const textLeft = PAD + 146;
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 40px "Segoe UI", Arial, sans-serif';
  ctx.fillText(content.companyName, textLeft, 108, W - textLeft - PAD - 12);

  let subY = 148;
  if (content.franchiseLabel) {
    ctx.fillStyle = '#FEF3C7';
    ctx.font = 'bold 24px "Segoe UI", Arial, sans-serif';
    ctx.fillText(content.franchiseLabel, textLeft, subY, W - textLeft - PAD - 12);
    subY += 34;
  }
  ctx.fillStyle = '#E0F2FE';
  ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(content.serviceAreas, textLeft, subY, W - textLeft - PAD - 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Helpline: ${content.businessPhone}`, textLeft, subY + 32);

  // Badge row: SERVICE REMINDER + Cycle
  let y = 312;
  drawRoundedRectPath(ctx, PAD, y, 290, 52, 26);
  ctx.fillStyle = '#EA580C';
  ctx.fill();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(content.headerBadge, PAD + 34, y + 34);

  drawRoundedRectPath(ctx, PAD + 310, y, 360, 52, 26);
  ctx.fillStyle = '#E0F2FE';
  ctx.fill();
  ctx.fillStyle = '#0369A1';
  ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(content.serviceCycleTitle, PAD + 338, y + 34);

  // Upcoming Due Date highlight card
  y = 392;
  drawRoundedRectPath(ctx, PAD, y, INNER_W, 138, 24);
  ctx.fillStyle = entry.isOverdue ? '#FEF2F2' : '#F0F9FF';
  ctx.fill();
  ctx.strokeStyle = entry.isOverdue ? '#FCA5A5' : '#BAE6FD';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = entry.isOverdue ? '#991B1B' : '#0369A1';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('UPCOMING SERVICE DUE DATE', PAD + 28, y + 40);

  ctx.fillStyle = entry.isOverdue ? '#B91C1C' : '#0F172A';
  ctx.font = 'bold 48px "Segoe UI", Arial, sans-serif';
  ctx.fillText(content.nextDueDateDisplay, PAD + 28, y + 102);

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(`Cycle: ${content.serviceCycleShort}`, W - PAD - 28, y + 52);
  ctx.fillText(`Previous Service: ${content.lastCompletedDateDisplay}`, W - PAD - 28, y + 92);
  ctx.textAlign = 'left';

  // Customer & Site Details Box
  y = 558;
  drawRoundedRectPath(ctx, PAD, y, INNER_W, 300, 24);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('CUSTOMER & SITE DETAILS', PAD + 28, y + 40);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText(content.customerDisplayName, PAD + 28, y + 90, INNER_W - 56);

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 25px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`${content.siteLabel}   |   Mobile: ${content.customerPhone || 'N/A'}`, PAD + 28, y + 138, INNER_W - 56);

  ctx.font = '600 24px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#475569';
  const addrLines = wrapTextLines(ctx, `Address: ${content.siteAddress}`, INNER_W - 56).slice(0, 2);
  let addrY = y + 186;
  for (const line of addrLines) {
    ctx.fillText(line, PAD + 28, addrY);
    addrY += 34;
  }
  ctx.fillStyle = '#0369A1';
  ctx.font = 'bold 23px "Segoe UI", Arial, sans-serif';
  ctx.fillText(`Last Completed Service: ${content.lastCompletedDateDisplay}`, PAD + 28, y + 272);

  // Polite Service Reminder Message Box (distinct from Customer Details!)
  y = 886;
  drawRoundedRectPath(ctx, PAD, y, INNER_W, 250, 24);
  ctx.fillStyle = '#FFF7ED';
  ctx.fill();
  ctx.strokeStyle = '#FED7AA';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#C2410C';
  ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
  ctx.fillText('SERVICE REMINDER MESSAGE', PAD + 28, y + 40);

  ctx.fillStyle = '#1E293B';
  ctx.font = '600 23px "Segoe UI", Arial, sans-serif';
  const msgLines = wrapTextLines(ctx, content.politeMessage, INNER_W - 56).slice(0, 5);
  let msgY = y + 82;
  for (const line of msgLines) {
    ctx.fillText(line, PAD + 28, msgY);
    msgY += 33;
  }

  // Footer: Services & Contact
  y = 1170;
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PAD, y);
  ctx.lineTo(W - PAD, y);
  ctx.stroke();

  if (content.servicesSummary) {
    ctx.fillStyle = '#0369A1';
    ctx.font = 'bold 21px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Services: ${content.servicesSummary}`, W / 2, y + 42, INNER_W);
  }
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 24px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${content.companyName} • Call ${content.businessPhone}`, W / 2, y + 84, INNER_W);

  ctx.fillStyle = '#475569';
  ctx.font = '600 21px "Segoe UI", Arial, sans-serif';
  ctx.fillText(content.thankYouFooter, W / 2, y + 122, INNER_W);
  ctx.textAlign = 'left';

  const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
  let blob = await new Promise<Blob | null>((resolve) => {
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92);
    } else {
      resolve(null);
    }
  });
  if (!blob) {
    blob = dataUrlToBlob(dataUrl, 'image/jpeg');
  }

  return {
    blob,
    dataUrl,
    fileName,
    width: W,
    height: H,
    mimeType: 'image/jpeg',
    content,
    usedFallbackEncoder: false
  };
}
