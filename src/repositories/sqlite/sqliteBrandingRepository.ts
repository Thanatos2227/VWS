import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver } from '../../db/types';
import type { BusinessBrandingConfig, BusinessBrandingData } from '../../types/database';
import type { BrandingRepository } from '../interfaces';

export const OFFLINE_DEFAULT_BRANDING: BusinessBrandingConfig = {
  id: 'business_branding',
  businessName: 'VETRI WATER SOLUTIONS',
  brandTagline: 'VETRI WATER SOLUTIONS',
  franchiseLabel: 'FRANCHISEE – TIRUPPUR',
  serviceAreas: 'Tiruppur | Coimbatore | Erode | Salem | Karur | Pollachi',
  phoneNumber: '+91 96779 44112',
  servicesList: ['Overhead Tank Cleaning', 'Underground Sump Cleaning'],
  thankYouMessage: 'Thank you for your business.',
  authorizedSignatoryLabel: 'Authorized Signatory',
  logoDataUrl: null,
  signatureDataUrl: null
};

interface BrandingRow {
  business_name: string;
  brand_tagline: string;
  franchise_label: string;
  service_areas: string;
  phone_number: string;
  services_list_json: string;
  thank_you_message: string;
  authorized_signatory_label: string;
  logo_data_url: string | null;
  signature_data_url: string | null;
  updated_at: string;
}

export class SqliteBrandingRepository implements BrandingRepository {
  private readonly getDriverFn: () => SqliteDriver;

  constructor(driverOverride?: SqliteDriver) {
    this.getDriverFn = driverOverride ? () => driverOverride : getActiveSqliteDriver;
  }

  async getBranding(): Promise<BusinessBrandingConfig> {
    const driver = this.getDriverFn();
    const rows = await driver.query<BrandingRow>(
      `SELECT * FROM business_branding WHERE id = 'business_branding';`
    );
    if (rows.length === 0) {
      return { ...OFFLINE_DEFAULT_BRANDING };
    }
    const row = rows[0];
    return {
      id: 'business_branding',
      businessName: row.business_name,
      brandTagline: row.brand_tagline,
      franchiseLabel: row.franchise_label,
      serviceAreas: row.service_areas,
      phoneNumber: row.phone_number,
      servicesList: JSON.parse(row.services_list_json) as string[],
      thankYouMessage: row.thank_you_message,
      authorizedSignatoryLabel: row.authorized_signatory_label,
      logoDataUrl: row.logo_data_url,
      signatureDataUrl: row.signature_data_url,
      updatedAt: new Date(row.updated_at),
      updatedBy: 'local_owner'
    };
  }

  async saveBranding(branding: BusinessBrandingData): Promise<BusinessBrandingConfig> {
    const driver = this.getDriverFn();
    if (!branding.businessName?.trim() || !branding.phoneNumber?.trim()) {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Business name and phone number are required.');
    }

    const nowIso = new Date().toISOString();
    const cleanServices =
      Array.isArray(branding.servicesList) && branding.servicesList.length > 0
        ? branding.servicesList.map((s) => String(s).trim()).filter(Boolean)
        : OFFLINE_DEFAULT_BRANDING.servicesList;

    await driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO business_branding (
          id, business_name, brand_tagline, franchise_label, service_areas, phone_number,
          services_list_json, thank_you_message, authorized_signatory_label, logo_data_url,
          signature_data_url, updated_at
        ) VALUES ('business_branding', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          business_name = excluded.business_name,
          brand_tagline = excluded.brand_tagline,
          franchise_label = excluded.franchise_label,
          service_areas = excluded.service_areas,
          phone_number = excluded.phone_number,
          services_list_json = excluded.services_list_json,
          thank_you_message = excluded.thank_you_message,
          authorized_signatory_label = excluded.authorized_signatory_label,
          logo_data_url = excluded.logo_data_url,
          signature_data_url = excluded.signature_data_url,
          updated_at = excluded.updated_at;`,
        [
          branding.businessName.trim(),
          (branding.brandTagline || OFFLINE_DEFAULT_BRANDING.brandTagline).trim(),
          (branding.franchiseLabel || OFFLINE_DEFAULT_BRANDING.franchiseLabel).trim(),
          (branding.serviceAreas || OFFLINE_DEFAULT_BRANDING.serviceAreas).trim(),
          branding.phoneNumber.trim(),
          JSON.stringify(cleanServices),
          (branding.thankYouMessage || OFFLINE_DEFAULT_BRANDING.thankYouMessage).trim(),
          (branding.authorizedSignatoryLabel || OFFLINE_DEFAULT_BRANDING.authorizedSignatoryLabel).trim(),
          branding.logoDataUrl || null,
          branding.signatureDataUrl || null,
          nowIso
        ]
      );
    });

    return this.getBranding();
  }
}
