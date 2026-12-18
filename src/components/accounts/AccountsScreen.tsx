
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  DailyAccountsRecord,
  BusinessBrandingConfig,
  AuditLogEntry,
  InvoicePaymentRecord,
  StaffDailyAttendanceEntry
} from '../../types/database';
import {
  OfficialExpenseFormData,
  PersonalExpenseFormData,
  getDailyAccountAuditLog,
  getDailyAccountForDate,
  saveDailyAccounts
} from '../../services/accountService';
import {
  formatIsoDateToDisplayDDMMYYYY,
  formatIsoMonthShortLabel,
  formatIsoMonthToDisplayMMYYYY,
  getKolkataDateString
} from '../../utils/kolkataDate';
import { DateMonthArrowNavigator } from '../common/DateMonthArrowNavigator';
import {
  generateOperationIdempotencyKey
} from '../../utils/idempotency';
import { toPaise, toRupees, formatIndianRupees, checkFinancialWarningCeilings } from '../../utils/money';
import {
  type CustomExpenseFormRow,
  resolveOfficialFormRows,
  resolvePersonalFormRows
} from '../../utils/expenseCategories';
import { deduplicatePaymentHistory } from '../../utils/dashboardAnalytics';
import {
  Wallet,
  Calendar,
  Save,
  Wrench,
  ShoppingBag,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Plus,
  Trash2,
  History,
  X
} from 'lucide-react';

interface AccountsScreenProps {
  selectedYear: number;
  accounts: DailyAccountsRecord[];
  paymentHistory?: InvoicePaymentRecord[];
  branding?: BusinessBrandingConfig;
  initialSelectedDate?: string;
  onYearChange?: (year: number) => void;
}

