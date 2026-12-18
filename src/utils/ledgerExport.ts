import type { DailyAccountsRecord } from '../types/database';
import { toRupees } from './money';

export type ExpenseClassification = 'Official' | 'Personal';

export interface LedgerExpenseEntry {
  date: string;
  classification: ExpenseClassification;
  category: string;
  details: string;
  staffCount: string;
  staffCountNum: number | null;
  notes: string;
  amountPaise: number;
  amountRupees: number;
  paymentMode: string;
}

export interface DailyLedgerDaySummary {
  date: string;
  officialCount: number;
  personalCount: number;
  staffAttendanceCount: number;
  officialPaise: number;
  personalPaise: number;
  combinedPaise: number;
  officialRupees: number;
  personalRupees: number;
  combinedRupees: number;
  notes: string;
}

export interface DailyLedgerExportSummary {
  startDate: string;
  endDate: string;
  records: DailyAccountsRecord[];
  daySummaries: DailyLedgerDaySummary[];
  officialEntries: LedgerExpenseEntry[];
  personalEntries: LedgerExpenseEntry[];
  allEntries: LedgerExpenseEntry[];
  officialCategoryTotalsPaise: Record<string, number>;
  personalCategoryTotalsPaise: Record<string, number>;
  totalStaffAttendanceCount: number;
  totalOfficialPaise: number;
  totalPersonalPaise: number;
  combinedTotalPaise: number;
  totalOfficialRupees: number;
  totalPersonalRupees: number;
  combinedTotalRupees: number;
}

function toSafePaise(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num);
}

/**
 * Validates an inclusive YYYY-MM-DD date range for reports and ledger exports.
 */
export function validateDateRange(startDate: string, endDate: string): void {
  const isoRegex = /^\d{4}-\d{2}-\d{2}$/;
  if (!isoRegex.test(startDate) || !isoRegex.test(endDate)) {
    throw new Error('Please provide valid Start Date and End Date (YYYY-MM-DD).');
  }
  if (startDate > endDate) {
    throw new Error('Start Date cannot be later than End Date.');
  }
}

/**
 * Filters non-deleted daily account records inside an inclusive date range,
 * deduplicating by entryDate (keeping the highest revision) in chronological order.
 */
export function filterDailyAccountsByDateRange(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string
): DailyAccountsRecord[] {
  validateDateRange(startDate, endDate);

  const deduped = new Map<string, DailyAccountsRecord>();
  for (const acc of accounts) {
    if (!acc || acc.isDeleted || !acc.entryDate) continue;
    if (acc.entryDate < startDate || acc.entryDate > endDate) continue;
    const prev = deduped.get(acc.entryDate);
    if (!prev || (acc.revisionsCount || 0) >= (prev.revisionsCount || 0)) {
      deduped.set(acc.entryDate, acc);
    }
  }

  return Array.from(deduped.values()).sort((a, b) => a.entryDate.localeCompare(b.entryDate));
}

/**
 * Builds an authoritative integer-paise summary and itemized ledger of both
 * Official and Personal expenses for Daily Account & Expense Ledger exports.
 */
