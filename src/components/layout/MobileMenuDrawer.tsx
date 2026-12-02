import React, { ChangeEvent, useEffect, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Cloud,
  LayoutDashboard,
  Wallet,
  Trash2,
  X,
  ImagePlus
} from 'lucide-react';
import type { ActiveTab } from './AppLayout';
import { CompanyLogo } from '../branding/CompanyLogo';
import {
  MAX_COMPANY_LOGO_SIZE_BYTES,
  useBranding
} from '../../context/BrandingContext';

interface MobileMenuDrawerProps {
  isOpen: boolean;
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onClose: () => void;
}

const navigationItems = [
  { tab: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { tab: 'sites', label: 'Sites', icon: Building2 },
  { tab: 'accounts', label: 'Accounts', icon: Wallet },
  { tab: 'backup', label: 'Backup', icon: Cloud },
  { tab: 'recycle-bin', label: 'Trash', icon: Trash2 }
] satisfies Array<{ tab: ActiveTab; label: string; icon: typeof LayoutDashboard }>;

const supportedImageTypes = ['image/png', 'image/jpeg', 'image/webp'];

function readImageAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('The selected image could not be read.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('The selected image could not be read.'));
    reader.readAsDataURL(file);
  });
}

export const MobileMenuDrawer: React.FC<MobileMenuDrawerProps> = ({
  isOpen,
  activeTab,
  onTabChange,
  onClose
}) => {
  const { companyName, companyLogo, saveCompanyName, saveCompanyLogo } = useBranding();
  const [companyNameDraft, setCompanyNameDraft] = useState(companyName);
  const [companyLogoDraft, setCompanyLogoDraft] = useState<string | null>(companyLogo);
  const [nameFeedback, setNameFeedback] = useState<string | null>(null);
  const [logoFeedback, setLogoFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerPanelRef = useRef<HTMLElement>(null);
  const drawerLayerRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    setCompanyNameDraft(companyName);
    setCompanyLogoDraft(companyLogo);
    setNameFeedback(null);
    setLogoFeedback(null);
  }, [companyLogo, companyName, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const focusableItems = drawerPanelRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusableItems?.length) return;

      const firstItem = focusableItems[0];
      const lastItem = focusableItems[focusableItems.length - 1];
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault();
        lastItem.focus();
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault();
        firstItem.focus();
      } else if (!drawerPanelRef.current?.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? lastItem : firstItem).focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (isOpen) closeButtonRef.current?.focus();
  }, [isOpen]);

  useEffect(() => {
    drawerLayerRef.current?.toggleAttribute('inert', !isOpen);
  }, [isOpen]);

  const handleCompanyNameSave = () => {
    if (!companyNameDraft.trim()) {
      setNameFeedback('Company name cannot be empty.');
      return;
    }

    try {
      saveCompanyName(companyNameDraft);
      setCompanyNameDraft(companyNameDraft.trim());
      setNameFeedback('Company name saved.');
    } catch {
      setNameFeedback('Could not save the company name on this device. Check available storage and try again.');
    }
  };

  const handleLogoFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;

    if (!supportedImageTypes.includes(file.type)) {
      setLogoFeedback('Choose a PNG, JPEG, or WebP image.');
      return;
    }
    if (file.size > MAX_COMPANY_LOGO_SIZE_BYTES) {
      setLogoFeedback('The image must be 1 MB or smaller.');
      return;
    }

    try {
      setCompanyLogoDraft(await readImageAsDataUrl(file));
      setLogoFeedback('Preview ready. Save the logo to apply it.');
    } catch {
      setLogoFeedback('Could not read the selected image. Please choose another file.');
    }
  };

  const handleLogoSave = () => {
    if (!companyLogoDraft) return;

    try {
      saveCompanyLogo(companyLogoDraft);
      setLogoFeedback('Company logo saved.');
    } catch {
      setLogoFeedback('Could not save the logo on this device. Try a smaller image.');
    }
  };

  const logoHasChanges = companyLogoDraft !== companyLogo;

  return (
    <div
      id="app-menu-drawer"
      ref={drawerLayerRef}
      className={`fixed inset-0 z-[60] transition-colors duration-300 ${
        isOpen ? 'pointer-events-auto bg-slate-950/45' : 'pointer-events-none bg-transparent'
      }`}
      aria-hidden={!isOpen}
      onClick={onClose}
    >
      <aside
        ref={drawerPanelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="company-menu-title"
        className={`absolute right-0 flex w-[min(88vw,25rem)] flex-col overflow-y-auto bg-white shadow-2xl transition-transform duration-300 ease-out ${
          isOpen ? 'translate-x-0' : 'translate-x-full'
        }`}
        style={{
          top: 'env(safe-area-inset-top, 0px)',
          bottom: 'env(safe-area-inset-bottom, 0px)'
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <CompanyLogo
              className="h-12 w-12 rounded-xl bg-gradient-to-tr from-sky-600 to-cyan-500 shadow-sm"
              iconClassName="h-7 w-7 text-white"
            />
            <div className="min-w-0">
              <h2 id="company-menu-title" className="truncate text-sm font-bold text-slate-900">
                {companyName}
              </h2>
              <p className="text-xs text-slate-500">Application menu</p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="shrink-0 rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav aria-label="Application navigation" className="space-y-1 border-b border-slate-100 px-4 py-4">
          {navigationItems.map(({ tab, label, icon: Icon }) => (
            <button
              key={tab}
              type="button"
              aria-current={activeTab === tab ? 'page' : undefined}
              onClick={() => {
                onTabChange(tab);
                onClose();
              }}
              className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition-colors ${
                activeTab === tab
                  ? 'bg-sky-50 text-sky-700'
                  : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Icon className="h-5 w-5 shrink-0" />
              <span>{label}</span>
              {activeTab === tab && <CheckCircle2 className="ml-auto h-4 w-4" aria-hidden="true" />}
            </button>
          ))}
        </nav>

        <section aria-labelledby="company-settings-title" className="space-y-5 px-5 py-5">
          <div>
            <h3 id="company-settings-title" className="text-sm font-bold text-slate-900">
              Company Settings
            </h3>
            <p className="mt-1 text-xs text-slate-500">Customize the branding shown across this app.</p>
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Company logo</h4>
            <div className="flex items-center gap-3">
              <CompanyLogo
                className="h-14 w-14 rounded-xl border border-slate-200 bg-slate-50"
                iconClassName="h-7 w-7 text-sky-600"
                logoDataUrl={companyLogoDraft}
              />
              <div className="min-w-0 flex-1">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  aria-label="Choose company logo"
                  className="sr-only"
                  onChange={handleLogoFileChange}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50"
                >
                  <ImagePlus className="h-4 w-4" />
                  {companyLogoDraft ? 'Replace logo' : 'Choose logo'}
                </button>
                <p className="mt-1 text-[11px] text-slate-500">PNG, JPEG, or WebP · Max 1 MB</p>
              </div>
            </div>
            {logoHasChanges && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleLogoSave}
                  className="rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-700"
                >
                  Save logo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCompanyLogoDraft(companyLogo);
                    setLogoFeedback(null);
                  }}
                  className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100"
                >
                  Cancel
                </button>
              </div>
            )}
            {logoFeedback && (
              <p role="status" className="text-xs text-slate-600">{logoFeedback}</p>
            )}
          </div>

          <div className="space-y-3 border-t border-slate-100 pt-4">
            <label htmlFor="company-name" className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Company name
            </label>
            <input
              id="company-name"
              type="text"
              value={companyNameDraft}
              onChange={(event) => {
                setCompanyNameDraft(event.target.value);
                setNameFeedback(null);
              }}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-100"
            />
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleCompanyNameSave}
                className="rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-700"
              >
                Save name
              </button>
              <button
                type="button"
                onClick={() => {
                  setCompanyNameDraft(companyName);
                  setNameFeedback(null);
                }}
                className="rounded-lg px-3 py-2 text-xs font-semibold text-slate-600 transition-colors hover:bg-slate-100"
              >
                Cancel
              </button>
            </div>
            {nameFeedback && (
              <p role="status" className="text-xs text-slate-600">{nameFeedback}</p>
            )}
          </div>
        </section>
      </aside>
    </div>
  );
};
