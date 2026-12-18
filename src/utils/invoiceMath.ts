import type { ExtraChargeSpec, InvoiceLineItem, TankSpec } from '../types/database';

export const MAX_INVOICE_PAISE = 10_000_000_000;

/**
 * Normalizes extra charges list and validates positive integer-paise amounts.
 */
export function normalizeExtraCharges(raw?: ExtraChargeSpec[] | null): ExtraChargeSpec[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item, idx) => {
      const description = String(item?.description || '').trim();
      const amtRaw = Number(item?.amountPaise);
      const amountPaise =
        Number.isFinite(amtRaw) && amtRaw >= 0 ? Math.min(MAX_INVOICE_PAISE, Math.round(amtRaw)) : 0;
      if (!description && amountPaise <= 0) return null;
      return {
        id: item?.id ? String(item.id) : `extra_${idx + 1}`,
        description,
        amountPaise
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
}

/**
 * Computes individual tank row total = Rate per Tank × Number of Tanks in integer paise.
 */
export function computeTankRowAmountPaise(ratePaise?: number, qty?: number): number {
  const safeRate =
    typeof ratePaise === 'number' && Number.isFinite(ratePaise) && ratePaise >= 0
      ? Math.round(ratePaise)
      : 0;
  const safeQty =
    typeof qty === 'number' && Number.isFinite(qty) && qty >= 1 ? Math.round(qty) : 1;
  return Math.round(safeRate * safeQty);
}

/**
 * Computes Gross Bill from tanks when per-tank rates are provided:
 * Gross Bill = Sum of all individual tank totals (Rate per Tank × No. of Tanks).
 */
export function computeTanksGrossTotalPaise(
  tanks: Array<Pick<TankSpec, 'ratePaise' | 'qty' | 'amountPaise'>>
): { hasRates: boolean; grossPaise: number } {
  if (!Array.isArray(tanks) || tanks.length === 0) {
    return { hasRates: false, grossPaise: 0 };
  }
  const hasRates = tanks.some(
    (t) => typeof t.ratePaise === 'number' && Number.isFinite(t.ratePaise) && t.ratePaise > 0
  );
  if (!hasRates) {
    return { hasRates: false, grossPaise: 0 };
  }
  const grossPaise = tanks.reduce((sum, t) => {
    const qty = typeof t.qty === 'number' && Number.isFinite(t.qty) && t.qty >= 1 ? Math.round(t.qty) : 1;
    const rate =
      typeof t.ratePaise === 'number' && Number.isFinite(t.ratePaise) && t.ratePaise >= 0
        ? Math.round(t.ratePaise)
        : 0;
    return sum + computeTankRowAmountPaise(rate, qty);
  }, 0);
  return { hasRates: true, grossPaise };
}

/**
 * Single authoritative site & invoice financial total calculation:
 * Final Payable = Gross Bill - Discount + Total Extra Charges.
 */
export function calculateSiteBillingTotals(params: {
  billValuePaise: number;
  discountPaise?: number;
  extraCharges?: ExtraChargeSpec[] | null;
  extraChargesPaise?: number;
}): {
  billValuePaise: number;
  discountPaise: number;
  extraCharges: ExtraChargeSpec[];
  extraChargesPaise: number;
  finalValuePaise: number;
} {
  const billValuePaise =
    Number.isFinite(params.billValuePaise) && params.billValuePaise >= 0
      ? Math.round(params.billValuePaise)
      : 0;
  const discountPaise =
    Number.isFinite(Number(params.discountPaise)) && Number(params.discountPaise) >= 0
      ? Math.round(Number(params.discountPaise))
      : 0;
  const extraCharges = normalizeExtraCharges(params.extraCharges);
  const sumFromList = extraCharges.reduce((sum, c) => sum + c.amountPaise, 0);
  const extraChargesPaise =
    extraCharges.length > 0
      ? sumFromList
      : Number.isFinite(Number(params.extraChargesPaise)) && Number(params.extraChargesPaise) >= 0
        ? Math.round(Number(params.extraChargesPaise))
        : 0;
  const finalValuePaise = Math.max(0, billValuePaise - discountPaise + extraChargesPaise);
  return {
    billValuePaise,
    discountPaise,
    extraCharges,
    extraChargesPaise,
    finalValuePaise
  };
}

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
  extraChargesPaise: number;
  totalPaise: number;
}

