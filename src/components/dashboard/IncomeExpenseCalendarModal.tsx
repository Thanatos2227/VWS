import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { DailyAccountsRecord, SiteRecord } from '../../types/database';
import { formatIndianRupees, toRupees } from '../../utils/money';

export interface CalendarDayCellData {
  day: number;
  isoDate: string;
  incomePaise: number;
  expensePaise: number;
  officialExpensePaise: number;
  personalExpensePaise: number;
  incomeRupees: number;
  expenseRupees: number;
}

export interface MonthlyCalendarData {
  year: number;
  month: number;
  monthLabel: string;
  monthPrefix: string;
  daysInMonth: number;
  firstWeekday: number;
  cells: Array<CalendarDayCellData | null>;
  totalIncomePaise: number;
  totalOfficialExpensePaise: number;
  totalPersonalExpensePaise: number;
  totalExpensePaise: number;
  balancePaise: number;
  totalIncomeRupees: number;
  totalExpenseRupees: number;
  balanceRupees: number;
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
] as const;

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function formatCalendarCellRupees(amountInRupees: number): string {
  if (!Number.isFinite(amountInRupees)) return '₹0';
  const hasFraction = Math.round((amountInRupees - Math.trunc(amountInRupees)) * 100) !== 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2
  }).format(amountInRupees);
}

function resolveOfficialDayPaise(acc: DailyAccountsRecord): number {
  const off = acc.official;
  if (!off) return 0;
  if (typeof off.totalOfficialPaise === 'number' && Number.isFinite(off.totalOfficialPaise)) {
    return Math.round(off.totalOfficialPaise);
  }
  const entries = Array.isArray(off.salaryEntries)
    ? off.salaryEntries.filter((e) => (Number(e.amountPaise) || 0) > 0)
    : [];
  const entriesSumPaise = entries.reduce((sum, e) => sum + Math.round(Number(e.amountPaise) || 0), 0);
  const lumpSumPaise = Math.round(Number(off.staffSalaryPaise) || 0);
  const salaryPaise = entries.length > 0 && (lumpSumPaise === 0 || entriesSumPaise === lumpSumPaise)
    ? entriesSumPaise
    : lumpSumPaise;

  return (
    Math.round(Number(off.refreshmentPaise) || 0) +
    Math.round(Number(off.transportPaise) || 0) +
    Math.round(Number(off.sparesHOPaise) || 0) +
    Math.round(Number(off.staffAttendanceExpensePaise) || 0) +
    salaryPaise
  );
}

function resolvePersonalDayPaise(acc: DailyAccountsRecord): number {
  const pers = acc.personal;
  if (!pers) return 0;
  if (typeof pers.totalPersonalPaise === 'number' && Number.isFinite(pers.totalPersonalPaise)) {
    return Math.round(pers.totalPersonalPaise);
  }
  return (
    Math.round(Number(pers.transportPaise) || 0) +
    Math.round(Number(pers.refreshmentPaise) || 0) +
    Math.round(Number(pers.groceriesVegMilkPaise) || 0) +
    Math.round(Number(pers.lunchDinnerPaise) || 0) +
    Math.round(Number(pers.otherPaise) || 0)
  );
}