export const AccountsScreen: React.FC<AccountsScreenProps> = ({
  selectedYear,
  accounts,
  paymentHistory = [],
  initialSelectedDate,
  onYearChange
}) => {
  const todayIst = getKolkataDateString();
  const [selectedDate, setSelectedDate] = useState<string>(
    initialSelectedDate || todayIst
  );
  const [auditModalDate, setAuditModalDate] = useState<string | null>(null);
  const [auditEntries, setAuditEntries] = useState<AuditLogEntry[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);

  const [viewMode, setViewMode] = useState<'daily-entry' | 'consolidated'>('daily-entry');

  const [officialCustomEntries, setOfficialCustomEntries] = useState<CustomExpenseFormRow[]>([]);
  const [preservedHistoricalAttendance, setPreservedHistoricalAttendance] = useState<{
    count: number;
    expensePaise: number;
    entries?: StaffDailyAttendanceEntry[];
  }>({ count: 0, expensePaise: 0 });
  const [preservedHistoricalSalary, setPreservedHistoricalSalary] = useState<{
    mode: 'COMBINED' | 'INDIVIDUAL';
    salaryPaise: number;
    entries: Array<{ id: string; staffName: string; amountPaise: number; notes?: string }>;
  }>({ mode: 'COMBINED', salaryPaise: 0, entries: [] });
  const [offNotes, setOffNotes] = useState<string>('');

  const [personalCustomEntries, setPersonalCustomEntries] = useState<CustomExpenseFormRow[]>([]);
  const [persNotes, setPersNotes] = useState<string>('');

  const [saving, setSaving] = useState<boolean>(false);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const pendingIdempotencyKeyRef = useRef<string | null>(null);
  const errorBannerRef = useRef<HTMLDivElement | null>(null);
  const saveConfirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const expenseRowSeqRef = useRef<number>(0);
  const lastLoadedDateRef = useRef<string | null>(null);
  const skipNextSameDateReloadRef = useRef<boolean>(false);

  const nextExpenseRowId = (prefix: 'off' | 'pers') => {
    expenseRowSeqRef.current += 1;
    return `${prefix}_${Date.now().toString(36)}_${expenseRowSeqRef.current}`;
  };

  const applyLoadedRecordToForm = (existing: DailyAccountsRecord | null | undefined) => {
    if (existing) {
      setOfficialCustomEntries(resolveOfficialFormRows(existing.official));
      setPreservedHistoricalAttendance({
        count: Math.max(0, Math.round(Number(existing.official.staffAttendanceCount) || 0)),
        expensePaise: Math.max(0, Math.round(Number(existing.official.staffAttendanceExpensePaise) || 0)),
        ...(Array.isArray(existing.official.attendanceEntries) && existing.official.attendanceEntries.length > 0
          ? { entries: existing.official.attendanceEntries }
          : {})
      });
      setPreservedHistoricalSalary({
        mode:
          Array.isArray(existing.official.salaryEntries) &&
          existing.official.salaryEntries.length > 0
            ? 'INDIVIDUAL'
            : 'COMBINED',
        salaryPaise: Math.max(0, Math.round(Number(existing.official.staffSalaryPaise) || 0)),
        entries: Array.isArray(existing.official.salaryEntries)
          ? existing.official.salaryEntries.map((entry, idx) => ({
              id: `sal_${idx + 1}`,
              staffName: entry.staffName || '',
              amountPaise: Math.max(0, Math.round(Number(entry.amountPaise) || 0)),
              ...(entry.notes ? { notes: entry.notes } : {})
            }))
          : []
      });
      setOffNotes(existing.official.notes || '');

      setPersonalCustomEntries(resolvePersonalFormRows(existing.personal));
      setPersNotes(existing.personal.notes || '');
    } else {
      setOfficialCustomEntries([]);
      setPreservedHistoricalAttendance({ count: 0, expensePaise: 0 });
      setPreservedHistoricalSalary({ mode: 'COMBINED', salaryPaise: 0, entries: [] });
      setOffNotes('');

      setPersonalCustomEntries([]);
      setPersNotes('');
    }
  };

  useEffect(() => {
    let active = true;
    const existing = accounts.find((a) => a.entryDate === selectedDate);
    const isDateChanged = lastLoadedDateRef.current !== selectedDate;
    lastLoadedDateRef.current = selectedDate;

    if (isDateChanged) {
      if (saveConfirmTimerRef.current) {
        clearTimeout(saveConfirmTimerRef.current);
        saveConfirmTimerRef.current = null;
      }
      skipNextSameDateReloadRef.current = false;
      applyLoadedRecordToForm(existing);
      setSavedSignature(null);
      setSuccessMessage(null);
      setErrorMessage(null);
      setWarningMessage(null);
      pendingIdempotencyKeyRef.current = null;
    } else if (skipNextSameDateReloadRef.current) {
      skipNextSameDateReloadRef.current = false;
    } else {
      applyLoadedRecordToForm(existing);
    }

    if (!existing && isDateChanged && /^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
      getDailyAccountForDate(selectedDate)
        .then((fetched) => {
          if (active && fetched && fetched.entryDate === selectedDate) {
            applyLoadedRecordToForm(fetched);
          }
        })
        .catch(() => {
          // Safe fallback when running in mock-prop environment without initialized SQLite
        });
    }

    return () => {
      active = false;
    };
  }, [selectedDate, accounts]);

  useEffect(() => {
    return () => {
      if (saveConfirmTimerRef.current) {
        clearTimeout(saveConfirmTimerRef.current);
        saveConfirmTimerRef.current = null;
      }
    };
  }, []);

  const handleSelectDateWithYearSync = (nextDate: string) => {
    setSelectedDate(nextDate);
    const nextYear = Number(nextDate.slice(0, 4));
    if (onYearChange && Number.isInteger(nextYear) && nextYear >= 2000 && nextYear <= 2100 && nextYear !== selectedYear) {
      onYearChange(nextYear);
    }
  };

  const offCustomPaise = officialCustomEntries.reduce((sum, item) => {
    const amt = Number(item.amount);
    return Number.isFinite(amt) && amt > 0 ? sum + toPaise(amt) : sum;
  }, 0);
  const numOffCustom = toRupees(offCustomPaise);

  const preservedSalaryPaise =
    preservedHistoricalSalary.salaryPaise > 0
      ? preservedHistoricalSalary.salaryPaise
      : preservedHistoricalSalary.entries.reduce((sum, item) => sum + (Number(item.amountPaise) || 0), 0);

  const dailyOfficialTotal = toRupees(
    offCustomPaise +
      preservedHistoricalAttendance.expensePaise +
      preservedSalaryPaise
  );

  const persCustomPaise = personalCustomEntries.reduce((sum, item) => {
    const amt = Number(item.amount);
    return Number.isFinite(amt) && amt > 0 ? sum + toPaise(amt) : sum;
  }, 0);
  const dailyPersonalTotal = toRupees(persCustomPaise);
  const dailyGrandTotal = toRupees(toPaise(dailyOfficialTotal) + persCustomPaise);

  const handleAddOfficialEntry = () => {
    setOfficialCustomEntries((prev) => [
      ...prev,
      { id: nextExpenseRowId('off'), categoryName: '', amount: '' }
    ]);
  };

  const handleUpdateOfficialEntry = (
    index: number,
    field: 'categoryName' | 'amount',
    value: string
  ) => {
    setOfficialCustomEntries((prev) =>
      prev.map((row, i) => {
        if (i !== index) return row;
        if (field === 'categoryName') {
          return { ...row, categoryName: value };
        }
        return { ...row, amount: value === '' ? '' : Number(value) };
      })
    );
  };

  const handleRemoveOfficialEntry = (index: number) => {
    setOfficialCustomEntries((prev) => prev.filter((_, i) => i !== index));
  };

  const handleAddPersonalEntry = () => {
    setPersonalCustomEntries((prev) => [
      ...prev,
      { id: nextExpenseRowId('pers'), categoryName: '', amount: '' }
    ]);
  };

  const handleUpdatePersonalEntry = (
    index: number,
    field: 'categoryName' | 'amount',
    value: string
  ) => {
    setPersonalCustomEntries((prev) =>
      prev.map((row, i) => {
        if (i !== index) return row;
        if (field === 'categoryName') {
          return { ...row, categoryName: value };
        }
        return { ...row, amount: value === '' ? '' : Number(value) };
      })
    );
  };

  const handleRemovePersonalEntry = (index: number) => {
    setPersonalCustomEntries((prev) => prev.filter((_, i) => i !== index));
  };

  const currentAccountsSignature = JSON.stringify({
    selectedDate,
    officialCustomEntries,
    offNotes,
    personalCustomEntries,
    persNotes
  });
  const isSavedUnchanged = Boolean(savedSignature && savedSignature === currentAccountsSignature);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || isSavedUnchanged) return;
    setErrorMessage(null);
    setSuccessMessage(null);
    setWarningMessage(null);

    if (!selectedDate) {
      setErrorMessage('Please select an entry date.');
      return;
    }

    for (let i = 0; i < officialCustomEntries.length; i++) {
      const row = officialCustomEntries[i];
      if (!row.categoryName.trim()) {
        setErrorMessage(`Please enter a category name for Official expense row #${i + 1}.`);
        return;
      }
      const amt = Number(row.amount);
      if (row.amount === '' || !Number.isFinite(amt) || amt < 0) {
        setErrorMessage(`Please enter a valid non-negative amount for Official "${row.categoryName.trim()}".`);
        return;
      }
    }

    for (let i = 0; i < personalCustomEntries.length; i++) {
      const row = personalCustomEntries[i];
      if (!row.categoryName.trim()) {
        setErrorMessage(`Please enter a category name for Personal expense row #${i + 1}.`);
        return;
      }
      const amt = Number(row.amount);
      if (row.amount === '' || !Number.isFinite(amt) || amt < 0) {
        setErrorMessage(`Please enter a valid non-negative amount for Personal "${row.categoryName.trim()}".`);
        return;
      }
    }

    const warnings = checkFinancialWarningCeilings({ dailyTotal: dailyGrandTotal });
    if (warnings.length > 0 && !warningMessage) {
      setWarningMessage(warnings.join(' '));
      return;
    }

    setSaving(true);
    try {
      if (!pendingIdempotencyKeyRef.current) {
        pendingIdempotencyKeyRef.current = generateOperationIdempotencyKey(
          'ACCOUNTS',
          selectedDate.replace(/-/g, '')
        );
      }

      const mappedSalaryEntries =
        preservedHistoricalSalary.mode === 'INDIVIDUAL' && preservedHistoricalSalary.entries.length > 0
          ? preservedHistoricalSalary.entries
          : undefined;

      const officialData: OfficialExpenseFormData = {
        refreshment: 0,
        transport: 0,
        sparesHO: 0,
        customEntries: officialCustomEntries.map((row) => ({
          id: row.id,
          categoryName: row.categoryName.trim(),
          amount: Number(row.amount) || 0
        })),
        staffAttendanceCount: preservedHistoricalAttendance.count,
        staffAttendanceExpense: toRupees(preservedHistoricalAttendance.expensePaise),
        ...(preservedHistoricalAttendance.entries
          ? { attendanceEntries: preservedHistoricalAttendance.entries }
          : {}),
        staffSalary: toRupees(preservedSalaryPaise),
        salaryEntries: mappedSalaryEntries,
        notes: offNotes
      };

      const personalData: PersonalExpenseFormData = {
        transport: 0,
        refreshment: 0,
        groceriesVegMilk: 0,
        lunchDinner: 0,
        other: 0,
        customEntries: personalCustomEntries.map((row) => ({
          id: row.id,
          categoryName: row.categoryName.trim(),
          amount: Number(row.amount) || 0
        })),
        notes: persNotes
      };

      void numOffCustom;

      skipNextSameDateReloadRef.current = true;
      await saveDailyAccounts(
        selectedDate,
        officialData,
        personalData,
        'local_owner',
        'Updated daily accounts',
        pendingIdempotencyKeyRef.current
      );

      pendingIdempotencyKeyRef.current = null;
      setSavedSignature(currentAccountsSignature);
      if (saveConfirmTimerRef.current) {
        clearTimeout(saveConfirmTimerRef.current);
        saveConfirmTimerRef.current = null;
      }
      setSuccessMessage('Saved successfully');
      saveConfirmTimerRef.current = setTimeout(() => {
        saveConfirmTimerRef.current = null;
        setSuccessMessage(null);
        setSavedSignature(null);
      }, 2000);
    } catch (err: unknown) {
      skipNextSameDateReloadRef.current = false;
      const msg = err instanceof Error ? err.message : 'Unexpected error while saving daily accounts.';
      setErrorMessage(msg);
      errorBannerRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (initialSelectedDate) {
      setSelectedDate(initialSelectedDate);
      setViewMode('daily-entry');
    }
  }, [initialSelectedDate]);

  const consolidatedSummary = useMemo(() => {
    let offTotal = 0;
    let persTotal = 0;
    const byMonth = new Map<
      string,
      {
        month: string;
        daysCount: number;
        officialPaise: number;
        personalPaise: number;
      }
    >();

    accounts.forEach((a) => {
      offTotal += a.official.totalOfficialPaise;
      persTotal += a.personal.totalPersonalPaise;

      const monthKey = a.entryDate.slice(0, 7);
      const prev = byMonth.get(monthKey) || {
        month: monthKey,
        daysCount: 0,
        officialPaise: 0,
        personalPaise: 0
      };
      prev.daysCount += 1;
      prev.officialPaise += a.official.totalOfficialPaise;
      prev.personalPaise += a.personal.totalPersonalPaise;
      byMonth.set(monthKey, prev);
    });

    const monthlyRows = Array.from(byMonth.values()).sort((a, b) => b.month.localeCompare(a.month));

    return {
      officialRupees: toRupees(offTotal),
      personalRupees: toRupees(persTotal),
      monthlyRows
    };
  }, [accounts]);

  const handleOpenAuditLog = async (entryDate: string) => {
    setAuditModalDate(entryDate);
    setLoadingAudit(true);
    try {
      const entries = await getDailyAccountAuditLog(entryDate);
      setAuditEntries(entries);
    } catch {
      setAuditEntries([]);
    } finally {
      setLoadingAudit(false);
    }
  };

  const renderExpenseRows = (
    kind: 'official' | 'personal',
    rows: CustomExpenseFormRow[],
    focusBorderClass: string,
    onUpdate: (index: number, field: 'categoryName' | 'amount', value: string) => void,
    onRemove: (index: number) => void
  ) => {
    const labelPrefix = kind === 'official' ? 'Official' : 'Personal';
    return rows.map((row, idx) => (
      <div
        key={row.id}
        data-testid={`${kind}-expense-row-${idx}`}
        className="flex flex-nowrap items-center gap-1.5 p-2 bg-slate-50 border border-slate-200 rounded-xl w-full"
      >
        <input
          type="text"
          aria-label={`${labelPrefix} Category Name ${idx + 1}`}
          placeholder="Category Name"
          title={row.categoryName || ''}
          value={row.categoryName}
          onChange={(e) => onUpdate(idx, 'categoryName', e.target.value)}
          className={`flex-1 min-w-0 px-2.5 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none ${focusBorderClass}`}
        />
        <input
          type="number"
          step="any"
          min="0"
          aria-label={`${labelPrefix} Amount ${idx + 1}`}
          placeholder="Amount (₹)"
          value={row.amount}
          onChange={(e) => onUpdate(idx, 'amount', e.target.value)}
          className={`w-20 sm:w-24 shrink-0 px-2 py-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 text-right outline-none ${focusBorderClass} tabular-nums`}
        />
        <button
          type="button"
          data-testid={`remove-${kind}-expense-${idx}`}
          onClick={() => onRemove(idx)}
          aria-label="Remove"
          title="Remove"
          className="w-8 h-8 shrink-0 bg-red-50 hover:bg-red-100 text-red-700 rounded-lg inline-flex items-center justify-center transition-colors"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    ));
  };

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3 sm:gap-4">
        <div className="w-full md:w-auto min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center font-bold">
              <Wallet className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900 leading-snug break-words min-w-0">
              Daily Accounts
            </h1>
          </div>
        </div>

        <div className="flex items-center bg-slate-100 p-1 rounded-xl w-full md:w-auto shrink-0">
          <button
            type="button"
            onClick={() => setViewMode('daily-entry')}
            className={`flex-1 md:flex-none px-3 sm:px-4 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              viewMode === 'daily-entry'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Daily Entry Form
          </button>
          <button
            type="button"
            onClick={() => setViewMode('consolidated')}
            className={`flex-1 md:flex-none px-3 sm:px-4 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              viewMode === 'consolidated'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Consolidated
          </button>
        </div>
      </div>

      {viewMode === 'daily-entry' ? (
        <form noValidate onSubmit={handleSave} className="space-y-4 sm:space-y-6">
          
          <div className="bg-gradient-to-r from-slate-900 to-slate-800 text-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 shadow-lg flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 sm:gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="flex items-center gap-2">
                <Calendar className="w-5 h-5 text-sky-400 shrink-0" />
                <span className="text-[11px] uppercase font-bold text-slate-300 tracking-wide">
                  Ledger Date Navigation
                </span>
              </div>
              <DateMonthArrowNavigator
                selectedDate={selectedDate}
                maxDate={todayIst}
                onSelectDate={handleSelectDateWithYearSync}
                variant="dark"
                testIdPrefix="accounts-date-nav"
              />
            </div>

            <div className="grid grid-cols-3 gap-2 sm:gap-3 text-xs w-full md:w-auto">
              <div className="bg-slate-800/80 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-700 min-w-0">
                <span className="text-slate-400 block text-[10px]">Official</span>
                <span className="text-xs sm:text-sm font-black text-sky-300 truncate block">
                  {formatIndianRupees(dailyOfficialTotal)}
                </span>
              </div>
              <div className="bg-slate-800/80 px-2.5 sm:px-3 py-1.5 rounded-xl border border-slate-700 min-w-0">
                <span className="text-slate-400 block text-[10px]">Personal</span>
                <span className="text-xs sm:text-sm font-black text-teal-300 truncate block">
                  {formatIndianRupees(dailyPersonalTotal)}
                </span>
              </div>
              <div className="bg-sky-600 px-2.5 sm:px-3.5 py-1.5 rounded-xl text-white min-w-0">
                <span className="text-sky-100 block text-[10px] font-semibold truncate">Day Total</span>
                <span className="text-xs sm:text-base font-black truncate block">
                  {formatIndianRupees(dailyGrandTotal)}
                </span>
              </div>
            </div>
          </div>

          {errorMessage && (
            <div
              ref={errorBannerRef}
              role="alert"
              className="p-3.5 bg-red-50 text-red-800 text-xs rounded-2xl border border-red-200 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
                <span className="font-semibold">{errorMessage}</span>
              </div>
            </div>
          )}

          {warningMessage && (
            <div className="p-3.5 bg-amber-50 text-amber-800 text-xs rounded-2xl border border-amber-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>{warningMessage} Please confirm if this high amount is intentional.</span>
              </div>
              <button
                type="button"
                onClick={() => setWarningMessage(null)}
                className="px-2 py-1 bg-amber-200 hover:bg-amber-300 font-bold rounded text-[11px] text-amber-900 shrink-0"
              >
                Confirm
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6">
            
            <div
              data-testid="official-expenses-section"
              className="bg-white p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm space-y-3.5 sm:space-y-4 min-w-0"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center font-bold">
                    <Wrench className="w-3.5 h-3.5" />
                  </div>
                  <h2 className="font-bold text-slate-900 text-sm">
                    Official Expenses
                  </h2>
                </div>
                <span className="text-xs font-black text-sky-700">
                  Total: {formatIndianRupees(dailyOfficialTotal)}
                </span>
              </div>

              <div className="space-y-2.5">
                {renderExpenseRows(
                  'official',
                  officialCustomEntries,
                  'focus:border-sky-500',
                  handleUpdateOfficialEntry,
                  handleRemoveOfficialEntry
                )}

                <button
                  type="button"
                  data-testid="add-official-expense"
                  onClick={handleAddOfficialEntry}
                  className="w-full py-2 px-3 border border-dashed border-sky-300 bg-sky-50/70 hover:bg-sky-100/80 text-sky-800 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Expense</span>
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Official Notes / Remarks (Optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Notes about pump repair, spare parts bought, etc."
                  value={offNotes}
                  onChange={(e) => setOffNotes(e.target.value)}
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:bg-white focus:border-sky-500"
                />
              </div>

            </div>

            <div
              data-testid="personal-expenses-section"
              className="bg-white p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm space-y-3.5 sm:space-y-4 min-w-0"
            >
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center font-bold">
                    <ShoppingBag className="w-3.5 h-3.5" />
                  </div>
                  <h2 className="font-bold text-slate-900 text-sm">
                    Personal Household Expenses
                  </h2>
                </div>
                <span className="text-xs font-black text-teal-700">
                  Total: {formatIndianRupees(dailyPersonalTotal)}
                </span>
              </div>

              <div className="space-y-2.5">
                {renderExpenseRows(
                  'personal',
                  personalCustomEntries,
                  'focus:border-teal-500',
                  handleUpdatePersonalEntry,
                  handleRemovePersonalEntry
                )}

                <button
                  type="button"
                  data-testid="add-personal-expense"
                  onClick={handleAddPersonalEntry}
                  className="w-full py-2 px-3 border border-dashed border-teal-300 bg-teal-50/70 hover:bg-teal-100/80 text-teal-800 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Expense</span>
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Personal Notes / Remarks (Optional)
                </label>
                <textarea
                  rows={2}
                  placeholder="Personal remarks or household purchase details"
                  value={persNotes}
                  onChange={(e) => setPersNotes(e.target.value)}
                  className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:bg-white focus:border-teal-500"
                />
              </div>

            </div>

          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1 h-12">
            <div className="flex-1 flex items-center justify-end min-w-0 h-11">
              {successMessage && (
                <span
                  role="status"
                  aria-live="polite"
                  data-testid="accounts-save-confirmation"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>{successMessage}</span>
                </span>
              )}
            </div>
            <button
              type="submit"
              data-testid="accounts-save-btn"
              aria-label={isSavedUnchanged ? 'Saved' : 'Save Daily Accounts'}
              title={isSavedUnchanged ? 'Saved' : 'Save Daily Accounts'}
              disabled={saving || isSavedUnchanged}
              className={`p-3 disabled:opacity-70 text-white font-bold rounded-xl shadow-md transition-all inline-flex items-center justify-center shrink-0 ${
                isSavedUnchanged
                  ? 'bg-emerald-600 shadow-emerald-600/20 cursor-not-allowed'
                  : 'bg-teal-600 hover:bg-teal-700 active:bg-teal-800 shadow-teal-600/20'
              }`}
            >
              {saving ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : isSavedUnchanged ? (
                <CheckCircle2 className="w-5 h-5" data-testid="accounts-saved-icon" />
              ) : (
                <Save className="w-5 h-5" data-testid="accounts-save-icon" />
              )}
            </button>
          </div>

          {(() => {
            const selectedDateCollections = deduplicatePaymentHistory(paymentHistory).filter(
              (p) => p.paymentDate === selectedDate
            );
            if (selectedDateCollections.length === 0) return null;
            const totalCollectedPaise = selectedDateCollections.reduce((s, p) => s + (p.amountPaise || 0), 0);
            const cashCollectedPaise = selectedDateCollections
              .filter((p) => p.paymentMode === 'Cash')
              .reduce((s, p) => s + (p.amountPaise || 0), 0);
            const onlineCollectedPaise = totalCollectedPaise - cashCollectedPaise;
            return (
              <div
                data-testid="accounts-daily-collections-card"
                className="bg-emerald-50/70 p-3.5 sm:p-4 rounded-2xl border border-emerald-200 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-black text-emerald-950">
                    Collections ({formatIsoDateToDisplayDDMMYYYY(selectedDate)})
                  </span>
                  <div className="flex flex-wrap items-center gap-2 tabular-nums">
                    <span className="px-2 py-0.5 rounded-full bg-white border border-emerald-200 font-bold text-emerald-800">
                      Cash: {formatIndianRupees(toRupees(cashCollectedPaise))}
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-white border border-sky-200 font-bold text-sky-800">
                      Online: {formatIndianRupees(toRupees(onlineCollectedPaise))}
                    </span>
                    <span className="font-black text-emerald-900">
                      Total: {formatIndianRupees(toRupees(totalCollectedPaise))}
                    </span>
                  </div>
                </div>
                <div className="space-y-1">
                  {selectedDateCollections.map((p) => (
                    <div
                      key={p.paymentId}
                      className="px-2.5 py-1.5 rounded-xl bg-white border border-emerald-100 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-slate-700">
                        <strong className="text-slate-900">{p.paymentMode}</strong>
                        {p.notes ? ` • ${p.notes}` : ''}
                      </span>
                      <strong className="text-emerald-700 tabular-nums">
                        {formatIndianRupees(toRupees(p.amountPaise))}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

        </form>
      ) : (
        <div data-testid="consolidated-ledger-section" className="space-y-4">
          <div className="flex items-center justify-between gap-2 px-1">
            <div>
              <h2 className="text-sm sm:text-base font-black text-slate-900">
                Consolidated ({selectedYear})
              </h2>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div
              data-testid="consolidated-official-card"
              className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs"
            >
              <span className="text-xs font-bold text-slate-500 block mb-1">Official Expenses</span>
              <span className="text-2xl font-black text-sky-700">
                {formatIndianRupees(consolidatedSummary.officialRupees)}
              </span>
            </div>
            <div
              data-testid="consolidated-personal-card"
              className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs"
            >
              <span className="text-xs font-bold text-slate-500 block mb-1">Personal Expenses</span>
              <span className="text-2xl font-black text-teal-700">
                {formatIndianRupees(consolidatedSummary.personalRupees)}
              </span>
            </div>
          </div>

          {consolidatedSummary.monthlyRows.length > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3.5 sm:p-4 space-y-2.5">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                Monthly Expense Breakdown ({selectedYear})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {consolidatedSummary.monthlyRows.map((m) => (
                  <div key={m.month} className="p-3 rounded-xl bg-slate-50 border border-slate-100 text-xs space-y-1.5">
                    <div className="flex items-center justify-between font-bold text-slate-900">
                      <span>
                        {formatIsoMonthShortLabel(m.month)} ({formatIsoMonthToDisplayMMYYYY(m.month)})
                      </span>
                      <span className="text-[11px] text-slate-500">{m.daysCount} days</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] pt-0.5">
                      <span className="text-sky-700 font-semibold">
                        Official Expenses: {formatIndianRupees(toRupees(m.officialPaise))}
                      </span>
                      <span className="text-teal-700 font-semibold">
                        Personal Expenses: {formatIndianRupees(toRupees(m.personalPaise))}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
            {accounts.length === 0 ? (
              <div className="py-12 sm:py-16 px-4 text-center text-slate-400 text-xs sm:text-sm">
                No consolidated daily accounts recorded for {selectedYear} yet.
              </div>
            ) : (
              <>
                <div className="md:hidden divide-y divide-slate-100">
                  {accounts.map((a) => {
                    const offRupees = toRupees(a.official.totalOfficialPaise);
                    const persRupees = toRupees(a.personal.totalPersonalPaise);

                    return (
                      <div key={a.entryDate} className="p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 text-sm tabular-nums">
                            {formatIsoDateToDisplayDDMMYYYY(a.entryDate)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleOpenAuditLog(a.entryDate)}
                              className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold rounded-lg text-xs inline-flex items-center gap-1"
                            >
                              <History className="w-3 h-3" />
                              <span>Audit ({a.revisionsCount || 0})</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                handleSelectDateWithYearSync(a.entryDate);
                                setViewMode('daily-entry');
                              }}
                              className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs"
                            >
                              Edit Day
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs bg-slate-50 p-2 rounded-xl border border-slate-100">
                          <div>
                            <span className="text-[10px] text-slate-400 block">Official Expenses</span>
                            <span className="font-bold text-sky-700">{formatIndianRupees(offRupees)}</span>
                          </div>
                          <div>
                            <span className="text-[10px] text-slate-400 block">Personal Expenses</span>
                            <span className="font-bold text-teal-700">{formatIndianRupees(persRupees)}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4 text-right">Official Expenses (₹)</th>
                      <th className="py-3 px-4 text-right">Personal Expenses (₹)</th>
                      <th className="py-3 px-4 text-center">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {accounts.map((a) => {
                      const offRupees = toRupees(a.official.totalOfficialPaise);
                      const persRupees = toRupees(a.personal.totalPersonalPaise);

                      return (
                        <tr key={a.entryDate} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3 px-4 font-bold text-slate-800 tabular-nums">
                            {formatIsoDateToDisplayDDMMYYYY(a.entryDate)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-sky-700">
                            {formatIndianRupees(offRupees)}
                          </td>
                          <td className="py-3 px-4 text-right font-bold text-teal-700">
                            {formatIndianRupees(persRupees)}
                          </td>
                          <td className="py-3 px-4 text-center space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void handleOpenAuditLog(a.entryDate)}
                              className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold rounded-lg text-xs inline-flex items-center gap-1"
                            >
                              <History className="w-3 h-3" />
                              <span>Audit ({a.revisionsCount || 0})</span>
                            </button>
                            <button
                              onClick={() => {
                                handleSelectDateWithYearSync(a.entryDate);
                                setViewMode('daily-entry');
                              }}
                              className="px-3 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs"
                            >
                              Edit Day
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </div>

        </div>
      )}

      {auditModalDate && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-2xl w-full max-w-lg max-h-[85dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-sky-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Accounts Revision Audit Log — {formatIsoDateToDisplayDDMMYYYY(auditModalDate)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAuditModalDate(null)}
                aria-label="Close audit log"
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-2.5 text-xs">
              {loadingAudit ? (
                <div className="py-8 text-center text-slate-500">Loading audit history...</div>
              ) : auditEntries.length === 0 ? (
                <div className="py-8 text-center text-slate-400">
                  No revisions recorded yet (initial day entry).
                </div>
              ) : (
                auditEntries.map((entry) => (
                  <div key={entry.revisionId} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="flex items-center justify-between font-bold text-slate-800">
                      <span>Revision #{entry.revisionNumber}</span>
                      <span className="text-[11px] font-normal text-slate-500">{entry.reason || 'Updated'}</span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Grand Total: {formatIndianRupees(toRupees(entry.previousTotals?.grandTotalPaise || 0))} {'->'}{' '}
                      <strong>{formatIndianRupees(toRupees(entry.newTotals?.grandTotalPaise || 0))}</strong>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
