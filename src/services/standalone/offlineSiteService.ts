import { SqliteSiteRepository, type CreateSiteCorrectionInput, type CreateSiteInput, type SiteRepository } from '../../repositories';
import { calculateFinalValue, toPaise } from '../../utils/money';
import type { PaymentMode, SiteRecord, TankType } from '../../types/database';

export interface OfflineSiteFormInput {
  workDate: string;
  customerId?: string;
  customerName: string;
  location: string;
  contactNumber: string;
  googleLocation?: string;
  billNumber: string;
  paymentMode: PaymentMode;
  billValueRupees: number;
  discountRupees: number;
  tanks: Array<{
    tankType: TankType;
    length: number;
    breadth: number;
    height: number;
  }>;
  correctionReason?: string;
}

/**
 * Application service for offline Site Details workflows.
 * Communicates strictly with `SiteRepository` (never direct SQL or Firebase).
 */
export class OfflineSiteService {
  private readonly siteRepo: SiteRepository;

  constructor(siteRepo: SiteRepository = new SqliteSiteRepository()) {
    this.siteRepo = siteRepo;
  }

  async createSiteEntry(form: OfflineSiteFormInput): Promise<SiteRecord> {
    const calc = calculateFinalValue(form.billValueRupees, form.discountRupees || 0);
    if (!calc.isValid) {
      throw new Error(calc.error || 'Invalid bill or discount value.');
    }

    const input: CreateSiteInput = {
      workDate: form.workDate,
      customerId: form.customerId,
      customerName: form.customerName,
      location: form.location,
      contactNumber: form.contactNumber,
      googleLocation: form.googleLocation,
      billNumber: form.billNumber,
      paymentMode: form.paymentMode,
      billValuePaise: toPaise(form.billValueRupees),
      discountPaise: toPaise(form.discountRupees || 0),
      tanks: form.tanks
    };

    return this.siteRepo.createSite(input);
  }

  async correctSiteEntry(previousRecord: SiteRecord, form: OfflineSiteFormInput): Promise<SiteRecord> {
    const calc = calculateFinalValue(form.billValueRupees, form.discountRupees || 0);
    if (!calc.isValid) {
      throw new Error(calc.error || 'Invalid bill or discount value.');
    }

    const input: CreateSiteCorrectionInput = {
      previousVersionId: previousRecord.id,
      expectedPreviousVersion: previousRecord.version,
      correctionReason: form.correctionReason,
      workDate: form.workDate,
      customerId: previousRecord.customerId,
      customerName: form.customerName,
      location: form.location,
      contactNumber: form.contactNumber,
      googleLocation: form.googleLocation,
      billNumber: form.billNumber,
      paymentMode: form.paymentMode,
      billValuePaise: toPaise(form.billValueRupees),
      discountPaise: toPaise(form.discountRupees || 0),
      tanks: form.tanks
    };

    return this.siteRepo.createSiteCorrection(input);
  }

  async softDeleteSite(siteId: string): Promise<void> {
    return this.siteRepo.softDeleteSite(siteId);
  }

  async restoreSite(siteId: string): Promise<void> {
    return this.siteRepo.restoreSite(siteId);
  }

  async listActiveSitesByYear(calendarYear: number): Promise<SiteRecord[]> {
    return this.siteRepo.listActiveSitesByYear(calendarYear);
  }

  async listRecycleBinSites(): Promise<SiteRecord[]> {
    return this.siteRepo.listRecycleBinSites();
  }

  async getSiteVersionHistory(siteId: string): Promise<SiteRecord[]> {
    return this.siteRepo.getSiteVersionHistory(siteId);
  }
}
