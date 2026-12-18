import type {
  CustomExpenseEntry,
  OfficialExpenseData,
  PersonalExpenseData
} from '../types/database';
import { toRupees } from './money';

export interface CustomExpenseFormRow {
  id: string;
  categoryName: string;
  amount: number | '';
}

function toSafePaise(value: unknown): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num);
}

/**
 * Extracts non-empty Official category entries from BOTH customEntries and any
 * non-zero historical predefined fields without double-counting.
 */
export function extractOfficialCategoryEntries(
  off: OfficialExpenseData | null | undefined
): CustomExpenseEntry[] {
  if (!off) return [];
  const entries: CustomExpenseEntry[] = [];

  if (Array.isArray(off.customEntries)) {
    off.customEntries.forEach((item, idx) => {
      const categoryName = String(item?.categoryName || '').trim();
      const amountPaise = toSafePaise(item?.amountPaise);
      if (categoryName || amountPaise > 0) {
        entries.push({
          id: String(item?.id || `off_custom_${idx + 1}`),
          categoryName: categoryName || `Expense ${idx + 1}`,
          amountPaise
        });
      }
    });
  }

  // Legacy predefined fields remain 0 on custom-category saves; only emitted when non-zero (historical rows)
  const legacyPairs: Array<[string, string, unknown]> = [
    ['legacy_off_refreshment', 'Refreshment', off.refreshmentPaise],
    ['legacy_off_transport', 'Transport / Fuel', off.transportPaise],
    ['legacy_off_spares', 'Spares / HO', off.sparesHOPaise]
  ];
  for (const [id, label, rawPaise] of legacyPairs) {
    const amountPaise = toSafePaise(rawPaise);
    if (amountPaise > 0) {
      entries.push({ id, categoryName: label, amountPaise });
    }
  }

  return entries;
}

/**
 * Extracts non-empty Personal category entries from BOTH customEntries and any
 * non-zero historical predefined fields without double-counting.
 */
export function extractPersonalCategoryEntries(
  pers: PersonalExpenseData | null | undefined
): CustomExpenseEntry[] {
  if (!pers) return [];
  const entries: CustomExpenseEntry[] = [];

  if (Array.isArray(pers.customEntries)) {
    pers.customEntries.forEach((item, idx) => {
      const categoryName = String(item?.categoryName || '').trim();
      const amountPaise = toSafePaise(item?.amountPaise);
      if (categoryName || amountPaise > 0) {
        entries.push({
          id: String(item?.id || `pers_custom_${idx + 1}`),
          categoryName: categoryName || `Expense ${idx + 1}`,
          amountPaise
        });
      }
    });
  }

  const legacyPairs: Array<[string, string, unknown]> = [
    ['legacy_pers_transport', 'Personal Transport', pers.transportPaise],
    ['legacy_pers_refreshment', 'Personal Refreshment', pers.refreshmentPaise],
    ['legacy_pers_groceries', 'Groceries / Vegetables / Milk', pers.groceriesVegMilkPaise],
    ['legacy_pers_lunch', 'Lunch / Dinner', pers.lunchDinnerPaise],
    ['legacy_pers_other', 'Other Personal', pers.otherPaise]
  ];
  for (const [id, label, rawPaise] of legacyPairs) {
    const amountPaise = toSafePaise(rawPaise);
    if (amountPaise > 0) {
      entries.push({ id, categoryName: label, amountPaise });
    }
  }

  return entries;
}

export function resolveOfficialFormRows(
  off: OfficialExpenseData | null | undefined
): CustomExpenseFormRow[] {
  return extractOfficialCategoryEntries(off).map((entry) => ({
    id: entry.id,
    categoryName: entry.categoryName,
    amount: toRupees(entry.amountPaise)
  }));
}

export function resolvePersonalFormRows(
  pers: PersonalExpenseData | null | undefined
): CustomExpenseFormRow[] {
  return extractPersonalCategoryEntries(pers).map((entry) => ({
    id: entry.id,
    categoryName: entry.categoryName,
    amount: toRupees(entry.amountPaise)
  }));
}

export function sumCustomEntriesPaise(entries: CustomExpenseEntry[] | undefined): number {
  if (!Array.isArray(entries)) return 0;
  return entries.reduce((sum, entry) => sum + toSafePaise(entry?.amountPaise), 0);
}
