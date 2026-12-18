import type { AttendanceStatus, StaffDailyAttendanceEntry, StaffType } from '../types/database';

export interface StaffAttendanceFormRow {
  rowId: string;
  staffId?: string;
  staffName: string;
  staffType: StaffType;
  status: AttendanceStatus | null;
}

export interface StaffAttendanceGroupSummary {
  total: number;
  present: number;
  absent: number;
}

export interface StaffAttendanceSummaryBreakdown {
  permanent: StaffAttendanceGroupSummary;
  temporary: StaffAttendanceGroupSummary;
  overall: StaffAttendanceGroupSummary;
}

export function normalizeStaffName(name: string): string {
  return String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function calculateStaffAttendanceSummary(
  rows: ReadonlyArray<{
    staffType: StaffType;
    status: AttendanceStatus | null;
  }>
): StaffAttendanceSummaryBreakdown {
  const permanent: StaffAttendanceGroupSummary = { total: 0, present: 0, absent: 0 };
  const temporary: StaffAttendanceGroupSummary = { total: 0, present: 0, absent: 0 };

  for (const row of rows) {
    const bucket = row.staffType === 'TEMPORARY' ? temporary : permanent;
    bucket.total += 1;
    if (row.status === 'PRESENT') {
      bucket.present += 1;
    } else if (row.status === 'ABSENT') {
      bucket.absent += 1;
    }
  }

  return {
    permanent,
    temporary,
    overall: {
      total: permanent.total + temporary.total,
      present: permanent.present + temporary.present,
      absent: permanent.absent + temporary.absent
    }
  };
}

export function mapSavedAttendanceToFormRows(
  entries: StaffDailyAttendanceEntry[] | undefined,
  createRowId: (prefix: string) => string
): StaffAttendanceFormRow[] {
  if (!Array.isArray(entries) || entries.length === 0) {
    return [];
  }
  return entries.map((entry) => ({
    rowId: entry.attendanceId || createRowId(entry.staffType === 'TEMPORARY' ? 'temp' : 'perm'),
    staffId: entry.staffId,
    staffName: entry.staffName || '',
    staffType: entry.staffType === 'TEMPORARY' ? 'TEMPORARY' : 'PERMANENT',
    status: entry.status === 'PRESENT' || entry.status === 'ABSENT' ? entry.status : null
  }));
}
