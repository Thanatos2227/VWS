import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver } from '../../db/types';
import type { AuditLogEntry, DailyAccountsRecord, SalaryEntry } from '../../types/database';
import type { AccountsRepository, SaveDailyAccountsInput } from '../interfaces';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SAFE_PAISE = 10_000_000_000;

interface AccountsRow {
  entry_date: string;
  calendar_year: number;
  official_refreshment_paise: number;
  official_transport_paise: number;
  official_spares_ho_paise: number;
  staff_attendance_count: number;
  staff_attendance_expense_paise: number;
  staff_salary_mode: 'COMBINED' | 'INDIVIDUAL';
  staff_salary_paise: number;
  salary_entries_json: string;
  official_notes: string | null;
  total_official_paise: number;
  personal_transport_paise: number;
  personal_refreshment_paise: number;
  personal_groceries_veg_milk_paise: number;
  personal_lunch_dinner_paise: number;
  personal_other_paise: number;
  personal_notes: string | null;
  total_personal_paise: number;
  daily_grand_total_paise: number;
  revisions_count: number;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

function assertPaise(val: unknown, field: string): number {
  const num = Number(val ?? 0);
  if (!Number.isSafeInteger(num) || num < 0 || num > MAX_SAFE_PAISE) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', `Invalid paise value for ${field}.`);
  }
  return num;
}

function mapRowToAccounts(row: AccountsRow): DailyAccountsRecord {
  const rawEntries = JSON.parse(row.salary_entries_json) as Array<{
    id?: string;
    staffName?: string;
    amountPaise: number;
    notes?: string;
  }>;
  const salaryEntries: SalaryEntry[] = rawEntries.map((item) => ({
    type: row.staff_salary_mode === 'INDIVIDUAL' ? 'INDIVIDUAL' : 'COMBINED_LUMP_SUM',
    staffName: item.staffName,
    amountPaise: item.amountPaise,
    notes: item.notes
  }));

  return {
    id: row.entry_date,
    entryDate: row.entry_date,
    date: row.entry_date,
    year: row.calendar_year,
    calendarYear: row.calendar_year,
    official: {
      refreshmentPaise: row.official_refreshment_paise,
      transportPaise: row.official_transport_paise,
      sparesHOPaise: row.official_spares_ho_paise,
      staffAttendanceCount: row.staff_attendance_count,
      staffAttendanceExpensePaise: row.staff_attendance_expense_paise,
      staffSalaryPaise: row.staff_salary_paise,
      salaryEntries,
      notes: row.official_notes || '',
      totalOfficialPaise: row.total_official_paise
    },
    personal: {
      transportPaise: row.personal_transport_paise,
      refreshmentPaise: row.personal_refreshment_paise,
      groceriesVegMilkPaise: row.personal_groceries_veg_milk_paise,
      lunchDinnerPaise: row.personal_lunch_dinner_paise,
      otherPaise: row.personal_other_paise,
      notes: row.personal_notes || '',
      totalPersonalPaise: row.total_personal_paise
    },
    dailyGrandTotalPaise: row.daily_grand_total_paise,
    revisionsCount: row.revisions_count,
    isDeleted: row.is_deleted === 1,
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
    createdBy: 'local_owner'
  };
}

export class SqliteAccountsRepository implements AccountsRepository {
  private readonly getDriverFn: () => SqliteDriver;

  constructor(driverOverride?: SqliteDriver) {
    this.getDriverFn = driverOverride ? () => driverOverride : getActiveSqliteDriver;
  }