/**
 * Validates offline invoice monetary values, integer-paise safety bounds, and tank count.
 */
export function validateInvoiceFinancials(params: {
  billNumber: string;
  subtotalPaise: number;
  discountPaise: number;
  extraChargesPaise?: number;
  totalPaise: number;
  tanksCount: number;
}): ValidatedInvoiceFinancials {
  const billNumber = cleanInvoiceBillNumberDisplay(params.billNumber);
  if (!billNumber) {
    throw new Error('Physical bill-book number is required before generating an invoice.');
  }
  const normalizedBillNumber = normalizeInvoiceBillNumber(billNumber);

  const { subtotalPaise, discountPaise, totalPaise, tanksCount } = params;
  const extraChargesPaise =
    params.extraChargesPaise !== undefined ? Math.round(Number(params.extraChargesPaise)) : 0;

  if (!Number.isSafeInteger(subtotalPaise) || subtotalPaise <= 0 || subtotalPaise > MAX_INVOICE_PAISE) {
    throw new Error('Subtotal must be a positive whole-paise amount within safe bounds.');
  }
  if (!Number.isSafeInteger(discountPaise) || discountPaise < 0 || discountPaise > subtotalPaise) {
    throw new Error('Discount cannot be negative or exceed bill subtotal.');
  }
  if (!Number.isSafeInteger(extraChargesPaise) || extraChargesPaise < 0 || extraChargesPaise > MAX_INVOICE_PAISE) {
    throw new Error('Extra charges must be a valid non-negative integer-paise amount.');
  }
  if (
    !Number.isSafeInteger(totalPaise) ||
    totalPaise !== subtotalPaise - discountPaise + extraChargesPaise ||
    totalPaise < 0
  ) {
    throw new Error('Final invoice total must equal Gross Bill minus Discount plus Extra Charges.');
  }
  if (!Number.isSafeInteger(tanksCount) || tanksCount < 1) {
    throw new Error('At least one cleaned tank is required to generate an invoice.');
  }

  return {
    billNumber,
    normalizedBillNumber,
    subtotalPaise,
    discountPaise,
    extraChargesPaise,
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

  const hasExplicitCostDetails = tanks.every(
    (t) =>
      typeof t.ratePaise === 'number' &&
      Number.isSafeInteger(t.ratePaise) &&
      t.ratePaise >= 0
  );

  if (hasExplicitCostDetails) {
    const explicitItems: InvoiceLineItem[] = tanks.map((tank, idx) => {
      const qty =
        typeof tank.qty === 'number' && Number.isSafeInteger(tank.qty) && tank.qty >= 1
          ? tank.qty
          : 1;
      const ratePaise = Math.round(Number(tank.ratePaise) || 0);
      const amountPaise = Math.round(ratePaise * qty);
      const rawType = String(tank.tankType || 'OHT').trim();
      const typeLabel =
        rawType === 'UG'
          ? 'Underground Sump (UG)'
          : rawType === 'OHT'
            ? 'Overhead Tank (OHT)'
            : rawType;
      const length = Number.isFinite(Number(tank.length)) && Number(tank.length) > 0 ? Number(tank.length) : 0;
      const breadth = Number.isFinite(Number(tank.breadth)) && Number(tank.breadth) > 0 ? Number(tank.breadth) : 0;
      const height = Number.isFinite(Number(tank.height)) && Number(tank.height) > 0 ? Number(tank.height) : 0;
      const hasDims = length > 0 && breadth > 0 && height > 0;
      const measurements = hasDims
        ? `${length}x${breadth}x${height} ft`
        : tank.measurementMode === 'SINTEX' || rawType.toLowerCase() === 'sintex'
          ? 'Sintex'
          : '';
      const capacityLitres = Number.isFinite(Number(tank.capacityLitres)) && Number(tank.capacityLitres) > 0
        ? Number(tank.capacityLitres)
        : 0;
      const detailParts = [
        measurements && measurements !== rawType ? measurements : '',
        capacityLitres > 0 ? `${capacityLitres.toLocaleString('en-IN')} L` : ''
      ].filter(Boolean);

      return {
        tankIndex: tank.tankIndex || idx + 1,
        tankType: tank.tankType,
        description:
          detailParts.length > 0
            ? `${typeLabel} Cleaning (${detailParts.join(', ')})`
            : `${typeLabel} Cleaning`,
        measurements,
        capacityLitres,
        qty,
        ratePaise,
        amountPaise
      };
    });

    const explicitTotal = explicitItems.reduce((sum, item) => sum + item.amountPaise, 0);
    if (safeSubtotal === 0 || explicitTotal === safeSubtotal) {
      return explicitItems;
    }
  }

  const tankQtys = tanks.map((t) =>
    typeof t.qty === 'number' && Number.isSafeInteger(t.qty) && t.qty >= 1 ? t.qty : 1
  );
  const totalTankQty = tankQtys.reduce((sum, q) => sum + q, 0);

  const capacities = tanks.map((t) => {
    const c = Number(t.capacityLitres);
    return Number.isFinite(c) && c > 0 ? c : 0;
  });
  const totalCapacity = capacities.reduce((sum, c) => sum + c, 0);

  const shares = tanks.map((_, idx) => {
    const exact =
      totalCapacity > 0
        ? (safeSubtotal * capacities[idx]) / totalCapacity
        : (safeSubtotal * tankQtys[idx]) / Math.max(1, totalTankQty);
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
    const rowQty = tankQtys[idx];
    const rawType = String(tank.tankType || 'OHT').trim();
    const typeLabel =
      rawType === 'UG'
        ? 'Underground Sump (UG)'
        : rawType === 'OHT'
          ? 'Overhead Tank (OHT)'
          : rawType;
    const length = Number.isFinite(Number(tank.length)) && Number(tank.length) > 0 ? Number(tank.length) : 0;
    const breadth = Number.isFinite(Number(tank.breadth)) && Number(tank.breadth) > 0 ? Number(tank.breadth) : 0;
    const height = Number.isFinite(Number(tank.height)) && Number(tank.height) > 0 ? Number(tank.height) : 0;
    const hasDims = length > 0 && breadth > 0 && height > 0;
    const measurements = hasDims
      ? `${length}x${breadth}x${height} ft`
      : tank.measurementMode === 'SINTEX' || rawType.toLowerCase() === 'sintex'
        ? 'Sintex'
        : '';
    const capacityLitres = capacities[idx];
    const isDivisibleByQty = rowQty > 1 && amountPaise % rowQty === 0;
    const itemQty = isDivisibleByQty ? rowQty : 1;
    const itemRatePaise = isDivisibleByQty ? amountPaise / rowQty : amountPaise;
    const detailParts = [
      measurements && measurements !== rawType ? measurements : '',
      rowQty > 1 && !isDivisibleByQty ? `${rowQty} Tanks` : '',
      capacityLitres > 0 ? `${capacityLitres.toLocaleString('en-IN')} L` : ''
    ].filter(Boolean);

    return {
      tankIndex: tank.tankIndex || idx + 1,
      tankType: tank.tankType,
      description:
        detailParts.length > 0
          ? `${typeLabel} Cleaning (${detailParts.join(', ')})`
          : `${typeLabel} Cleaning`,
      measurements,
      capacityLitres,
      qty: itemQty,
      ratePaise: itemRatePaise,
      amountPaise
    };
  });
}

const ONES_WORDS = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen'
] as const;

