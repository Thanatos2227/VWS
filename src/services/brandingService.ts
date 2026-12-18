import { SqliteBrandingRepository } from '../repositories';
import { BusinessBrandingConfig, BusinessBrandingData } from '../types/database';

export const DEFAULT_BUSINESS_BRANDING: BusinessBrandingConfig = {
  id: 'business_branding',
  businessName: 'Vetri Water Solutions',
  brandTagline: 'Vetri Water Solutions',
  franchiseLabel: '',
  serviceAreas: 'Perundurai, Avinashi & Tirupur',
  phoneNumber: '9994233342',
  servicesList: ['Water Tank Cleaning', 'Water Tank Protective Coating'],
  thankYouMessage: 'Thank you for choosing Vetri Water Solutions.',
  authorizedSignatoryLabel: 'Authorized Signatory',
  logoDataUrl: null,
  signatureDataUrl: null
};

const brandingListeners = new Set<() => void>();

function notifyBrandingListeners(): void {
  brandingListeners.forEach((fn) => fn());
}

export function normalizeBusinessBranding(
  raw?: Partial<BusinessBrandingData> | null
): BusinessBrandingConfig {
  const cleanFranchise = String(raw?.franchiseLabel ?? DEFAULT_BUSINESS_BRANDING.franchiseLabel)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const cleanFooter = String(raw?.thankYouMessage ?? DEFAULT_BUSINESS_BRANDING.thankYouMessage)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    id: 'business_branding',
    businessName: raw?.businessName?.trim() || DEFAULT_BUSINESS_BRANDING.businessName,
    brandTagline: raw?.brandTagline?.trim() || DEFAULT_BUSINESS_BRANDING.brandTagline,
    franchiseLabel: cleanFranchise,
    serviceAreas: raw?.serviceAreas?.trim() || DEFAULT_BUSINESS_BRANDING.serviceAreas,
    phoneNumber: raw?.phoneNumber?.trim() || DEFAULT_BUSINESS_BRANDING.phoneNumber,
    servicesList:
      Array.isArray(raw?.servicesList) && raw.servicesList.length > 0
        ? raw.servicesList.map((s) => String(s).trim()).filter(Boolean)
        : DEFAULT_BUSINESS_BRANDING.servicesList,
    thankYouMessage: cleanFooter || DEFAULT_BUSINESS_BRANDING.thankYouMessage,
    authorizedSignatoryLabel:
      raw?.authorizedSignatoryLabel?.trim() || DEFAULT_BUSINESS_BRANDING.authorizedSignatoryLabel,
    logoDataUrl: raw?.logoDataUrl ?? null,
    signatureDataUrl: raw?.signatureDataUrl ?? null
  };
}

export function subscribeBusinessBranding(
  callback: (branding: BusinessBrandingConfig) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteBrandingRepository();
  let active = true;

  const refresh = () => {
    repo
      .getBranding()
      .then((b) => {
        if (active) callback(normalizeBusinessBranding(b));
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load branding configuration.'));
        }
      });
  };

  refresh();
  brandingListeners.add(refresh);

  return () => {
    active = false;
    brandingListeners.delete(refresh);
  };
}

export async function saveBusinessBranding(
  branding: BusinessBrandingData,
  resetToDefault: boolean = false,
  _idempotencyKeyOverride?: string
): Promise<void> {
  const repo = new SqliteBrandingRepository();
  const payload = resetToDefault ? { ...DEFAULT_BUSINESS_BRANDING } : branding;
  await repo.saveBranding({
    businessName: payload.businessName,
    brandTagline: payload.brandTagline,
    franchiseLabel: payload.franchiseLabel,
    serviceAreas: payload.serviceAreas,
    phoneNumber: payload.phoneNumber,
    servicesList: [...payload.servicesList],
    thankYouMessage: payload.thankYouMessage,
    authorizedSignatoryLabel: payload.authorizedSignatoryLabel,
    logoDataUrl: payload.logoDataUrl,
    signatureDataUrl: payload.signatureDataUrl
  });
  notifyBrandingListeners();
}

export async function processBrandingImageFile(
  file: File,
  kind: 'logo' | 'signature'
): Promise<string> {
  const allowedLogoTypes = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];
  if (kind === 'signature' && file.type !== 'image/png') {
    throw new Error('Signature image must be a transparent PNG file.');
  }
  if (kind === 'logo' && !allowedLogoTypes.includes(file.type)) {
    throw new Error('Logo image must be a PNG, JPG, or WebP file.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected image file.'));
    reader.readAsDataURL(file);
  });

  if (typeof Image === 'undefined' || typeof document === 'undefined') {
    return rawDataUrl;
  }

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid or corrupted image file.'));
    el.src = rawDataUrl;
  });

  const maxW = kind === 'logo' ? 480 : 520;
  const maxH = kind === 'logo' ? 240 : 200;
  const scale = Math.min(1, maxW / Math.max(1, img.width), maxH / Math.max(1, img.height));
  const targetW = Math.max(1, Math.round(img.width * scale));
  const targetH = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return rawDataUrl;
  }

  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const outputMime = kind === 'signature' ? 'image/png' : file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const quality = outputMime === 'image/jpeg' ? 0.88 : undefined;
  const processed = canvas.toDataURL(outputMime, quality);

  if (processed.length > 420000) {
    throw new Error('Processed image is too large. Please choose a smaller image.');
  }

  return processed;
}
