import { SqliteAccountsRepository } from '../repositories';
import { DailyAccountsRecord, AuditLogEntry, StaffMemberRecord } from '../types/database';
import { toPaise } from '../utils/money';
import {
  OfficialExpenseFormInput,
  PersonalExpenseFormInput
} from './adapters/financialAdapter';

export type OfficialExpenseFormData = OfficialExpenseFormInput;
export type PersonalExpenseFormData = PersonalExpenseFormInput;

const accountsListeners = new Set<() => void>();

function notifyAccountsListeners(): void {
  accountsListeners.forEach((fn) => fn());
}

export async function saveDailyAccounts(
  entryDate: string,
  official: OfficialExpenseFormData,
  personal: PersonalExpenseFormData,
  _editorEmail: string = 'local_owner',
  auditReason?: string,
  _idempotencyKeyOverride?: string
): Promise<DailyAccountsRecord> {
  const repo = new SqliteAccountsRepository();
  const hasIndividualEntries = Array.isArray(official.salaryEntries) && official.salaryEntries.length > 0;
  const staffSalaryPaise = hasIndividualEntries
    ? official.salaryEntries!.reduce((sum, entry) => sum + (Number(entry.amountPaise) || 0), 0)
    : toPaise(official.staffSalary);

  const hasOffCustom = Array.isArray(official.customEntries);
  const mappedOffCustom = hasOffCustom
    ? official.customEntries!.map((entry, idx) => ({
        id: String(entry.id || `off_custom_${idx + 1}`),
        categoryName: String(entry.categoryName || '').trim(),
        amountPaise: toPaise(entry.amount)
      }))
    : undefined;

  const hasPersCustom = Array.isArray(personal.customEntries);
  const mappedPersCustom = hasPersCustom
    ? personal.customEntries!.map((entry, idx) => ({
        id: String(entry.id || `pers_custom_${idx + 1}`),
        categoryName: String(entry.categoryName || '').trim(),
        amountPaise: toPaise(entry.amount)
      }))
    : undefined;

  const hasAttendanceEntries = Array.isArray(official.attendanceEntries);
  const resolvedAttendanceCount =
    hasAttendanceEntries && official.attendanceEntries!.length > 0
      ? official.attendanceEntries!.filter((entry) => entry.status === 'PRESENT').length
      : Math.max(0, Math.floor(official.staffAttendanceCount || 0));

  const saved = await repo.saveDailyAccounts({
    entryDate,
    official: {
      refreshmentPaise: hasOffCustom ? 0 : toPaise(official.refreshment ?? 0),
      transportPaise: hasOffCustom ? 0 : toPaise(official.transport ?? 0),
      sparesHOPaise: hasOffCustom ? 0 : toPaise(official.sparesHO ?? 0),
      ...(mappedOffCustom !== undefined ? { customEntries: mappedOffCustom } : {}),
      staffAttendanceCount: resolvedAttendanceCount,
      staffAttendanceExpensePaise: toPaise(official.staffAttendanceExpense),
      ...(hasAttendanceEntries ? { attendanceEntries: official.attendanceEntries } : {}),
      staffSalaryMode: hasIndividualEntries ? 'INDIVIDUAL' : 'COMBINED',
      staffSalaryPaise,
      salaryEntries: official.salaryEntries || [],
      notes: official.notes?.trim() || undefined
    },
    personal: {
      transportPaise: hasPersCustom ? 0 : toPaise(personal.transport ?? 0),
      refreshmentPaise: hasPersCustom ? 0 : toPaise(personal.refreshment ?? 0),
      groceriesVegMilkPaise: hasPersCustom ? 0 : toPaise(personal.groceriesVegMilk ?? 0),
      lunchDinnerPaise: hasPersCustom ? 0 : toPaise(personal.lunchDinner ?? 0),
      otherPaise: hasPersCustom ? 0 : toPaise(personal.other ?? 0),
      ...(mappedPersCustom !== undefined ? { customEntries: mappedPersCustom } : {}),
      notes: personal.notes?.trim() || undefined
    },
    auditReason: auditReason?.trim() || undefined
  });

  notifyAccountsListeners();
  return saved;
}

export function subscribeDailyAccountsForYear(
  calendarYear: number,
  callback: (records: DailyAccountsRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteAccountsRepository();
  let active = true;

  const refresh = () => {
    repo
      .listDailyAccountsForYear(calendarYear)
      .then((records) => {
        if (active) callback(records);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load daily accounts.'));
        }
      });
  };

  refresh();
  accountsListeners.add(refresh);

  return () => {
    active = false;
    accountsListeners.delete(refresh);
  };
}

export async function getDailyAccountForDate(entryDate: string): Promise<DailyAccountsRecord | null> {
  const repo = new SqliteAccountsRepository();
  return repo.getDailyAccountForDate(entryDate);
}

export async function getDailyAccountAuditLog(entryDate: string): Promise<AuditLogEntry[]> {
  const repo = new SqliteAccountsRepository();
  return repo.getAuditLogForDate(entryDate);
}

export async function fetchAccountsForDateRange(
  startDate: string,
  endDate: string
): Promise<DailyAccountsRecord[]> {
  const repo = new SqliteAccountsRepository();
  return repo.listDailyAccountsInRange(startDate, endDate);
}

export async function listSavedStaffMembers(): Promise<StaffMemberRecord[]> {
  try {
    const repo = new SqliteAccountsRepository();
    if (typeof repo.listStaffMembers === 'function') {
      return await repo.listStaffMembers();
    }
    return [];
  } catch {
    return [];
  }
}
