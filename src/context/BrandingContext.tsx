import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';

export const DEFAULT_COMPANY_NAME = 'Vetri Water Solutions';
export const MAX_COMPANY_LOGO_SIZE_BYTES = 1_000_000;

const COMPANY_NAME_STORAGE_KEY = 'vws_company_name';
const COMPANY_LOGO_STORAGE_KEY = 'vws_company_logo';
const SUPPORTED_LOGO_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,/i;

interface BrandingContextValue {
  companyName: string;
  companyLogo: string | null;
  saveCompanyName: (name: string) => void;
  saveCompanyLogo: (dataUrl: string | null) => void;
}

const BrandingContext = createContext<BrandingContextValue | null>(null);

function readStoredValue(key: string): string | null {
  if (typeof window === 'undefined') return null;

  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    console.error('[Branding] Unable to read saved company settings:', error);
    return null;
  }
}

function getInitialCompanyName(): string {
  return readStoredValue(COMPANY_NAME_STORAGE_KEY)?.trim() || DEFAULT_COMPANY_NAME;
}

function getInitialCompanyLogo(): string | null {
  const savedLogo = readStoredValue(COMPANY_LOGO_STORAGE_KEY);
  return savedLogo && SUPPORTED_LOGO_DATA_URL.test(savedLogo) ? savedLogo : null;
}

export const BrandingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [companyName, setCompanyName] = useState(getInitialCompanyName);
  const [companyLogo, setCompanyLogo] = useState(getInitialCompanyLogo);

  useEffect(() => {
    document.title = `${companyName} — Private Business Management`;
  }, [companyName]);

  const saveCompanyName = useCallback((name: string) => {
    const normalizedName = name.trim();
    if (!normalizedName) {
      throw new Error('Company name cannot be empty.');
    }
    if (typeof window === 'undefined') {
      throw new Error('Company settings are unavailable in this environment.');
    }

    window.localStorage.setItem(COMPANY_NAME_STORAGE_KEY, normalizedName);
    setCompanyName(normalizedName);
  }, []);

  const saveCompanyLogo = useCallback((dataUrl: string | null) => {
    if (dataUrl && !SUPPORTED_LOGO_DATA_URL.test(dataUrl)) {
      throw new Error('Choose a PNG, JPEG, or WebP image.');
    }
    if (typeof window === 'undefined') {
      throw new Error('Company settings are unavailable in this environment.');
    }

    if (dataUrl) {
      window.localStorage.setItem(COMPANY_LOGO_STORAGE_KEY, dataUrl);
    } else {
      window.localStorage.removeItem(COMPANY_LOGO_STORAGE_KEY);
    }
    setCompanyLogo(dataUrl);
  }, []);

  return (
    <BrandingContext.Provider value={{ companyName, companyLogo, saveCompanyName, saveCompanyLogo }}>
      {children}
    </BrandingContext.Provider>
  );
};

export function useBranding(): BrandingContextValue {
  const context = useContext(BrandingContext);
  if (!context) {
    throw new Error('useBranding must be used within a BrandingProvider.');
  }
  return context;
}
