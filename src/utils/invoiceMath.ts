import type { InvoiceLineItem, TankSpec } from '../types/database';

export const MAX_INVOICE_PAISE = 10_000_000_000;

/**
 * Collapses redundant internal whitespace and trims a physical bill-book number for display/storage.
 */
export function cleanInvoiceBillNumberDisplay(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ');
}

/**
 * Produces the canonical comparison key for duplicate bill-number locking
 * (case-insensitive, trimmed, whitespace-collapsed).
 */
export function normalizeInvoiceBillNumber(raw: string): string {
  return cleanInvoiceBillNumberDisplay(raw).toLowerCase();
}

/**
 * Builds the deterministic SQLite primary key for a site's invoice.
 */
export function buildStableInvoiceIdFromSiteId(siteId: string): string {
  return `inv_${String(siteId).replace(/[^A-Za-z0-9_.-]/g, '_')}`;
}

export interface ValidatedInvoiceFinancials {
  billNumber: string;
  normalizedBillNumber: string;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
}

/**
 * Validates offline invoice monetary values, integer-paise safety bounds, and tank count.
 */
export function validateInvoiceFinancials(params: {
  billNumber: string;
  subtotalPaise: number;
  discountPaise: number;
  totalPaise: number;
  tanksCount: number;
}): ValidatedInvoiceFinancials {
  const billNumber = cleanInvoiceBillNumberDisplay(params.billNumber);
  if (!billNumber) {
    throw new Error('Physical bill-book number is required before generating an invoice.');
  }
  const normalizedBillNumber = normalizeInvoiceBillNumber(billNumber);

  const { subtotalPaise, discountPaise, totalPaise, tanksCount } = params;

  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise <= 0 || subtotalPaise > MAX_INVOICE_PAISE) {
    throw new Error('Subtotal must be a positive whole-paise amount within safe bounds.');
  }
  if (!Number.isSafeInteger(discountPaise) || discountPaise < 0 || discountPaise > subtotalPaise) {
    throw new Error('Discount cannot be negative or exceed bill subtotal.');
  }
  if (!Number.isSafeInteger(totalPaise) || totalPaise !== subtotalPaise - discountPaise || totalPaise < 0) {
    throw new Error('Final invoice total must equal Subtotal minus Discount in integer paise.');
  }
  if (!Number.isSafeInteger(tanksCount) || tanksCount < 1) {
    throw new Error('At least one cleaned tank is required to generate an invoice.');
  }

  return {
    billNumber,
    normalizedBillNumber,
    subtotalPaise,
    discountPaise,
    totalPaise
  };
}

/**
 * Allocates integer-paise tank line amounts using Hamilton largest-remainder apportionment
 * so every tank receives a non-negative integer share and the sum strictly equals subtotalPaise.
 */
export function buildInvoiceLineItemsFromTanks(
  tanks: TankSpec[],
  subtotalPaise: number
): InvoiceLineItem[] {
  if (!Array.isArray(tanks) || tanks.length === 0) return [];

  const safeSubtotal =
    Number.isSafeInteger(subtotalPaise) && subtotalPaise >= 0
      ? subtotalPaise
      : Math.max(0, Math.round(Number(subtotalPaise) || 0));

  const capacities = tanks.map((t) => {
    const c = Number(t.capacityLitres);
    return Number.isFinite(c) && c > 0 ? c : 0;
  });
  const totalCapacity = capacities.reduce((sum, c) => sum + c, 0);

  const shares = tanks.map((_, idx) => {
    const exact =
      totalCapacity > 0
        ? (safeSubtotal * capacities[idx]) / totalCapacity
        : safeSubtotal / tanks.length;
    const base = Math.floor(exact);
    return {
      idx,
      base,
      fraction: exact - base
    };
  });

  const allocatedBase = shares.reduce((sum, s) => sum + s.base, 0);
  let remainder = safeSubtotal - allocatedBase;

  if (remainder > 0) {
    const ranked = [...shares].sort((a, b) => {
      const diff = b.fraction - a.fraction;
      if (Math.abs(diff) > 1e-12) return diff;
      return a.idx - b.idx;
    });
    for (let i = 0; i < ranked.length && remainder > 0; i++) {
      shares[ranked[i].idx].base += 1;
      remainder -= 1;
    }
  }

  return tanks.map((tank, idx) => {
    const amountPaise = shares[idx].base;
    const rawType = String(tank.tankType || 'OHT').trim();
    const typeLabel =
      rawType === 'UG'
        ? 'Underground Sump (UG)'
        : rawType === 'OHT'
          ? 'Overhead Tank (OHT)'
          : rawType;
    const length = Number.isFinite(Number(tank.length)) ? Number(tank.length) : 0;
    const breadth = Number.isFinite(Number(tank.breadth)) ? Number(tank.breadth) : 0;
    const height = Number.isFinite(Number(tank.height)) ? Number(tank.height) : 0;
    const measurements = `${length}x${breadth}x${height} ft`;
    const capacityLitres = capacities[idx];

    return {
      tankIndex: tank.tankIndex || idx + 1,
      tankType: tank.tankType,
      description: `${typeLabel} Cleaning (${measurements}, ${capacityLitres.toLocaleString('en-IN')} L)`,
      measurements,
      capacityLitres,
      qty: 1,
      ratePaise: amountPaise,
      amountPaise
    };
  });
}
