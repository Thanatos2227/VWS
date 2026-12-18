import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  canStepDateForward,
  canStepMonthForward,
  formatIsoDateToDayMonthLabel,
  formatIsoDateToDisplayDDMMYYYY,
  formatIsoMonthShortLabel,
  formatIsoMonthToDisplayMMYYYY,
  getKolkataDateString,
  shiftIsoDateByDays,
  shiftIsoDateByMonths,
  shiftYearMonthByMonths
} from '../../utils/kolkataDate';

export interface DateMonthArrowNavigatorProps {
  selectedDate: string;
  selectedMonth?: string;
  maxDate?: string;
  onSelectDate: (nextDate: string) => void;
  onSelectMonth?: (nextMonth: string) => void;
  activeScope?: 'all' | 'month' | 'day';
  onActivateScope?: (scope: 'all' | 'month' | 'day') => void;
  allButtonLabel?: string;
  dateFormatMode?: 'ddmmyyyy' | 'dd-mmm';
  variant?: 'light' | 'dark';
  testIdPrefix?: string;
}

export const DateMonthArrowNavigator: React.FC<DateMonthArrowNavigatorProps> = ({
  selectedDate,
  selectedMonth,
  maxDate,
  onSelectDate,
  onSelectMonth,
  activeScope,
  onActivateScope,
  allButtonLabel = 'All',
  dateFormatMode = 'ddmmyyyy',
  variant = 'light',
  testIdPrefix = 'arrow-nav'
}) => {
  const effectiveMaxDate = maxDate && /^\d{4}-\d{2}-\d{2}$/.test(maxDate)
    ? maxDate
    : getKolkataDateString();
  const safeSelectedDate = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)
    ? selectedDate
    : effectiveMaxDate;
  const effectiveSelectedMonth =
    selectedMonth && /^\d{4}-\d{2}$/.test(selectedMonth)
      ? selectedMonth
      : safeSelectedDate.slice(0, 7);
  const effectiveMaxMonth = effectiveMaxDate.slice(0, 7);

  const canNextDay = canStepDateForward(safeSelectedDate, effectiveMaxDate);
  const canNextMonth = canStepMonthForward(effectiveSelectedMonth, effectiveMaxMonth);

  const isDark = variant === 'dark';
  const monthActive = activeScope === 'month';
  const dayActive = activeScope === 'day';
  const allActive = activeScope === 'all';

  const handleStepMonth = (deltaMonths: number) => {
    if (onSelectMonth) {
      const nextMonth = shiftYearMonthByMonths(effectiveSelectedMonth, deltaMonths, {
        maxMonth: effectiveMaxMonth
      });
      onSelectMonth(nextMonth);
      return;
    }
    const nextDate = shiftIsoDateByMonths(safeSelectedDate, deltaMonths, {
      maxDate: effectiveMaxDate
    });
    onSelectDate(nextDate);
  };

  const handleStepDate = (deltaDays: number) => {
    const nextDate = shiftIsoDateByDays(safeSelectedDate, deltaDays, {
      maxDate: effectiveMaxDate
    });
    onSelectDate(nextDate);
  };

  const containerCls = isDark
    ? 'bg-slate-800 border border-slate-700 text-white'
    : 'bg-slate-50 border border-slate-200 text-slate-800';

  const activeRingCls = isDark
    ? 'ring-1 ring-sky-400 bg-slate-800/95 border-sky-400'
    : 'ring-1 ring-sky-500 bg-sky-50 border-sky-300 text-sky-900';

  const arrowBtnCls = isDark
    ? 'p-1.5 rounded-lg text-slate-200 hover:bg-slate-700 active:bg-slate-600 disabled:opacity-35 disabled:cursor-not-allowed transition-colors'
    : 'p-1.5 rounded-lg text-slate-600 hover:bg-slate-200/80 active:bg-slate-300 disabled:opacity-35 disabled:cursor-not-allowed transition-colors';

  const subLabelCls = isDark ? 'text-[10px] text-slate-400 font-bold uppercase' : 'text-[10px] text-slate-500 font-bold uppercase';

  return (
    <div
      data-testid={`${testIdPrefix}-controls`}
      className="flex flex-wrap items-center gap-2 min-w-0"
    >
      {activeScope !== undefined && onActivateScope && (
        <button
          type="button"
          data-testid={`${testIdPrefix}-all-button`}
          onClick={() => onActivateScope('all')}
          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-colors border whitespace-nowrap ${
            allActive
              ? isDark
                ? 'bg-sky-500 text-white border-sky-400'
                : 'bg-sky-600 text-white border-sky-600 shadow-2xs'
              : isDark
                ? 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
          }`}
        >
          {allButtonLabel}
        </button>
      )}

      <div
        className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-xl ${
          dayActive ? activeRingCls : containerCls
        }`}
      >
        <button
          type="button"
          data-testid={`${testIdPrefix}-prev-date`}
          aria-label="Previous date"
          title="Previous date"
          onClick={() => handleStepDate(-1)}
          className={arrowBtnCls}
        >
          <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>
        <button
          type="button"
          data-testid={`${testIdPrefix}-date-label`}
          onClick={() => onActivateScope?.('day')}
          disabled={!onActivateScope}
          className="px-1.5 py-0.5 text-center min-w-[74px] sm:min-w-[86px] rounded-md disabled:cursor-default"
        >
          <span className={`block leading-none ${subLabelCls}`}>Date</span>
          <span className="block text-[11px] sm:text-xs font-extrabold tabular-nums whitespace-nowrap">
            {dateFormatMode === 'dd-mmm'
              ? formatIsoDateToDayMonthLabel(safeSelectedDate)
              : formatIsoDateToDisplayDDMMYYYY(safeSelectedDate)}
          </span>
        </button>
        <button
          type="button"
          data-testid={`${testIdPrefix}-next-date`}
          aria-label="Next date"
          title="Next date"
          onClick={() => handleStepDate(1)}
          disabled={!canNextDay}
          className={arrowBtnCls}
        >
          <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>
      </div>

      <div
        className={`inline-flex items-center gap-1 px-1.5 py-1 rounded-xl ${
          monthActive ? activeRingCls : containerCls
        }`}
      >
        <button
          type="button"
          data-testid={`${testIdPrefix}-prev-month`}
          aria-label="Previous month"
          title="Previous month"
          onClick={() => handleStepMonth(-1)}
          className={arrowBtnCls}
        >
          <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>
        <button
          type="button"
          data-testid={`${testIdPrefix}-month-label`}
          onClick={() => onActivateScope?.('month')}
          disabled={!onActivateScope}
          className="px-1.5 py-0.5 text-center min-w-[74px] sm:min-w-[86px] rounded-md disabled:cursor-default"
        >
          <span className={`block leading-none ${subLabelCls}`}>Month</span>
          <span className="block text-[11px] sm:text-xs font-extrabold tabular-nums whitespace-nowrap">
            {dateFormatMode === 'dd-mmm'
              ? formatIsoMonthShortLabel(effectiveSelectedMonth)
              : `${formatIsoMonthShortLabel(effectiveSelectedMonth)} (${formatIsoMonthToDisplayMMYYYY(effectiveSelectedMonth)})`}
          </span>
        </button>
        <button
          type="button"
          data-testid={`${testIdPrefix}-next-month`}
          aria-label="Next month"
          title="Next month"
          onClick={() => handleStepMonth(1)}
          disabled={!canNextMonth}
          className={arrowBtnCls}
        >
          <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>
      </div>
    </div>
  );
};
