import React from 'react';
import { Droplets } from 'lucide-react';
import { useBranding } from '../../context/BrandingContext';

interface CompanyLogoProps {
  className: string;
  iconClassName: string;
  logoDataUrl?: string | null;
}

export const CompanyLogo: React.FC<CompanyLogoProps> = ({ className, iconClassName, logoDataUrl }) => {
  const { companyLogo: savedCompanyLogo } = useBranding();
  const displayedLogo = logoDataUrl === undefined ? savedCompanyLogo : logoDataUrl;

  return (
    <div className={`flex shrink-0 items-center justify-center overflow-hidden ${className}`} aria-hidden="true">
      {displayedLogo ? (
        <img src={displayedLogo} alt="" className="h-full w-full rounded-[inherit] bg-white object-contain p-1" />
      ) : (
        <Droplets className={iconClassName} />
      )}
    </div>
  );
};