  async saveDailyAccounts(input: SaveDailyAccountsInput): Promise<DailyAccountsRecord> {
    const driver = this.getDriverFn();
    const entryDate = String(input.entryDate || '').trim();
    if (!ISO_DATE_REGEX.test(entryDate)) {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Valid entryDate (YYYY-MM-DD) is required.');
    }
    const calendarYear = parseInt(entryDate.slice(0, 4), 10);

    const offRef = assertPaise(input.official.refreshmentPaise, 'official.refreshmentPaise');
    const offTrans = assertPaise(input.official.transportPaise, 'official.transportPaise');
    const offSpares = assertPaise(input.official.sparesHOPaise, 'official.sparesHOPaise');
    const attCount = Number(input.official.staffAttendanceCount ?? 0);
    if (!Number.isSafeInteger(attCount) || attCount < 0) {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Invalid staffAttendanceCount.');
    }
    const attExp = assertPaise(input.official.staffAttendanceExpensePaise, 'official.staffAttendanceExpensePaise');
    const salaryMode = input.official.staffSalaryMode;
    if (salaryMode !== 'COMBINED' && salaryMode !== 'INDIVIDUAL') {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Invalid staffSalaryMode.');
    }

    const cleanEntries = Array.isArray(input.official.salaryEntries)
      ? input.official.salaryEntries.map((entry, idx) => ({
          id: String(entry.id || `sal_${idx + 1}`),
          staffName: String(entry.staffName || `Staff ${idx + 1}`).trim(),
          amountPaise: assertPaise(entry.amountPaise, `salaryEntries[${idx}].amountPaise`),
          notes: entry.notes?.trim() || undefined
        }))
      : [];

    let offSalary = assertPaise(input.official.staffSalaryPaise, 'official.staffSalaryPaise');
    if (salaryMode === 'INDIVIDUAL' && cleanEntries.length > 0) {
      const seenNames = new Set<string>();
      let entrySum = 0;
      for (const item of cleanEntries) {
        const norm = item.staffName.toLowerCase().replace(/\s+/g, ' ');
        if (seenNames.has(norm)) {
          throw new SqliteDatabaseError(
            'SQLITE_VALIDATION_FAILED',
            `Duplicate salary entry detected for "${item.staffName}" on ${entryDate}.`
          );
        }
        seenNames.add(norm);
        entrySum += item.amountPaise;
      }
      if (entrySum !== offSalary) {
        throw new SqliteDatabaseError(
          'SQLITE_VALIDATION_FAILED',
          'Individual salary entries sum must match official.staffSalaryPaise.'
        );
      }
    }

    const persTrans = assertPaise(input.personal.transportPaise, 'personal.transportPaise');
    const persRef = assertPaise(input.personal.refreshmentPaise, 'personal.refreshmentPaise');
    const persGroc = assertPaise(input.personal.groceriesVegMilkPaise, 'personal.groceriesVegMilkPaise');
    const persLunch = assertPaise(input.personal.lunchDinnerPaise, 'personal.lunchDinnerPaise');
    const persOther = assertPaise(input.personal.otherPaise, 'personal.otherPaise');

    const totalOfficial = offRef + offTrans + offSpares + attExp + offSalary;
    const totalPersonal = persTrans + persRef + persGroc + persLunch + persOther;
    const dailyGrandTotal = totalOfficial + totalPersonal;
    const nowIso = new Date().toISOString();

    return driver.transaction(async (tx) => {
      const existingRows = await tx.query<AccountsRow>(
        'SELECT * FROM accounts_daily WHERE entry_date = ?;',
        [entryDate]
      );

      if (existingRows.length === 0) {
        await tx.run(
          `INSERT INTO accounts_daily (
            entry_date, calendar_year, official_refreshment_paise, official_transport_paise,
            official_spares_ho_paise, staff_attendance_count, staff_attendance_expense_paise,
            staff_salary_mode, staff_salary_paise, salary_entries_json, official_notes,
            total_official_paise, personal_transport_paise, personal_refreshment_paise,
            personal_groceries_veg_milk_paise, personal_lunch_dinner_paise, personal_other_paise,
            personal_notes, total_personal_paise, daily_grand_total_paise, revisions_count,
            is_deleted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?);`,
          [
            entryDate,
            calendarYear,
            offRef,
            offTrans,
            offSpares,
            attCount,
            attExp,
            salaryMode,
            offSalary,
            JSON.stringify(cleanEntries),
            input.official.notes?.trim() || null,
            totalOfficial,
            persTrans,
            persRef,
            persGroc,
            persLunch,
            persOther,
            input.personal.notes?.trim() || null,
            totalPersonal,
            dailyGrandTotal,
            nowIso,
            nowIso
          ]
        );
      } else {
        const prev = existingRows[0];
        const nextRev = prev.revisions_count + 1;
        const revisionId = `rev_${entryDate.replace(/-/g, '')}_${nextRev}`;

        await tx.run(
          `UPDATE accounts_daily SET
            calendar_year = ?, official_refreshment_paise = ?, official_transport_paise = ?,
            official_spares_ho_paise = ?, staff_attendance_count = ?, staff_attendance_expense_paise = ?,
            staff_salary_mode = ?, staff_salary_paise = ?, salary_entries_json = ?, official_notes = ?,
            total_official_paise = ?, personal_transport_paise = ?, personal_refreshment_paise = ?,
            personal_groceries_veg_milk_paise = ?, personal_lunch_dinner_paise = ?, personal_other_paise = ?,
            personal_notes = ?, total_personal_paise = ?, daily_grand_total_paise = ?,
            revisions_count = ?, updated_at = ?
          WHERE entry_date = ?;`,
          [
            calendarYear,
            offRef,
            offTrans,
            offSpares,
            attCount,
            attExp,
            salaryMode,
            offSalary,
            JSON.stringify(cleanEntries),
            input.official.notes?.trim() || null,
            totalOfficial,
            persTrans,
            persRef,
            persGroc,
            persLunch,
            persOther,
            input.personal.notes?.trim() || null,
            totalPersonal,
            dailyGrandTotal,
            nextRev,
            nowIso,
            entryDate
          ]
        );

        await tx.run(
          `INSERT INTO accounts_audit_log (
            revision_id, entry_date, revision_number, previous_totals_json, new_totals_json, reason, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?);`,
          [
            revisionId,
            entryDate,
            nextRev,
            JSON.stringify({
              officialPaise: prev.total_official_paise,
              personalPaise: prev.total_personal_paise,
              grandTotalPaise: prev.daily_grand_total_paise
            }),
            JSON.stringify({
              officialPaise: totalOfficial,
              personalPaise: totalPersonal,
              grandTotalPaise: dailyGrandTotal
            }),
            input.auditReason?.trim() || 'Daily accounts updated locally',
            nowIso
          ]
        );
      }

      const fresh = await tx.query<AccountsRow>('SELECT * FROM accounts_daily WHERE entry_date = ?;', [entryDate]);
      return mapRowToAccounts(fresh[0]);
    });
  }

