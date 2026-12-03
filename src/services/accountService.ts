import { SqliteAccountsRepository } from '../repositories';
import { DailyAccountsRecord, AuditLogEntry } from '../types/database';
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

  const saved = await repo.saveDailyAccounts({
    entryDate,
    official: {
      refreshmentPaise: toPaise(official.refreshment),
      transportPaise: toPaise(official.transport),
      sparesHOPaise: toPaise(official.sparesHO),
      staffAttendanceCount: Math.max(0, Math.floor(official.staffAttendanceCount || 0)),
      staffAttendanceExpensePaise: toPaise(official.staffAttendanceExpense),
      staffSalaryMode: hasIndividualEntries ? 'INDIVIDUAL' : 'COMBINED',
      staffSalaryPaise,
      salaryEntries: official.salaryEntries || [],
      notes: official.notes?.trim() || undefined
    },
    personal: {
      transportPaise: toPaise(personal.transport),
      refreshmentPaise: toPaise(personal.refreshment),
      groceriesVegMilkPaise: toPaise(personal.groceriesVegMilk),
      lunchDinnerPaise: toPaise(personal.lunchDinner),
      otherPaise: toPaise(personal.other),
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
