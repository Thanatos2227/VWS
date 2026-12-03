import { SqliteSiteRepository } from '../repositories';
import { SiteRecord } from '../types/database';
import { toPaise } from '../utils/money';
import { SiteFormInput } from './adapters/financialAdapter';
import { notifyCustomerListeners } from './customerService';

export type SiteFormData = SiteFormInput;

const siteListeners = new Set<() => void>();

function notifySiteListeners(): void {
  siteListeners.forEach((fn) => fn());
  notifyCustomerListeners();
}

export async function createSiteEntry(
  data: SiteFormData,
  _creatorEmail: string = 'local_owner'
): Promise<SiteRecord> {
  if (!data.workDate) throw new Error('Work date is required.');
  if (!data.customerName?.trim()) throw new Error('Customer name is required.');
  if (!data.location?.trim()) throw new Error('Location is required.');
  if (!data.contactNumber?.trim()) throw new Error('Contact number is required.');
  if (!data.billNumber?.trim()) throw new Error('Physical bill number is required.');
  if (!data.paymentMode) throw new Error('Payment mode (Cash or Online) is mandatory.');
  if (!data.tanks || data.tanks.length === 0) throw new Error('At least one tank entry is required.');

  const repo = new SqliteSiteRepository();
  const created = await repo.createSite({
    workDate: data.workDate,
    customerId: data.customerId?.trim() || undefined,
    customerName: data.customerName.trim(),
    location: data.location.trim(),
    contactNumber: data.contactNumber.trim(),
    googleLocation: data.googleLocation?.trim() || undefined,
    billNumber: data.billNumber.trim(),
    paymentMode: data.paymentMode,
    billValuePaise: toPaise(data.billValue),
    discountPaise: toPaise(data.discount || 0),
    tanks: data.tanks.map((t) => ({
      tankType: t.tankType,
      length: t.length,
      breadth: t.breadth,
      height: t.height
    }))
  });

  notifySiteListeners();
  return created;
}

export async function createSiteCorrection(
  previousRecord: SiteRecord,
  updatedData: SiteFormData,
  _editorEmail: string = 'local_owner'
): Promise<SiteRecord> {
  const repo = new SqliteSiteRepository();
  const corrected = await repo.createSiteCorrection({
    previousVersionId: previousRecord.id,
    expectedPreviousVersion: previousRecord.version,
    correctionReason: updatedData.correctionReason?.trim() || undefined,
    workDate: updatedData.workDate,
    customerId: updatedData.customerId?.trim() || previousRecord.customerId || undefined,
    customerName: updatedData.customerName.trim(),
    location: updatedData.location.trim(),
    contactNumber: updatedData.contactNumber.trim(),
    googleLocation: updatedData.googleLocation?.trim() || undefined,
    billNumber: updatedData.billNumber.trim(),
    paymentMode: updatedData.paymentMode,
    billValuePaise: toPaise(updatedData.billValue),
    discountPaise: toPaise(updatedData.discount || 0),
    tanks: updatedData.tanks.map((t) => ({
      tankType: t.tankType,
      length: t.length,
      breadth: t.breadth,
      height: t.height
    }))
  });

  notifySiteListeners();
  return corrected;
}

export async function softDeleteSite(
  siteId: string,
  _userEmail: string = 'local_owner',
  _idempotencyKeyOverride?: string
): Promise<void> {
  const repo = new SqliteSiteRepository();
  await repo.softDeleteSite(siteId);
  notifySiteListeners();
}

export async function restoreSite(
  siteId: string,
  _idempotencyKeyOverride?: string
): Promise<void> {
  const repo = new SqliteSiteRepository();
  await repo.restoreSite(siteId);
  notifySiteListeners();
}

export function subscribeActiveSites(
  calendarYear: number,
  callback: (sites: SiteRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteSiteRepository();
  let active = true;

  const refresh = () => {
    repo
      .listActiveSitesByYear(calendarYear)
      .then((records) => {
        if (active) callback(records);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load active sites.'));
        }
      });
  };

  refresh();
  siteListeners.add(refresh);

  return () => {
    active = false;
    siteListeners.delete(refresh);
  };
}

export function subscribeRecycleBin(
  callback: (sites: SiteRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteSiteRepository();
  let active = true;

  const refresh = () => {
    repo
      .listRecycleBinSites()
      .then((records) => {
        if (active) callback(records);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load recycle bin.'));
        }
      });
  };

  refresh();
  siteListeners.add(refresh);

  return () => {
    active = false;
    siteListeners.delete(refresh);
  };
}

export async function getSiteVersionHistory(originalRecordId: string): Promise<SiteRecord[]> {
  const repo = new SqliteSiteRepository();
  return repo.getSiteVersionHistory(originalRecordId);
}

export function subscribeAllActiveSites(
  callback: (sites: SiteRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteSiteRepository();
  let active = true;

  const refresh = () => {
    repo
      .listAllActiveSites()
      .then((records) => {
        if (active) callback(records);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load all active sites.'));
        }
      });
  };

  refresh();
  siteListeners.add(refresh);

  return () => {
    active = false;
    siteListeners.delete(refresh);
  };
}

export async function fetchOriginalServiceDateByRootId(
  originalRecordId: string
): Promise<string | null> {
  const history = await getSiteVersionHistory(originalRecordId);
  if (history.length === 0) return null;
  const first = history[0];
  return first.originalServiceDate || first.workDate || null;
}