  async getDailyAccountForDate(entryDate: string): Promise<DailyAccountsRecord | null> {
    const driver = this.getDriverFn();
    const rows = await driver.query<AccountsRow>(
      'SELECT * FROM accounts_daily WHERE entry_date = ? AND is_deleted = 0;',
      [entryDate]
    );
    return rows.length > 0 ? mapRowToAccounts(rows[0]) : null;
  }

  async listDailyAccountsForYear(calendarYear: number): Promise<DailyAccountsRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<AccountsRow>(
      'SELECT * FROM accounts_daily WHERE calendar_year = ? AND is_deleted = 0 ORDER BY entry_date DESC;',
      [calendarYear]
    );
    return rows.map(mapRowToAccounts);
  }

  async listDailyAccountsInRange(startDate: string, endDate: string): Promise<DailyAccountsRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<AccountsRow>(
      'SELECT * FROM accounts_daily WHERE entry_date >= ? AND entry_date <= ? AND is_deleted = 0 ORDER BY entry_date ASC;',
      [startDate, endDate]
    );
    return rows.map(mapRowToAccounts);
  }

  async getAuditLogForDate(entryDate: string): Promise<AuditLogEntry[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<{
      revision_id: string;
      entry_date: string;
      previous_totals_json: string;
      new_totals_json: string;
      reason: string;
      created_at: string;
    }>(
      'SELECT revision_id, entry_date, previous_totals_json, new_totals_json, reason, created_at FROM accounts_audit_log WHERE entry_date = ? ORDER BY revision_number DESC;',
      [entryDate]
    );

    return rows.map((r) => ({
      revisionId: r.revision_id,
      entryDate: r.entry_date,
      timestamp: new Date(r.created_at),
      modifiedBy: 'local_owner',
      previousTotals: JSON.parse(r.previous_totals_json),
      newTotals: JSON.parse(r.new_totals_json),
      reason: r.reason
    }));
  }
}