export function buildMonthlyCalendarData(params: {
  year: number;
  month: number;
  sites: SiteRecord[];
  accounts: DailyAccountsRecord[];
}): MonthlyCalendarData {
  const year = Math.trunc(params.year);
  const month = Math.min(12, Math.max(1, Math.trunc(params.month)));
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const monthLabel = `${MONTH_NAMES[month - 1]} ${year}`;

  // Deduplicate active, non-superseded, non-deleted site records by stable record chain
  const activeSitesMap = new Map<string, SiteRecord>();
  for (const site of params.sites) {
    if (!site || site.isDeleted || !site.isLatestValidVersion || site.status === 'SUPERSEDED') {
      continue;
    }
    const stableId = site.originalRecordId || site.id;
    const prev = activeSitesMap.get(stableId);
    if (!prev || (site.version || 0) >= (prev.version || 0)) {
      activeSitesMap.set(stableId, site);
    }
  }

  const incomeByDate = new Map<string, number>();
  for (const site of activeSitesMap.values()) {
    if (!site.workDate || !site.workDate.startsWith(monthPrefix)) continue;
    const prev = incomeByDate.get(site.workDate) || 0;
    incomeByDate.set(site.workDate, prev + Math.round(Number(site.finalValuePaise) || 0));
  }

  // Deduplicate non-deleted daily account records by entryDate (latest revision wins)
  const activeAccountsMap = new Map<string, DailyAccountsRecord>();
  for (const acc of params.accounts) {
    if (!acc || acc.isDeleted) continue;
    const prev = activeAccountsMap.get(acc.entryDate);
    if (!prev || (acc.revisionsCount || 0) >= (prev.revisionsCount || 0)) {
      activeAccountsMap.set(acc.entryDate, acc);
    }
  }

  const officialByDate = new Map<string, number>();
  const personalByDate = new Map<string, number>();
  for (const acc of activeAccountsMap.values()) {
    if (!acc.entryDate || !acc.entryDate.startsWith(monthPrefix)) continue;
    officialByDate.set(acc.entryDate, resolveOfficialDayPaise(acc));
    personalByDate.set(acc.entryDate, resolvePersonalDayPaise(acc));
  }

  const cells: Array<CalendarDayCellData | null> = [];
  for (let i = 0; i < firstWeekday; i++) {
    cells.push(null);
  }

  let totalIncomePaise = 0;
  let totalOfficialExpensePaise = 0;
  let totalPersonalExpensePaise = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const isoDate = `${monthPrefix}-${String(day).padStart(2, '0')}`;
    const incomePaise = incomeByDate.get(isoDate) || 0;
    const officialExpensePaise = officialByDate.get(isoDate) || 0;
    const personalExpensePaise = personalByDate.get(isoDate) || 0;
    const expensePaise = officialExpensePaise + personalExpensePaise;

    totalIncomePaise += incomePaise;
    totalOfficialExpensePaise += officialExpensePaise;
    totalPersonalExpensePaise += personalExpensePaise;

    cells.push({
      day,
      isoDate,
      incomePaise,
      expensePaise,
      officialExpensePaise,
      personalExpensePaise,
      incomeRupees: toRupees(incomePaise),
      expenseRupees: toRupees(expensePaise)
    });
  }

  while (cells.length % 7 !== 0) {
    cells.push(null);
  }

  const totalExpensePaise = totalOfficialExpensePaise + totalPersonalExpensePaise;
  const balancePaise = totalIncomePaise - totalExpensePaise;

  return {
    year,
    month,
    monthLabel,
    monthPrefix,
    daysInMonth,
    firstWeekday,
    cells,
    totalIncomePaise,
    totalOfficialExpensePaise,
    totalPersonalExpensePaise,
    totalExpensePaise,
    balancePaise,
    totalIncomeRupees: toRupees(totalIncomePaise),
    totalExpenseRupees: toRupees(totalExpensePaise),
    balanceRupees: toRupees(balancePaise)
  };
}

interface IncomeExpenseCalendarModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialYear: number;
  initialMonth: number;
  sites: SiteRecord[];
  accounts: DailyAccountsRecord[];
  onFetchAccountsForRange?: (startDate: string, endDate: string) => Promise<DailyAccountsRecord[]>;
}

