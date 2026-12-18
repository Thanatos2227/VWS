import type { CustomerPrefix } from '../types/database';

export const CUSTOMER_PREFIX_OPTIONS: ReadonlyArray<{
  value: CustomerPrefix;
  label: string;
}> = [
  { value: '', label: 'Other / None' },
  { value: 'Mr.', label: 'Mr.' },
  { value: 'Mrs.', label: 'Mrs.' },
  { value: 'Ms.', label: 'Ms.' },
  { value: 'M/s.', label: 'M/s.' }
] as const;

const LEADING_PREFIX_REGEX = /^(m\/s|mr|mrs|ms)\.?\s+(.*)$/i;

/**
 * Normalizes a stored or selected salutation prefix to canonical values.
 */
export function normalizeCustomerPrefix(raw?: string | null): CustomerPrefix {
  const cleaned = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\.+$/, '');
  if (cleaned === 'mr') return 'Mr.';
  if (cleaned === 'mrs') return 'Mrs.';
  if (cleaned === 'ms') return 'Ms.';
  if (cleaned === 'm/s' || cleaned === 'm/s.') return 'M/s.';
  return '';
}

/**
 * Removes any duplicated leading salutation (e.g. "Mr. Ramesh" -> "Ramesh")
 * when an explicit separate prefix is selected.
 */
export function stripLeadingCustomerPrefix(rawName: string, explicitPrefix?: string | null): string {
  const cleanedName = String(rawName || '').trim().replace(/\s+/g, ' ');
  const prefix = normalizeCustomerPrefix(explicitPrefix);
  if (!cleanedName || !prefix) return cleanedName;

  const match = cleanedName.match(LEADING_PREFIX_REGEX);
  if (!match) return cleanedName;

  const rest = match[2].trim();
  return rest.length >= 2 ? rest : cleanedName;
}

/**
 * Splits a raw contact display string (e.g. from phone contact/call list) into
 * separate canonical prefix and clean customer name without altering existing names unnecessarily.
 */
export function splitCustomerNameAndPrefix(
  rawName: string,
  explicitPrefix?: string | null
): { customerPrefix: CustomerPrefix; customerName: string } {
  const normalizedExplicit = normalizeCustomerPrefix(explicitPrefix);
  if (normalizedExplicit) {
    return {
      customerPrefix: normalizedExplicit,
      customerName: stripLeadingCustomerPrefix(rawName, normalizedExplicit)
    };
  }

  const cleanedName = String(rawName || '').trim().replace(/\s+/g, ' ');
  const match = cleanedName.match(LEADING_PREFIX_REGEX);
  if (match && match[2].trim().length >= 2) {
    return {
      customerPrefix: normalizeCustomerPrefix(match[1]),
      customerName: match[2].trim()
    };
  }

  return {
    customerPrefix: '',
    customerName: cleanedName
  };
}

/**
 * Formats a customer name + optional separate prefix for customer-facing UI and bills,
 * strictly preventing duplicate prefixes such as "Mr. Mr. Ramesh".
 */
export function formatCustomerDisplayName(
  customerName: string | undefined | null,
  customerPrefix?: string | null
): string {
  const cleanName = String(customerName || '').trim().replace(/\s+/g, ' ');
  const prefix = normalizeCustomerPrefix(customerPrefix);
  if (!prefix) return cleanName;
  if (!cleanName) return '';

  const stripped = stripLeadingCustomerPrefix(cleanName, prefix);
  return `${prefix} ${stripped}`;
}