const TENS_WORDS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety'
] as const;

function convertBelowThousandToWords(num: number): string {
  const n = Math.floor(num);
  if (n <= 0) return '';
  if (n < 20) return ONES_WORDS[n];
  if (n < 100) {
    const tens = Math.floor(n / 10);
    const rem = n % 10;
    return rem > 0 ? `${TENS_WORDS[tens]} ${ONES_WORDS[rem]}` : TENS_WORDS[tens];
  }
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  return rem > 0
    ? `${ONES_WORDS[hundreds]} Hundred ${convertBelowThousandToWords(rem)}`
    : `${ONES_WORDS[hundreds]} Hundred`;
}

function convertIntegerToIndianWords(num: number): string {
  const n = Math.floor(Math.max(0, num));
  if (n === 0) return 'Zero';

  const parts: string[] = [];
  const crores = Math.floor(n / 10_000_000);
  const lakhs = Math.floor((n % 10_000_000) / 100_000);
  const thousands = Math.floor((n % 100_000) / 1000);
  const remainder = n % 1000;

  if (crores > 0) parts.push(`${convertIntegerToIndianWords(crores)} Crore`);
  if (lakhs > 0) parts.push(`${convertBelowThousandToWords(lakhs)} Lakh`);
  if (thousands > 0) parts.push(`${convertBelowThousandToWords(thousands)} Thousand`);
  if (remainder > 0) parts.push(convertBelowThousandToWords(remainder));

  return parts.join(' ');
}

