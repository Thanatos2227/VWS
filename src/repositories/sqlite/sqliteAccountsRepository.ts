import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { SqliteDatabaseError, type SqliteDriver, type SqliteTransactionContext } from '../../db/types';
import type {
  AttendanceStatus,
  AuditLogEntry,
  CustomExpenseEntry,
  DailyAccountsRecord,
  SalaryEntry,
  StaffDailyAttendanceEntry,
  StaffMemberRecord,
  StaffType
} from '../../types/database';
import { normalizeStaffName } from '../../utils/staffAttendance';
import type { AccountsRepository, SaveDailyAccountsInput } from '../interfaces';

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_SAFE_PAISE = 10_000_000_000;

interface AccountsRow {
  entry_date: string;
  calendar_year: number;
  official_refreshment_paise: number;
  official_transport_paise: number;
  official_spares_ho_paise: number;
  official_custom_entries_json?: string;
  official_custom_total_paise?: number;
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
  personal_custom_entries_json?: string;
  personal_custom_total_paise?: number;
  personal_notes: string | null;
  total_personal_paise: number;
  daily_grand_total_paise: number;
  revisions_count: number;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

interface StaffAttendanceRow {
  attendance_id: string;
  entry_date: string;
  staff_id: string;
  staff_name_snapshot: string;
  staff_type: StaffType;
  attendance_status: AttendanceStatus;
}

interface StaffMemberDbRow {
  staff_id: string;
  staff_name: string;
  staff_type: StaffType;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function sanitizeAttendanceEntriesInput(
  entries: SaveDailyAccountsInput['official']['attendanceEntries'],
  entryDate: string
): Array<{
  attendanceId?: string;
  staffId?: string;
  staffName: string;
  normalizedName: string;
  staffType: StaffType;
  status: AttendanceStatus;
}> {
  if (!Array.isArray(entries)) return [];
  const seenNames = new Set<string>();
  return entries.map((entry, idx) => {
    const staffName = String(entry?.staffName || '').trim().replace(/\s+/g, ' ');
    if (!staffName) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Staff name cannot be empty in attendance row #${idx + 1}.`
      );
    }
    const staffType: StaffType =
      entry?.staffType === 'TEMPORARY'
        ? 'TEMPORARY'
        : entry?.staffType === 'PERMANENT'
          ? 'PERMANENT'
          : (() => {
              throw new SqliteDatabaseError(
                'SQLITE_VALIDATION_FAILED',
                `Invalid staff type for "${staffName}" on ${entryDate}.`
              );
            })();
    const status: AttendanceStatus =
      entry?.status === 'PRESENT'
        ? 'PRESENT'
        : entry?.status === 'ABSENT'
          ? 'ABSENT'
          : (() => {
              throw new SqliteDatabaseError(
                'SQLITE_VALIDATION_FAILED',
                `Please mark Present or Absent for "${staffName}" on ${entryDate}.`
              );
            })();
    const normalizedName = normalizeStaffName(staffName);
    if (seenNames.has(normalizedName)) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Duplicate attendance entry detected for "${staffName}" on ${entryDate}.`
      );
    }
    seenNames.add(normalizedName);
    return {
      attendanceId: entry?.attendanceId ? String(entry.attendanceId).trim() : undefined,
      staffId: entry?.staffId ? String(entry.staffId).trim() : undefined,
      staffName,
      normalizedName,
      staffType,
      status
    };
  });
}

function parseCustomEntriesJson(raw: unknown): CustomExpenseEntry[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === 'object')
      .map((item, idx) => ({
        id: String((item as { id?: unknown }).id || `cust_${idx + 1}`),
        categoryName: String((item as { categoryName?: unknown }).categoryName || '').trim(),
        amountPaise: Math.max(0, Math.round(Number((item as { amountPaise?: unknown }).amountPaise ?? 0)))
      }));
  } catch {
    return [];
  }
}

function sanitizeCustomEntriesInput(
  entries: Array<{ id?: string; categoryName?: string; amountPaise?: number }> | undefined,
  sectionLabel: 'Official' | 'Personal'
): CustomExpenseEntry[] {
  if (!Array.isArray(entries)) return [];
  return entries.map((item, idx) => {
    const categoryName = String(item?.categoryName || '').trim();
    if (!categoryName) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `${sectionLabel} expense category name cannot be empty (row ${idx + 1}).`
      );
    }
    const amountPaise = assertPaise(item?.amountPaise, `${sectionLabel.toLowerCase()}.customEntries[${idx}].amountPaise`);
    return {
      id: String(item?.id || `${sectionLabel.toLowerCase()}_${idx + 1}`),
      categoryName,
      amountPaise
    };
  });
}

function assertPaise(val: unknown, field: string): number {
  const num = Number(val ?? 0);
  if (!Number.isSafeInteger(num) || num < 0 || num > MAX_SAFE_PAISE) {
    throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', `Invalid paise value for ${field}.`);
  }
  return num;
}

function mapRowToAccounts(
  row: AccountsRow,
  attendanceEntries: StaffDailyAttendanceEntry[] = []
): DailyAccountsRecord {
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

  const officialCustomEntries = parseCustomEntriesJson(row.official_custom_entries_json);
  const personalCustomEntries = parseCustomEntriesJson(row.personal_custom_entries_json);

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
      customEntries: officialCustomEntries,
      customTotalPaise: Number(row.official_custom_total_paise ?? 0),
      staffAttendanceCount: row.staff_attendance_count,
      staffAttendanceExpensePaise: row.staff_attendance_expense_paise,
      ...(attendanceEntries.length > 0 ? { attendanceEntries } : {}),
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
      customEntries: personalCustomEntries,
      customTotalPaise: Number(row.personal_custom_total_paise ?? 0),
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

    const cleanOffCustom = sanitizeCustomEntriesInput(input.official.customEntries, 'Official');
    const offCustomTotal = cleanOffCustom.reduce((sum, item) => sum + item.amountPaise, 0);
    const hasOffCustomField = Array.isArray(input.official.customEntries);
    const offRef = hasOffCustomField ? 0 : assertPaise(input.official.refreshmentPaise, 'official.refreshmentPaise');
    const offTrans = hasOffCustomField ? 0 : assertPaise(input.official.transportPaise, 'official.transportPaise');
    const offSpares = hasOffCustomField ? 0 : assertPaise(input.official.sparesHOPaise, 'official.sparesHOPaise');
    const attCount = Number(input.official.staffAttendanceCount ?? 0);
    if (!Number.isSafeInteger(attCount) || attCount < 0) {
      throw new SqliteDatabaseError('SQLITE_VALIDATION_FAILED', 'Invalid staffAttendanceCount.');
    }
    const hasAttendanceEntries = Array.isArray(input.official.attendanceEntries);
    const cleanAttendance = sanitizeAttendanceEntriesInput(
      input.official.attendanceEntries,
      entryDate
    );
    const effectiveAttCount =
      hasAttendanceEntries && cleanAttendance.length > 0
        ? cleanAttendance.filter((e) => e.status === 'PRESENT').length
        : attCount;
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

    const cleanPersCustom = sanitizeCustomEntriesInput(input.personal.customEntries, 'Personal');
    const persCustomTotal = cleanPersCustom.reduce((sum, item) => sum + item.amountPaise, 0);
    const hasPersCustomField = Array.isArray(input.personal.customEntries);
    const persTrans = hasPersCustomField ? 0 : assertPaise(input.personal.transportPaise, 'personal.transportPaise');
    const persRef = hasPersCustomField ? 0 : assertPaise(input.personal.refreshmentPaise, 'personal.refreshmentPaise');
    const persGroc = hasPersCustomField ? 0 : assertPaise(input.personal.groceriesVegMilkPaise, 'personal.groceriesVegMilkPaise');
    const persLunch = hasPersCustomField ? 0 : assertPaise(input.personal.lunchDinnerPaise, 'personal.lunchDinnerPaise');
    const persOther = hasPersCustomField ? 0 : assertPaise(input.personal.otherPaise, 'personal.otherPaise');

    const totalOfficial = offRef + offTrans + offSpares + offCustomTotal + attExp + offSalary;
    const totalPersonal = persTrans + persRef + persGroc + persLunch + persOther + persCustomTotal;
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
            official_spares_ho_paise, official_custom_entries_json, official_custom_total_paise,
            staff_attendance_count, staff_attendance_expense_paise,
            staff_salary_mode, staff_salary_paise, salary_entries_json, official_notes,
            total_official_paise, personal_transport_paise, personal_refreshment_paise,
            personal_groceries_veg_milk_paise, personal_lunch_dinner_paise, personal_other_paise,
            personal_custom_entries_json, personal_custom_total_paise,
            personal_notes, total_personal_paise, daily_grand_total_paise, revisions_count,
            is_deleted, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?);`,
          [
            entryDate,
            calendarYear,
            offRef,
            offTrans,
            offSpares,
            JSON.stringify(cleanOffCustom),
            offCustomTotal,
            effectiveAttCount,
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
            JSON.stringify(cleanPersCustom),
            persCustomTotal,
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
            official_spares_ho_paise = ?, official_custom_entries_json = ?, official_custom_total_paise = ?,
            staff_attendance_count = ?, staff_attendance_expense_paise = ?,
            staff_salary_mode = ?, staff_salary_paise = ?, salary_entries_json = ?, official_notes = ?,
            total_official_paise = ?, personal_transport_paise = ?, personal_refreshment_paise = ?,
            personal_groceries_veg_milk_paise = ?, personal_lunch_dinner_paise = ?, personal_other_paise = ?,
            personal_custom_entries_json = ?, personal_custom_total_paise = ?,
            personal_notes = ?, total_personal_paise = ?, daily_grand_total_paise = ?,
            revisions_count = ?, updated_at = ?
          WHERE entry_date = ?;`,
          [
            calendarYear,
            offRef,
            offTrans,
            offSpares,
            JSON.stringify(cleanOffCustom),
            offCustomTotal,
            effectiveAttCount,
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
            JSON.stringify(cleanPersCustom),
            persCustomTotal,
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

      if (hasAttendanceEntries) {
        await tx.run('DELETE FROM staff_daily_attendance WHERE entry_date = ?;', [entryDate]);
        for (let idx = 0; idx < cleanAttendance.length; idx++) {
          const item = cleanAttendance[idx];
          const existingMember = await tx.query<{ staff_id: string; staff_name: string }>(
            'SELECT staff_id, staff_name FROM staff_members WHERE normalized_name = ? AND staff_type = ?;',
            [item.normalizedName, item.staffType]
          );
          let resolvedStaffId: string;
          if (existingMember.length > 0) {
            resolvedStaffId = existingMember[0].staff_id;
            await tx.run(
              'UPDATE staff_members SET staff_name = ?, is_active = 1, updated_at = ? WHERE staff_id = ?;',
              [item.staffName, nowIso, resolvedStaffId]
            );
          } else {
            resolvedStaffId = `staff_${item.staffType === 'TEMPORARY' ? 'temp' : 'perm'}_${Date.now().toString(36)}_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`;
            await tx.run(
              `INSERT INTO staff_members (
                staff_id, staff_name, normalized_name, staff_type, is_active, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 1, ?, ?);`,
              [resolvedStaffId, item.staffName, item.normalizedName, item.staffType, nowIso, nowIso]
            );
          }

          const attendanceId = `att_${entryDate.replace(/-/g, '')}_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`;
          await tx.run(
            `INSERT INTO staff_daily_attendance (
              attendance_id, entry_date, staff_id, staff_name_snapshot, staff_type,
              attendance_status, normalized_name, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            [
              attendanceId,
              entryDate,
              resolvedStaffId,
              item.staffName,
              item.staffType,
              item.status,
              item.normalizedName,
              nowIso,
              nowIso
            ]
          );
        }
      }

