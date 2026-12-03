import { SqliteCustomerRepository } from '../repositories';
import { CustomerRecord, SiteRecord } from '../types/database';

export const CUSTOMER_ID_REGEX = /^VWS-CUS-\d{6,}$/;
const customerListeners = new Set<() => void>();

export function notifyCustomerListeners(): void {
  customerListeners.forEach((fn) => fn());
}

export function formatCustomerId(sequenceNumber: number): string {
  const safeSeq = Math.max(1, Math.floor(Number(sequenceNumber) || 1));
  return `VWS-CUS-${String(safeSeq).padStart(6, '0')}`;
}

export function isValidCustomerId(value: unknown): value is string {
  return typeof value === 'string' && CUSTOMER_ID_REGEX.test(value.trim());
}

export function normalizePhoneDigits(phone: string | undefined | null): string {
  return String(phone || '').replace(/\D/g, '');
}

export function normalizeNameText(name: string | undefined | null): string {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function subscribeCustomers(
  callback: (customers: CustomerRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteCustomerRepository();
  let active = true;

  const refresh = () => {
    repo
      .listCustomers()
      .then((records) => {
        if (active) callback(records.filter((c) => !c.isDeleted));
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load customers.'));
        }
      });
  };

  refresh();
  customerListeners.add(refresh);

  return () => {
    active = false;
    customerListeners.delete(refresh);
  };
}

export interface CustomerDirectoryEntry {
  customerId: string;
  customerName: string;
  primaryLocation: string;
  contactNumber: string;
  siteCount: number;
}

/**
 * Merges subscribed `customers` documents with any `customerId`-stamped `sites`
 * so customer search works seamlessly across local SQLite views.
 */
export function buildCustomerDirectory(
  customers: CustomerRecord[],
  sites: SiteRecord[]
): CustomerDirectoryEntry[] {
  const map = new Map<string, CustomerDirectoryEntry>();

  customers.forEach((c) => {
    if (!c.customerId || c.isDeleted) return;
    map.set(c.customerId, {
      customerId: c.customerId,
      customerName: c.customerName,
      primaryLocation: c.primaryLocation,
      contactNumber: c.contactNumber,
      siteCount: 0
    });
  });

  const seenChainsByCustomer = new Map<string, Set<string>>();

  sites.forEach((s) => {
    if (s.isDeleted || !s.customerId) return;
    const custId = s.customerId;
    const existing = map.get(custId);
    if (!existing) {
      map.set(custId, {
        customerId: custId,
        customerName: s.customerName,
        primaryLocation: s.location,
        contactNumber: s.contactNumber,
        siteCount: 0
      });
    }
    const chainId = s.originalRecordId || s.id;
    const chains = seenChainsByCustomer.get(custId) || new Set<string>();
    if (!chains.has(chainId)) {
      chains.add(chainId);
      seenChainsByCustomer.set(custId, chains);
      const target = map.get(custId)!;
      target.siteCount = chains.size;
    }
  });

  return Array.from(map.values()).sort((a, b) => a.customerId.localeCompare(b.customerId));
}

/**
 * Finds existing customer profiles whose contact number or exact normalized name matches
 * candidate form inputs to warn against accidental duplicate customer profile creation.
 */
export function findPotentialCustomerMatches(
  directory: CustomerDirectoryEntry[],
  customerName: string,
  contactNumber: string
): CustomerDirectoryEntry[] {
  const normPhone = normalizePhoneDigits(contactNumber);
  const normName = normalizeNameText(customerName);

  if (normPhone.length < 7 && normName.length < 3) {
    return [];
  }

  return directory.filter((entry) => {
    const entryPhone = normalizePhoneDigits(entry.contactNumber);
    const entryName = normalizeNameText(entry.customerName);
    const phoneMatch =
      normPhone.length >= 7 &&
      entryPhone.length >= 7 &&
      (entryPhone === normPhone ||
        (normPhone.length >= 10 &&
          entryPhone.length >= 10 &&
          entryPhone.slice(-10) === normPhone.slice(-10)));
    const nameMatch = normName.length >= 3 && entryName === normName;
    return phoneMatch || nameMatch;
  });
}

export async function createCustomerProfile(input: {
  customerName: string;
  primaryLocation: string;
  contactNumber: string;
}): Promise<CustomerRecord> {
  const repo = new SqliteCustomerRepository();
  const created = await repo.createCustomer(input);
  notifyCustomerListeners();
  return created;
}

export async function updateCustomerProfile(input: {
  customerId: string;
  customerName: string;
  primaryLocation: string;
  contactNumber: string;
}): Promise<CustomerRecord> {
  const repo = new SqliteCustomerRepository();
  const updated = await repo.updateCustomer(input);
  notifyCustomerListeners();
  return updated;
}