/**
 * Formats integer paise into standard Indian Rupee currency wording.
 */
export function formatAmountInWordsINR(paise: number): string {
  if (!Number.isFinite(paise)) return 'Rupees Zero Only';
  const roundedPaise = Math.round(paise);
  const isNegative = roundedPaise < 0;
  const absPaise = Math.abs(roundedPaise);
  const rupeesPart = Math.floor(absPaise / 100);
  const paisePart = absPaise % 100;

  const prefix = isNegative ? 'Minus ' : '';
  const rupeesWords = convertIntegerToIndianWords(rupeesPart);
  if (paisePart > 0) {
    const paiseWords = convertBelowThousandToWords(paisePart);
    return `${prefix}Rupees ${rupeesWords} and ${paiseWords} Paise Only`;
  }
  return `${prefix}Rupees ${rupeesWords} Only`;
}

/**
 * Normalizes tank measurement strings (e.g. "10x8x6 ft" -> "10 × 8 × 6 ft") without fabricating missing values.
 */
export function formatTankMeasurementDisplay(measurements?: string): string {
  const trimmed = String(measurements || '').trim();
  if (!trimmed) return '—';
  return trimmed.replace(/(\d)\s*[x×]\s*(?=\d)/gi, '$1 × ');
}

/**
 * Formats tank capacity in litres cleanly without fabricating missing capacity.
 */
export function formatTankCapacityDisplay(capacityLitres?: number): string {
  const num = Number(capacityLitres);
  if (!Number.isFinite(num) || num <= 0) return '—';
  return `${num.toLocaleString('en-IN')} L`;
}

/**
 * Resolves the canonical tank type label ("UG" or "OHT", or stored custom tankType) for the Details column.
 */
export function resolveInvoiceItemDetailsType(
  item: Pick<InvoiceLineItem, 'tankType' | 'description'>
): string {
  const rawType = String(item.tankType || '').trim();
  if (rawType) return rawType;
  const desc = String(item.description || '').trim();
  if (/\bUG\b/i.test(desc)) return 'UG';
  if (/\bOHT\b/i.test(desc)) return 'OHT';
  return desc || 'Tank Cleaning';
}

/**
 * Computes line total in paise strictly from Qty × Rate per Tank.
 */
export function computeInvoiceRowTotalPaise(
  item: Pick<InvoiceLineItem, 'qty' | 'ratePaise' | 'amountPaise'>
): number {
  const qty = Number(item.qty);
  const rate = Number(item.ratePaise);
  if (Number.isFinite(qty) && qty > 0 && Number.isFinite(rate)) {
    return Math.round(qty * rate);
  }
  return Math.round(Number(item.amountPaise) || 0);
}