export function buildDailyLedgerExportSummary(
  accounts: DailyAccountsRecord[],
  startDate: string,
  endDate: string
): DailyLedgerExportSummary {
  const records = filterDailyAccountsByDateRange(accounts, startDate, endDate);

  const officialEntries: LedgerExpenseEntry[] = [];
  const personalEntries: LedgerExpenseEntry[] = [];
  const allEntries: LedgerExpenseEntry[] = [];
  const daySummaries: DailyLedgerDaySummary[] = [];

  const officialCategoryTotalsPaise: Record<string, number> = {
    Refreshment: 0,
    Transport: 0,
    'Spares / HO': 0,
    'Staff Attendance': 0,
    'Staff Salary': 0
  };
  const personalCategoryTotalsPaise: Record<string, number> = {
    Transport: 0,
    Refreshment: 0,
    'Groceries / Vegetables / Milk': 0,
    'Lunch / Dinner': 0,
    'Other Personal': 0
  };

  let totalStaffAttendanceCount = 0;
  let totalOfficialPaise = 0;
  let totalPersonalPaise = 0;

  for (const acc of records) {
    const off = acc.official;
    const pers = acc.personal;

    const offNote = off?.notes?.trim() || '';
    const persNote = pers?.notes?.trim() || '';

    let dayOfficialPaise = 0;
    let dayOfficialCount = 0;
    let dayPersonalPaise = 0;
    let dayPersonalCount = 0;

    const pushOfficialEntry = (
      category: string,
      details: string,
      paise: number,
      options?: { staffCountNum?: number | null; note?: string; allowZero?: boolean }
    ) => {
      const cleanPaise = Math.max(0, Math.round(Number(paise) || 0));
      if (cleanPaise <= 0 && !options?.allowZero) return;
      const entryNote = options?.note || offNote || '-';
      const entry: LedgerExpenseEntry = {
        date: acc.entryDate,
        classification: 'Official',
        category,
        details,
        staffCount:
          options?.staffCountNum !== undefined && options.staffCountNum !== null
            ? String(options.staffCountNum)
            : '-',
        staffCountNum:
          options?.staffCountNum !== undefined && options.staffCountNum !== null
            ? options.staffCountNum
            : null,
        notes: entryNote,
        amountPaise: cleanPaise,
        amountRupees: toRupees(cleanPaise),
        paymentMode: 'N/A'
      };
      officialEntries.push(entry);
      allEntries.push(entry);
      dayOfficialPaise += cleanPaise;
      dayOfficialCount += 1;
      officialCategoryTotalsPaise[category] =
        (officialCategoryTotalsPaise[category] || 0) + cleanPaise;
    };

    if (off) {
      if (Array.isArray(off.customEntries)) {
        for (const item of off.customEntries) {
          const catName = String(item?.categoryName || '').trim() || 'Official Expense';
          pushOfficialEntry(
            catName,
            `${catName}${offNote ? ` (${offNote})` : ''}`,
            toSafePaise(item?.amountPaise)
          );
        }
      }
      pushOfficialEntry(
        'Refreshment',
        `Official refreshment & tea${offNote ? ` (${offNote})` : ''}`,
        toSafePaise(off.refreshmentPaise)
      );
      pushOfficialEntry(
        'Transport',
        `Official transport & fuel${offNote ? ` (${offNote})` : ''}`,
        toSafePaise(off.transportPaise)
      );
      pushOfficialEntry(
        'Spares / HO',
        `Spares, maintenance & HO${offNote ? ` (${offNote})` : ''}`,
        toSafePaise(off.sparesHOPaise)
      );

      const attCount = Math.max(0, Math.round(Number(off.staffAttendanceCount) || 0));
      const attPaise = toSafePaise(off.staffAttendanceExpensePaise);
      if (attCount > 0 || attPaise > 0) {
        totalStaffAttendanceCount += attCount;
        pushOfficialEntry(
          'Staff Attendance',
          `Daily workers wages + tea + bata (${attCount} staff)${offNote ? ` (${offNote})` : ''}`,
          attPaise,
          { staffCountNum: attCount, allowZero: true }
        );
      }

      // Emit individual salary rows OR combined lump sum — never both
      const rawEntries = Array.isArray(off.salaryEntries)
        ? off.salaryEntries.filter((e) => toSafePaise(e.amountPaise) > 0)
        : [];
      const entriesSumPaise = rawEntries.reduce(
        (sum, e) => sum + toSafePaise(e.amountPaise),
        0
      );
      const lumpSumPaise = toSafePaise(off.staffSalaryPaise);

      if (rawEntries.length > 0 && (lumpSumPaise === 0 || entriesSumPaise === lumpSumPaise)) {
        for (const item of rawEntries) {
          const staffLabel = item.staffName?.trim() || 'Staff';
          const itemNote = item.notes?.trim() || offNote;
          pushOfficialEntry(
            'Staff Salary',
            `${staffLabel} — Staff salary${item.notes?.trim() ? ` (${item.notes.trim()})` : ''}`,
            toSafePaise(item.amountPaise),
            { note: itemNote || '-' }
          );
        }
      } else if (lumpSumPaise > 0) {
        const staffNamesSummary =
          rawEntries.length > 0
            ? ` (${rawEntries.map((e) => e.staffName?.trim() || 'Staff').join(', ')})`
            : '';
        pushOfficialEntry(
          'Staff Salary',
          `Combined staff salary disbursement${staffNamesSummary}${offNote ? ` (${offNote})` : ''}`,
          lumpSumPaise
        );
      }

      const storedOfficialPaise = toSafePaise(off.totalOfficialPaise);
      if (storedOfficialPaise > dayOfficialPaise) {
        pushOfficialEntry(
          'Other Official',
          `Additional official expense${offNote ? ` (${offNote})` : ''}`,
          storedOfficialPaise - dayOfficialPaise
        );
      }
    }

    const pushPersonalEntry = (
      category: string,
      details: string,
      paise: number
    ) => {
      const cleanPaise = Math.max(0, Math.round(Number(paise) || 0));
      if (cleanPaise <= 0) return;
      const entry: LedgerExpenseEntry = {
        date: acc.entryDate,
        classification: 'Personal',
        category,
        details,
        staffCount: '-',
        staffCountNum: null,
        notes: persNote || '-',
        amountPaise: cleanPaise,
        amountRupees: toRupees(cleanPaise),
        paymentMode: 'N/A'
      };
      personalEntries.push(entry);
      allEntries.push(entry);
      dayPersonalPaise += cleanPaise;
      dayPersonalCount += 1;
      personalCategoryTotalsPaise[category] =
        (personalCategoryTotalsPaise[category] || 0) + cleanPaise;
    };

    if (pers) {
      if (Array.isArray(pers.customEntries)) {
        for (const item of pers.customEntries) {
          const catName = String(item?.categoryName || '').trim() || 'Personal Expense';
          pushPersonalEntry(
            catName,
            `${catName}${persNote ? ` (${persNote})` : ''}`,
            toSafePaise(item?.amountPaise)
          );
        }
      }
      pushPersonalEntry(
        'Transport',
        `Personal transport${persNote ? ` (${persNote})` : ''}`,
        toSafePaise(pers.transportPaise)
      );
      pushPersonalEntry(
        'Refreshment',
        `Personal refreshment${persNote ? ` (${persNote})` : ''}`,
        toSafePaise(pers.refreshmentPaise)
      );
      pushPersonalEntry(
        'Groceries / Vegetables / Milk',
        `Groceries, vegetables & milk${persNote ? ` (${persNote})` : ''}`,
        toSafePaise(pers.groceriesVegMilkPaise)
      );
      pushPersonalEntry(
        'Lunch / Dinner',
        `Lunch / dinner expenses${persNote ? ` (${persNote})` : ''}`,
        toSafePaise(pers.lunchDinnerPaise)
      );
      pushPersonalEntry(
        'Other Personal',
        `Other personal expense${persNote ? ` (${persNote})` : ''}`,
        toSafePaise(pers.otherPaise)
      );

      const storedPersonalPaise = toSafePaise(pers.totalPersonalPaise);
      if (storedPersonalPaise > dayPersonalPaise) {
        pushPersonalEntry(
          'Other Personal',
          `Additional personal expense${persNote ? ` (${persNote})` : ''}`,
          storedPersonalPaise - dayPersonalPaise
        );
      }
    }

    const combinedDayPaise = dayOfficialPaise + dayPersonalPaise;
    totalOfficialPaise += dayOfficialPaise;
    totalPersonalPaise += dayPersonalPaise;

    const noteParts: string[] = [];
    if (offNote) noteParts.push(`Official: ${offNote}`);
    if (persNote) noteParts.push(`Personal: ${persNote}`);

    daySummaries.push({
      date: acc.entryDate,
      officialCount: dayOfficialCount,
      personalCount: dayPersonalCount,
      staffAttendanceCount: Math.max(0, Math.round(Number(off?.staffAttendanceCount) || 0)),
      officialPaise: dayOfficialPaise,
      personalPaise: dayPersonalPaise,
      combinedPaise: combinedDayPaise,
      officialRupees: toRupees(dayOfficialPaise),
      personalRupees: toRupees(dayPersonalPaise),
      combinedRupees: toRupees(combinedDayPaise),
      notes: noteParts.join(' | ') || '-'
    });
  }

  const combinedTotalPaise = totalOfficialPaise + totalPersonalPaise;

  return {
    startDate,
    endDate,
    records,
    daySummaries,
    officialEntries,
    personalEntries,
    allEntries,
    officialCategoryTotalsPaise,
    personalCategoryTotalsPaise,
    totalStaffAttendanceCount,
    totalOfficialPaise,
    totalPersonalPaise,
    combinedTotalPaise,
    totalOfficialRupees: toRupees(totalOfficialPaise),
    totalPersonalRupees: toRupees(totalPersonalPaise),
    combinedTotalRupees: toRupees(combinedTotalPaise)
  };
}
