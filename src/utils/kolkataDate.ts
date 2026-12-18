const KOLKATA_TIMEZONE = 'Asia/Kolkata';

/**
 * Returns local calendar date string (`YYYY-MM-DD`) in `Asia/Kolkata` regardless of device UTC offset.
 */
export function getKolkataDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: KOLKATA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function getKolkataYear(date: Date = new Date()): number {
  return parseInt(getKolkataDateString(date).slice(0, 4), 10);
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) {
    throw new Error(`Invalid YYYY-MM-DD date string: "${isoDate}"`);
  }
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days);
  return new Date(utc).toISOString().slice(0, 10);
}

export function addDaysIsoTimestamp(baseDate: Date, days: number): string {
  return new Date(baseDate.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

function isValidCalendarYmd(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
  );
}

/**
 * Formats an internal `YYYY-MM-DD` (or `YYYY/MM/DD`) date string to `DD/MM/YYYY` for UI display.
 */
export function formatIsoDateToDisplayDDMMYYYY(rawDate: string): string {
  const trimmed = String(rawDate || '').trim();
  const ymd = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(trimmed);
  if (ymd) {
    return `${ymd[3]}/${ymd[2]}/${ymd[1]}`;
  }
  const dmy = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(trimmed);
  if (dmy) {
    return `${dmy[1]}/${dmy[2]}/${dmy[3]}`;
  }
  return trimmed;
}

/**
 * Formats an internal `YYYY-MM-DD` date string to concise `DD MMM` (e.g. `10 Dec`).
 */
export function formatIsoDateToDayMonthLabel(rawDate: string): string {
  const trimmed = String(rawDate || '').trim();
  const ymd = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(trimmed);
  if (ymd) {
    const monthEntry = CALENDAR_MONTH_OPTIONS.find((m) => m.value === ymd[2]);
    return `${Number(ymd[3])} ${monthEntry ? monthEntry.shortLabel : ymd[2]}`;
  }
  return formatIsoDateToDisplayDDMMYYYY(rawDate);
}

/**
 * Formats an internal `YYYY-MM-DD` (or `YYYY/MM/DD`) date string to `DD-MM-YYYY` for export filenames.
 */
export function formatIsoDateToFileSlugDDMMYYYY(rawDate: string): string {
  return formatIsoDateToDisplayDDMMYYYY(rawDate).replace(/\//g, '-');
}

/**
 * Parses either `DD/MM/YYYY` or `YYYY-MM-DD` (`YYYY/MM/DD`) into canonical `YYYY-MM-DD`, or null if invalid.
 */
export function parseDisplayDateToIso(rawInput: string): string | null {
  const trimmed = String(rawInput || '').trim();
  const dmy = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(trimmed);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    return isValidCalendarYmd(year, month, day)
      ? `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      : null;
  }
  const ymd = /^(\d{4})[-/](\d{2})[-/](\d{2})$/.exec(trimmed);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    return isValidCalendarYmd(year, month, day)
      ? `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      : null;
  }
  return null;
}

/**
 * Returns `{ startIso, endIso }` for a `YYYY-MM` month string, respecting leap years cleanly.
 */
export function getMonthRangeIso(yearMonth: string): { startIso: string; endIso: string } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
  return {
    startIso: `${prefix}-01`,
    endIso: `${prefix}-${String(lastDay).padStart(2, '0')}`
  };
}

export const CALENDAR_MONTH_OPTIONS = [
  { value: '01', month: 1, shortLabel: 'Jan', label: '01 - Jan' },
  { value: '02', month: 2, shortLabel: 'Feb', label: '02 - Feb' },
  { value: '03', month: 3, shortLabel: 'Mar', label: '03 - Mar' },
  { value: '04', month: 4, shortLabel: 'Apr', label: '04 - Apr' },
  { value: '05', month: 5, shortLabel: 'May', label: '05 - May' },
  { value: '06', month: 6, shortLabel: 'Jun', label: '06 - Jun' },
  { value: '07', month: 7, shortLabel: 'Jul', label: '07 - Jul' },
  { value: '08', month: 8, shortLabel: 'Aug', label: '08 - Aug' },
  { value: '09', month: 9, shortLabel: 'Sep', label: '09 - Sep' },
  { value: '10', month: 10, shortLabel: 'Oct', label: '10 - Oct' },
  { value: '11', month: 11, shortLabel: 'Nov', label: '11 - Nov' },
  { value: '12', month: 12, shortLabel: 'Dec', label: '12 - Dec' }
] as const;

/**
 * Returns the exact number of days in the given calendar year and 1-based month, respecting leap years.
 */
export function getDaysInCalendarMonth(year: number, month: number): number {
  const safeYear = Math.trunc(year);
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(month)));
  if (!Number.isFinite(safeYear) || safeYear < 1900 || safeYear > 2200) {
    return 31;
  }
  return new Date(Date.UTC(safeYear, safeMonth, 0)).getUTCDate();
}

/**
 * Splits a canonical `YYYY-MM-DD` date string into numeric `{ day, month, year }` parts.
 */
export function splitIsoDateParts(isoDate: string): { day: number; month: number; year: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').trim());
  if (match) {
    return {
      year: Number(match[1]),
      month: Math.min(12, Math.max(1, Number(match[2]))),
      day: Math.min(31, Math.max(1, Number(match[3])))
    };
  }
  const fallback = getKolkataDateString();
  return {
    year: Number(fallback.slice(0, 4)),
    month: Number(fallback.slice(5, 7)),
    day: Number(fallback.slice(8, 10))
  };
}