      const fresh = await tx.query<AccountsRow>('SELECT * FROM accounts_daily WHERE entry_date = ?;', [entryDate]);
      const freshAttendance = await this.fetchAttendanceByDateMap(tx, [entryDate]);
      return mapRowToAccounts(fresh[0], freshAttendance.get(entryDate) || []);
    });
  }

  private async fetchAttendanceByDateMap(
    executor: SqliteTransactionContext,
    entryDates: string[]
  ): Promise<Map<string, StaffDailyAttendanceEntry[]>> {
    const result = new Map<string, StaffDailyAttendanceEntry[]>();
    if (entryDates.length === 0) return result;
    const placeholders = entryDates.map(() => '?').join(', ');
    const rows = await executor.query<StaffAttendanceRow>(
      `SELECT attendance_id, entry_date, staff_id, staff_name_snapshot, staff_type, attendance_status
       FROM staff_daily_attendance
       WHERE entry_date IN (${placeholders})
       ORDER BY staff_type ASC, created_at ASC, attendance_id ASC;`,
      entryDates
    );
    for (const r of rows) {
      const list = result.get(r.entry_date) || [];
      list.push({
        attendanceId: r.attendance_id,
        staffId: r.staff_id,
        staffName: r.staff_name_snapshot,
        staffType: r.staff_type,
        status: r.attendance_status
      });
      result.set(r.entry_date, list);
    }
    return result;
  }

  async getDailyAccountForDate(entryDate: string): Promise<DailyAccountsRecord | null> {
    const driver = this.getDriverFn();
    const rows = await driver.query<AccountsRow>(
      'SELECT * FROM accounts_daily WHERE entry_date = ? AND is_deleted = 0;',
      [entryDate]
    );
    if (rows.length === 0) return null;
    const attendanceMap = await this.fetchAttendanceByDateMap(driver, [entryDate]);
    return mapRowToAccounts(rows[0], attendanceMap.get(entryDate) || []);
  }

  async listDailyAccountsForYear(calendarYear: number): Promise<DailyAccountsRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<AccountsRow>(
      'SELECT * FROM accounts_daily WHERE calendar_year = ? AND is_deleted = 0 ORDER BY entry_date DESC;',
      [calendarYear]
    );
    const attendanceMap = await this.fetchAttendanceByDateMap(
      driver,
      rows.map((r) => r.entry_date)
    );
    return rows.map((row) => mapRowToAccounts(row, attendanceMap.get(row.entry_date) || []));
  }

  async listDailyAccountsInRange(startDate: string, endDate: string): Promise<DailyAccountsRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<AccountsRow>(
      'SELECT * FROM accounts_daily WHERE entry_date >= ? AND entry_date <= ? AND is_deleted = 0 ORDER BY entry_date ASC;',
      [startDate, endDate]
    );
    const attendanceMap = await this.fetchAttendanceByDateMap(
      driver,
      rows.map((r) => r.entry_date)
    );
    return rows.map((row) => mapRowToAccounts(row, attendanceMap.get(row.entry_date) || []));
  }

  async listStaffMembers(): Promise<StaffMemberRecord[]> {
    const driver = this.getDriverFn();
    const rows = await driver.query<StaffMemberDbRow>(
      `SELECT staff_id, staff_name, staff_type, is_active, created_at, updated_at
       FROM staff_members
       WHERE is_active = 1
       ORDER BY staff_type ASC, staff_name ASC;`
    );
    return rows.map((r) => ({
      staffId: r.staff_id,
      staffName: r.staff_name,
      staffType: r.staff_type,
      isActive: r.is_active === 1,
      createdAt: new Date(r.created_at),
      updatedAt: new Date(r.updated_at)
    }));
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