export const IncomeExpenseCalendarModal: React.FC<IncomeExpenseCalendarModalProps> = ({
  isOpen,
  onClose,
  initialYear,
  initialMonth,
  sites,
  accounts,
  onFetchAccountsForRange
}) => {
  const [viewYear, setViewYear] = useState<number>(initialYear);
  const [viewMonth, setViewMonth] = useState<number>(initialMonth);
  const [fetchedMonthAccounts, setFetchedMonthAccounts] = useState<Record<string, DailyAccountsRecord[]>>({});

  useEffect(() => {
    if (isOpen) {
      setViewYear(initialYear);
      setViewMonth(initialMonth);
    }
  }, [isOpen, initialYear, initialMonth]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const monthKey = `${viewYear}-${String(viewMonth).padStart(2, '0')}`;

  useEffect(() => {
    if (!isOpen || !onFetchAccountsForRange) return;
    let cancelled = false;
    const lastDay = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate();
    const startDate = `${monthKey}-01`;
    const endDate = `${monthKey}-${String(lastDay).padStart(2, '0')}`;

    onFetchAccountsForRange(startDate, endDate)
      .then((records) => {
        if (!cancelled) {
          setFetchedMonthAccounts((prev) => ({
            ...prev,
            [monthKey]: records
          }));
        }
      })
      .catch(() => {
        // Retain available in-memory accounts if range query fails
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, monthKey, viewYear, viewMonth, onFetchAccountsForRange]);

  const activeAccountsForCalendar = useMemo(() => {
    const queried = fetchedMonthAccounts[monthKey];
    if (!queried) return accounts;
    const merged = new Map<string, DailyAccountsRecord>();
    for (const acc of accounts) {
      merged.set(acc.entryDate, acc);
    }
    for (const acc of queried) {
      merged.set(acc.entryDate, acc);
    }
    return Array.from(merged.values());
  }, [accounts, fetchedMonthAccounts, monthKey]);

  const calendarData = useMemo(
    () =>
      buildMonthlyCalendarData({
        year: viewYear,
        month: viewMonth,
        sites,
        accounts: activeAccountsForCalendar
      }),
    [viewYear, viewMonth, sites, activeAccountsForCalendar]
  );

  if (!isOpen) return null;

  const handlePrevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Income & Expense Calendar"
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto"
    >
      <div className="bg-slate-50 rounded-2xl sm:rounded-3xl w-full max-w-3xl max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-3.5 py-3 sm:px-5 sm:py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <Calendar className="w-4 h-4" />
            </div>
            <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
              {calendarData.monthLabel}
            </h2>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handlePrevMonth}
              aria-label="Previous month"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleNextMonth}
              aria-label="Next month"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close calendar"
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors ml-1"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-2.5 sm:p-4 overflow-y-auto flex-1 space-y-2">
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5 text-center">
            {WEEKDAY_LABELS.map((dayName) => (
              <div
                key={dayName}
                className="py-1.5 text-[10px] sm:text-xs font-bold uppercase tracking-wider text-slate-500"
              >
                {dayName}
              </div>
            ))}
          </div>

          <div
            data-testid="calendar-month-grid"
            className="grid grid-cols-7 gap-1 sm:gap-1.5"
          >
            {calendarData.cells.map((cell, idx) => {
              if (!cell) {
                return (
                  <div
                    key={`empty-${idx}`}
                    aria-hidden="true"
                    className="min-h-[54px] sm:min-h-[72px] rounded-lg bg-slate-100/60 border border-slate-200/50"
                  />
                );
              }

              return (
                <div
                  key={cell.isoDate}
                  data-testid={`calendar-day-${cell.isoDate}`}
                  className="min-h-[54px] sm:min-h-[72px] rounded-lg bg-white border border-slate-200 p-1 sm:p-1.5 flex flex-col justify-between min-w-0"
                >
                  <span className="text-[11px] sm:text-xs font-bold text-slate-800 leading-none">
                    {cell.day}
                  </span>

                  <div className="space-y-0.5 text-right min-w-0">
                    {cell.incomePaise > 0 && (
                      <div
                        data-testid={`calendar-income-${cell.isoDate}`}
                        className="text-[9px] sm:text-[11px] font-bold text-emerald-600 leading-tight truncate tabular-nums"
                      >
                        {formatCalendarCellRupees(cell.incomeRupees)}
                      </div>
                    )}
                    {cell.expensePaise > 0 && (
                      <div
                        data-testid={`calendar-expense-${cell.isoDate}`}
                        className="text-[9px] sm:text-[11px] font-bold text-red-600 leading-tight truncate tabular-nums"
                      >
                        {formatCalendarCellRupees(cell.expenseRupees)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div
          data-testid="calendar-monthly-summary"
          className="px-3 py-3 sm:px-5 sm:py-3.5 bg-white border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-2 shrink-0"
        >
          <div className="px-3 py-2 rounded-xl bg-emerald-50/70 border border-emerald-200 flex items-center justify-between sm:block">
            <div className="text-[10px] sm:text-xs font-bold text-emerald-900">Total Income</div>
            <div
              data-testid="calendar-total-income"
              className="text-sm sm:text-base font-black text-emerald-700 tabular-nums"
            >
              {formatIndianRupees(calendarData.totalIncomeRupees)}
            </div>
          </div>

          <div className="px-3 py-2 rounded-xl bg-red-50/70 border border-red-200 flex items-center justify-between sm:block">
            <div className="text-[10px] sm:text-xs font-bold text-red-900">Total Expense</div>
            <div
              data-testid="calendar-total-expense"
              className="text-sm sm:text-base font-black text-red-700 tabular-nums"
            >
              {formatIndianRupees(calendarData.totalExpenseRupees)}
            </div>
          </div>

          <div className="px-3 py-2 rounded-xl bg-sky-50/80 border border-sky-200 flex items-center justify-between sm:block">
            <div className="text-[10px] sm:text-xs font-bold text-sky-900">Balance</div>
            <div
              data-testid="calendar-total-balance"
              className={`text-sm sm:text-base font-black tabular-nums ${
                calendarData.balancePaise < 0 ? 'text-red-700' : 'text-sky-700'
              }`}
            >
              {formatIndianRupees(calendarData.balanceRupees)}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