/**
 * Builds canonical `YYYY-MM-DD` from `(year, month, day)`, clamping day to the target month/leap-year length.
 */
export function buildIsoDateFromParts(year: number, month: number, day: number): string {
  const safeYear = Math.min(2100, Math.max(2000, Math.trunc(year)));
  const safeMonth = Math.min(12, Math.max(1, Math.trunc(month)));
  const maxDay = getDaysInCalendarMonth(safeYear, safeMonth);
  const safeDay = Math.min(maxDay, Math.max(1, Math.trunc(day)));
  return `${String(safeYear).padStart(4, '0')}-${String(safeMonth).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}`;
}

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
] as const;

/**
 * Formats `YYYY-MM` (or `YYYY-MM-DD`) to `MM/YYYY` for DD/MM/YYYY-consistent month displays.
 */
export function formatIsoMonthToDisplayMMYYYY(rawMonthOrIso: string): string {
  const match = /^(\d{4})[-/](\d{2})/.exec(String(rawMonthOrIso || '').trim());
  if (!match) return String(rawMonthOrIso || '').trim();
  return `${match[2]}/${match[1]}`;
}

/**
 * Formats `YYYY-MM` (or `YYYY-MM-DD`) to short readable `MMM YYYY` label (e.g. `Dec 2026`).
 */
export function formatIsoMonthShortLabel(rawMonthOrIso: string): string {
  const match = /^(\d{4})[-/](\d{2})/.exec(String(rawMonthOrIso || '').trim());
  if (!match) return String(rawMonthOrIso || '').trim();
  const monthIdx = Number(match[2]) - 1;
  const monthName = SHORT_MONTH_NAMES[monthIdx] || match[2];
  return `${monthName} ${match[1]}`;
}

function clampIsoDateToRange(
  isoDate: string,
  options?: { minDate?: string; maxDate?: string }
): string {
  let result = isoDate;
  if (options?.minDate && /^\d{4}-\d{2}-\d{2}$/.test(options.minDate) && result < options.minDate) {
    result = options.minDate;
  }
  if (options?.maxDate && /^\d{4}-\d{2}-\d{2}$/.test(options.maxDate) && result > options.maxDate) {
    result = options.maxDate;
  }
  return result;
}

/**
 * Shifts a `YYYY-MM-DD` date by `deltaDays` across month/year/leap-year boundaries without timezone shifts.
 */
export function shiftIsoDateByDays(
  isoDate: string,
  deltaDays: number,
  options?: { minDate?: string; maxDate?: string }
): string {
  const safeBase = /^\d{4}-\d{2}-\d{2}$/.test(isoDate.trim())
    ? isoDate.trim()
    : getKolkataDateString();
  const shifted = addDaysToIsoDate(safeBase, Math.trunc(deltaDays));
  const year = Number(shifted.slice(0, 4));
  if (year < 2000) return clampIsoDateToRange('2000-01-01', options);
  if (year > 2100) return clampIsoDateToRange('2100-12-31', options);
  return clampIsoDateToRange(shifted, options);
}

/**
 * Shifts a `YYYY-MM-DD` date by `deltaMonths` across Dec/Jan year boundaries, clamping day to month length (and leap years).
 */
export function shiftIsoDateByMonths(
  isoDate: string,
  deltaMonths: number,
  options?: { minDate?: string; maxDate?: string }
): string {
  const { year, month, day } = splitIsoDateParts(isoDate);
  const zeroBased = year * 12 + (month - 1) + Math.trunc(deltaMonths);
  const targetYear = Math.floor(zeroBased / 12);
  const targetMonth = ((zeroBased % 12) + 12) % 12 + 1;
  const built = buildIsoDateFromParts(targetYear, targetMonth, day);
  return clampIsoDateToRange(built, options);
}

/**
 * Shifts a `YYYY-MM` month key by `deltaMonths` across Dec/Jan year boundaries.
 */
export function shiftYearMonthByMonths(
  yearMonth: string,
  deltaMonths: number,
  options?: { minMonth?: string; maxMonth?: string }
): string {
  const valid = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || '').trim());
  const baseYear = valid ? Number(valid[1]) : getKolkataYear();
  const baseMonth = valid ? Number(valid[2]) : Number(getKolkataDateString().slice(5, 7));
  const zeroBased = baseYear * 12 + (baseMonth - 1) + Math.trunc(deltaMonths);
  const targetYear = Math.min(2100, Math.max(2000, Math.floor(zeroBased / 12)));
  const targetMonth = ((zeroBased % 12) + 12) % 12 + 1;
  let result = `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}`;
  if (options?.minMonth && /^\d{4}-\d{2}$/.test(options.minMonth) && result < options.minMonth) {
    result = options.minMonth;
  }
  if (options?.maxMonth && /^\d{4}-\d{2}$/.test(options.maxMonth) && result > options.maxMonth) {
    result = options.maxMonth;
  }
  return result;
}

export function canStepDateForward(isoDate: string, maxDate: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate) || !/^\d{4}-\d{2}-\d{2}$/.test(maxDate)) {
    return true;
  }
  return isoDate < maxDate;
}

export function getLocalCalendarDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function canStepMonthForward(yearMonth: string, maxMonth: string): boolean {
  if (!/^\d{4}-\d{2}$/.test(yearMonth) || !/^\d{4}-\d{2}$/.test(maxMonth)) {
    return true;
  }
  return yearMonth < maxMonth;
}
