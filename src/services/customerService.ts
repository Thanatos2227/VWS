import { SqliteCustomerRepository } from '../repositories';
import { CustomerPrefix, CustomerRecord, InvoiceRecord, SiteRecord } from '../types/database';
import { formatCustomerDisplayName, normalizeCustomerPrefix } from '../utils/customerPrefix';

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
  customerPrefix?: CustomerPrefix;
  customerName: string;
  primaryLocation: string;
  contactNumber: string;
  siteCount: number;
}

/**
 * Resolves consistent linked customer identity fields (prefix, name, phone) from the master record
 * for display without mutating or rewriting historical SQLite site/invoice transaction rows.
 */
export function buildCustomerMasterMap(customers: CustomerRecord[]): Map<string, CustomerRecord> {
  const map = new Map<string, CustomerRecord>();
  for (const c of customers) {
    if (c && c.customerId && !c.isDeleted) {
      map.set(c.customerId, c);
    }
  }
  return map;
}

export function applyCustomerMasterToSite(
  site: SiteRecord,
  customerMap: ReadonlyMap<string, CustomerRecord>
): SiteRecord {
  if (!site.customerId) return site;
  const master = customerMap.get(site.customerId);
  if (!master) return site;

  const masterPrefix = normalizeCustomerPrefix(master.customerPrefix);
  const sitePrefix = normalizeCustomerPrefix(site.customerPrefix);
  const resolvedPrefix = masterPrefix || sitePrefix;
  if (
    master.customerName === site.customerName &&
    resolvedPrefix === sitePrefix &&
    master.contactNumber === site.contactNumber
  ) {
    return site;
  }

  return {
    ...site,
    customerPrefix: resolvedPrefix,
    customerName: master.customerName,
    contactNumber: master.contactNumber
  };
}

export function applyCustomerMasterToInvoice(
  invoice: InvoiceRecord,
  customerMap: ReadonlyMap<string, CustomerRecord>
): InvoiceRecord {
  if (!invoice.customerId) return invoice;
  const master = customerMap.get(invoice.customerId);
  if (!master) return invoice;

  const masterPrefix = normalizeCustomerPrefix(master.customerPrefix);
  const invPrefix = normalizeCustomerPrefix(invoice.customerPrefix);
  const resolvedPrefix = masterPrefix || invPrefix;
  if (
    master.customerName === invoice.customerName &&
    resolvedPrefix === invPrefix &&
    master.contactNumber === invoice.customerContact
  ) {
    return invoice;
  }

  return {
    ...invoice,
    customerPrefix: resolvedPrefix,
    customerName: master.customerName,
    customerContact: master.contactNumber
  };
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
      customerPrefix: normalizeCustomerPrefix(c.customerPrefix),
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
        customerPrefix: normalizeCustomerPrefix(s.customerPrefix),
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
    const entryDisplayName = normalizeNameText(
      formatCustomerDisplayName(entry.customerName, entry.customerPrefix)
    );
    const phoneMatch =
      normPhone.length >= 7 &&
      entryPhone.length >= 7 &&
      (entryPhone === normPhone ||
        (normPhone.length >= 10 &&
          entryPhone.length >= 10 &&
          entryPhone.slice(-10) === normPhone.slice(-10)));
    const nameMatch = normName.length >= 3 && (entryName === normName || entryDisplayName === normName);
    return phoneMatch || nameMatch;
  });
}

export async function createCustomerProfile(input: {
  customerPrefix?: CustomerPrefix;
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
  customerPrefix?: CustomerPrefix;
  customerName: string;
  primaryLocation: string;
  contactNumber: string;
}): Promise<CustomerRecord> {
  const repo = new SqliteCustomerRepository();
  const updated = await repo.updateCustomer(input);
  notifyCustomerListeners();
  return updated;
}
