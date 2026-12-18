import React, { useEffect, useState } from 'react';
import { BusinessBrandingConfig } from '../../types/database';
import {
  DEFAULT_BUSINESS_BRANDING,
  processBrandingImageFile,
  saveBusinessBranding
} from '../../services/brandingService';
import {
  Image as ImageIcon,
  PenTool,
  Save,
  RotateCcw,
  Upload,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Droplets
} from 'lucide-react';

interface BrandingSettingsScreenProps {
  branding: BusinessBrandingConfig;
}

export const BrandingSettingsScreen: React.FC<BrandingSettingsScreenProps> = ({ branding }) => {
  const [businessName, setBusinessName] = useState(branding.businessName);
  const [brandTagline, setBrandTagline] = useState(branding.brandTagline);
  const [franchiseLabel, setFranchiseLabel] = useState(branding.franchiseLabel);
  const [serviceAreas, setServiceAreas] = useState(branding.serviceAreas);
  const [phoneNumber, setPhoneNumber] = useState(branding.phoneNumber);
  const [thankYouMessage, setThankYouMessage] = useState(
    String(branding.thankYouMessage || '').replace(/[\r\n\t]+/g, ' ')
  );
  const [authorizedSignatoryLabel, setAuthorizedSignatoryLabel] = useState(
    branding.authorizedSignatoryLabel
  );
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(branding.logoDataUrl);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(
    branding.signatureDataUrl
  );

  const [saving, setSaving] = useState(false);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const currentBrandingSignature = JSON.stringify({
    businessName,
    brandTagline,
    franchiseLabel,
    serviceAreas,
    phoneNumber,
    thankYouMessage,
    authorizedSignatoryLabel,
    logoDataUrl,
    signatureDataUrl
  });
  const isSavedUnchanged = Boolean(savedSignature && savedSignature === currentBrandingSignature);

  useEffect(() => {
    setBusinessName(branding.businessName);
    setBrandTagline(branding.brandTagline);
    setFranchiseLabel(branding.franchiseLabel);
    setServiceAreas(branding.serviceAreas);
    setPhoneNumber(branding.phoneNumber);
    setThankYouMessage(
      String(branding.thankYouMessage || '').replace(/[\r\n\t]+/g, ' ')
    );
    setAuthorizedSignatoryLabel(branding.authorizedSignatoryLabel);
    setLogoDataUrl(branding.logoDataUrl);
    setSignatureDataUrl(branding.signatureDataUrl);
  }, [branding]);

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      const dataUrl = await processBrandingImageFile(file, 'logo');
      setLogoDataUrl(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load logo image.');
    }
  };

  const handleSignatureFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      const dataUrl = await processBrandingImageFile(file, 'signature');
      setSignatureDataUrl(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load signature PNG.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || isSavedUnchanged) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      await saveBusinessBranding(
        {
          businessName,
          brandTagline,
          franchiseLabel,
          serviceAreas,
          phoneNumber,
          servicesList: branding.servicesList,
          thankYouMessage,
          authorizedSignatoryLabel,
          logoDataUrl,
          signatureDataUrl
        },
        false
      );
      setSavedSignature(currentBrandingSignature);
      setSuccessMsg('Saved invoice branding settings.');
      setTimeout(() => setSuccessMsg(null), 5000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save branding settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleResetToDefault = async () => {
    if (!confirm('Reset business logo, signature, and invoice header details back to default VWS settings?')) {
      return;
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      await saveBusinessBranding(DEFAULT_BUSINESS_BRANDING, true);
      setSuccessMsg('Branding reset to default VWS settings.');
      setTimeout(() => setSuccessMsg(null), 4000);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to reset branding settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div className="w-full md:w-auto min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center">
              <ImageIcon className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900 leading-snug break-words min-w-0">
              Branding Settings
            </h1>
          </div>
        </div>

        <button
          type="button"
          onClick={handleResetToDefault}
          disabled={saving}
          className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl inline-flex items-center gap-1.5 shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset to Default</span>
        </button>
      </div>

      {successMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-semibold">{successMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-4 sm:space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
          {/* Logo Card */}
          <div className="bg-white p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-4 h-4 text-sky-600" />
                <h2 className="font-bold text-slate-900 text-sm">Business Logo</h2>
              </div>
              <span className="text-[11px] text-slate-500">PNG, JPG, WebP</span>
            </div>

            <div className="h-32 rounded-2xl border border-dashed border-slate-300 bg-slate-50 flex items-center justify-center p-3">
              {logoDataUrl ? (
                <img
                  src={logoDataUrl}
                  alt="Logo Preview"
                  className="max-h-24 max-w-full object-contain"
                />
              ) : (
                <div className="flex flex-col items-center gap-1.5 text-slate-500 text-xs">
                  <div className="w-10 h-10 bg-sky-600 rounded-xl flex items-center justify-center">
                    <Droplets className="w-6 h-6 text-white" />
                  </div>
                  <span>Default VWS Logo Active</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer px-3.5 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Logo</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoFileChange}
                  aria-label="Upload business logo"
                  className="hidden"
                />
              </label>
              {logoDataUrl && (
                <button
                  type="button"
                  onClick={() => setLogoDataUrl(null)}
                  className="px-3 py-2 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold rounded-xl inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>

          {/* Signature Card */}
          <div className="bg-white p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <PenTool className="w-4 h-4 text-teal-600" />
                <h2 className="font-bold text-slate-900 text-sm">Authorized Signature</h2>
              </div>
              <span className="text-[11px] text-slate-500">Transparent PNG</span>
            </div>

            <div
              className="h-32 rounded-2xl border border-dashed border-slate-300 flex items-center justify-center p-3"
              style={{
                backgroundImage:
                  'linear-gradient(45deg, #f1f5f9 25%, transparent 25%), linear-gradient(-45deg, #f1f5f9 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f1f5f9 75%), linear-gradient(-45deg, transparent 75%, #f1f5f9 75%)',
                backgroundSize: '16px 16px',
                backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px'
              }}
            >
              {signatureDataUrl ? (
                <img
                  src={signatureDataUrl}
                  alt="Signature Preview"
                  className="max-h-24 max-w-full object-contain"
                />
              ) : (
                <span className="text-xs text-slate-500 font-medium bg-white/80 px-2.5 py-1 rounded-lg">
                  No handwritten signature uploaded
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="cursor-pointer px-3.5 py-2 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                <span>Upload Signature (PNG)</span>
                <input
                  type="file"
                  accept="image/png"
                  onChange={handleSignatureFileChange}
                  aria-label="Upload authorized signature PNG"
                  className="hidden"
                />
              </label>
              {signatureDataUrl && (
                <button
                  type="button"
                  onClick={() => setSignatureDataUrl(null)}
                  className="px-3 py-2 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold rounded-xl inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Configurable Business Header & Footer Fields */}
        <div className="bg-white p-4 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm space-y-4">
          <h2 className="font-bold text-slate-900 text-sm border-b border-slate-100 pb-2">
            Configurable Invoice Business Identity
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Business Name *
              </label>
              <input
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                required
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium outline-none focus:bg-white focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Header Brand / Tagline
              </label>
              <input
                type="text"
                value={brandTagline}
                onChange={(e) => setBrandTagline(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium outline-none focus:bg-white focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Franchisee / Franchise Label
              </label>
              <input
                type="text"
                value={franchiseLabel}
                onChange={(e) => setFranchiseLabel(e.target.value)}
                placeholder="e.g. Authorized Franchisee — Perundurai"
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium outline-none focus:bg-white focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Service Areas
              </label>
              <input
                type="text"
                value={serviceAreas}
                onChange={(e) => setServiceAreas(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium outline-none focus:bg-white focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Contact Phone Number *
              </label>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                required
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium outline-none focus:bg-white focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Authorized Signatory Label
              </label>
              <input
                type="text"
                value={authorizedSignatoryLabel}
                onChange={(e) => setAuthorizedSignatoryLabel(e.target.value)}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium outline-none focus:bg-white focus:border-sky-500"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Thank-You Message
              </label>
              <input
                type="text"
                value={thankYouMessage}
                onChange={(e) =>
                  setThankYouMessage(
                    e.target.value.replace(/[\r\n\t]+/g, ' ')
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                  }
                }}
                className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium outline-none focus:bg-white focus:border-sky-500"
              />
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              data-testid="branding-save-btn"
              aria-label={isSavedUnchanged ? 'Saved' : 'Save Invoice Branding'}
              title={isSavedUnchanged ? 'Saved' : 'Save Invoice Branding'}
              disabled={saving || isSavedUnchanged}
              className={`p-2.5 disabled:opacity-70 text-white text-xs sm:text-sm font-bold rounded-xl shadow-sm inline-flex items-center justify-center ${
                isSavedUnchanged ? 'bg-emerald-600 cursor-not-allowed' : 'bg-sky-600 hover:bg-sky-700'
              }`}
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : isSavedUnchanged ? (
                <CheckCircle2 className="w-4 h-4" data-testid="branding-saved-icon" />
              ) : (
                <Save className="w-4 h-4" data-testid="branding-save-icon" />
              )}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
