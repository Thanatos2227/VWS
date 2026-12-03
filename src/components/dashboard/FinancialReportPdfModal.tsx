import React, { useState, useEffect, useMemo } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  BusinessBrandingConfig,
  DailyAccountsRecord,
  SiteRecord
} from '../../types/database';
import { DEFAULT_BUSINESS_BRANDING } from '../../services/brandingService';
import {
  buildFinancialReportData,
  buildFinancialReportFileName,
  downloadFinancialReportPdf
} from '../../services/pdfService';
import { formatIndianRupees } from '../../utils/money';
import {
  X,
  Calendar,
  Download,
  Share2,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  FileText
} from 'lucide-react';

export type FinancialReportPreset =
  | 'current-month'
  | 'previous-month'
  | 'current-year'
  | 'custom';

function formatIsoDate(year: number, monthIndex0: number, day: number): string {
  const mm = String(monthIndex0 + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
}

export function computePresetDateRange(
  preset: FinancialReportPreset,
  selectedYear: number,
  now: Date = new Date()
): { startDate: string; endDate: string } {
  if (preset === 'current-month') {
    const y = now.getFullYear();
    const m = now.getMonth();
    const lastDay = new Date(y, m + 1, 0).getDate();
    return {
      startDate: formatIsoDate(y, m, 1),
      endDate: formatIsoDate(y, m, lastDay)
    };
  }

  if (preset === 'previous-month') {
    const prevMonthFirst = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const y = prevMonthFirst.getFullYear();
    const m = prevMonthFirst.getMonth();
    const lastDay = new Date(y, m + 1, 0).getDate();
    return {
      startDate: formatIsoDate(y, m, 1),
      endDate: formatIsoDate(y, m, lastDay)
    };
  }

  return {
    startDate: `${selectedYear}-01-01`,
    endDate: `${selectedYear}-12-31`
  };
}

interface FinancialReportPdfModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedYear: number;
  sites: SiteRecord[];
  accounts: DailyAccountsRecord[];
  branding?: BusinessBrandingConfig;
  onFetchAccountsForRange?: (startDate: string, endDate: string) => Promise<DailyAccountsRecord[]>;
}

export const FinancialReportPdfModal: React.FC<FinancialReportPdfModalProps> = ({
  isOpen,
  onClose,
  selectedYear,
  sites,
  accounts,
  branding = DEFAULT_BUSINESS_BRANDING,
  onFetchAccountsForRange
}) => {
  const [preset, setPreset] = useState<FinancialReportPreset>('current-year');
  const [startDate, setStartDate] = useState<string>(`${selectedYear}-01-01`);
  const [endDate, setEndDate] = useState<string>(`${selectedYear}-12-31`);
  const [rangeAccounts, setRangeAccounts] = useState<DailyAccountsRecord[] | null>(null);
  const [loadingAccounts, setLoadingAccounts] = useState<boolean>(false);
  const [downloading, setDownloading] = useState<boolean>(false);
  const [shareOnAndroid, setShareOnAndroid] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isNativeAndroid = Capacitor.isNativePlatform();

  useEffect(() => {
    if (!isOpen) return;
    setPreset('current-year');
    setStartDate(`${selectedYear}-01-01`);
    setEndDate(`${selectedYear}-12-31`);
    setRangeAccounts(null);
    setErrorMsg(null);
    setSuccessMsg(null);
  }, [isOpen, selectedYear]);

  // Fetch multi-year accounts dynamically when selected date range spans outside selectedYear
  useEffect(() => {
    if (!isOpen || !onFetchAccountsForRange) {
      setRangeAccounts(null);
      return;
    }
    if (!startDate || !endDate || startDate > endDate) {
      setRangeAccounts(null);
      return;
    }

    const startYear = parseInt(startDate.slice(0, 4), 10);
    const endYear = parseInt(endDate.slice(0, 4), 10);
    if (startYear === selectedYear && endYear === selectedYear) {
      setRangeAccounts(null);
      return;
    }

    let cancelled = false;
    setLoadingAccounts(true);
    onFetchAccountsForRange(startDate, endDate)
      .then((fetched) => {
        if (!cancelled) {
          setRangeAccounts(fetched);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setRangeAccounts(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingAccounts(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, startDate, endDate, selectedYear, onFetchAccountsForRange]);

  const effectiveAccounts = rangeAccounts ?? accounts;

  const previewSummary = useMemo(() => {
    try {
      const data = buildFinancialReportData(sites, effectiveAccounts, startDate, endDate);
      return { data, rangeError: null as string | null };
    } catch (err) {
      return {
        data: null,
        rangeError: err instanceof Error ? err.message : 'Invalid date range.'
      };
    }
  }, [sites, effectiveAccounts, startDate, endDate]);

  if (!isOpen) return null;

  const handleSelectPreset = (nextPreset: FinancialReportPreset) => {
    setPreset(nextPreset);
    setErrorMsg(null);
    setSuccessMsg(null);
    if (nextPreset !== 'custom') {
      const nextRange = computePresetDateRange(nextPreset, selectedYear);
      setStartDate(nextRange.startDate);
      setEndDate(nextRange.endDate);
    }
  };

  const handleDownload = async () => {
    if (previewSummary.rangeError) {
      setErrorMsg(previewSummary.rangeError);
      return;
    }
    setDownloading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      let reportAccounts = effectiveAccounts;
      if (onFetchAccountsForRange) {
        const startYear = parseInt(startDate.slice(0, 4), 10);
        const endYear = parseInt(endDate.slice(0, 4), 10);
        if (startYear !== selectedYear || endYear !== selectedYear) {
          reportAccounts = await onFetchAccountsForRange(startDate, endDate);
        }
      }

      const result = await downloadFinancialReportPdf(
        sites,
        reportAccounts,
        startDate,
        endDate,
        branding,
        { shareAfterSave: isNativeAndroid && shareOnAndroid }
      );

      setSuccessMsg(
        result.path
          ? `Saved ${result.fileName}${result.shared ? ' & opened Share sheet' : ''}.`
          : `Downloaded ${result.fileName}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to generate Financial PDF.');
    } finally {
      setDownloading(false);
    }
  };

  const fileNamePreview = buildFinancialReportFileName(startDate || 'YYYY-MM-DD', endDate || 'YYYY-MM-DD');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Download Financial Summary PDF"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] overflow-y-auto"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg max-h-[92dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 sm:px-5 sm:py-4 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
                Download Financial PDF Report
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                A4 Landscape • Calibri • Income, Expenses &amp; Closing Balance
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Financial PDF dialog"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 rounded-lg transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-2">
              Quick Date Range
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'current-month', label: 'Current Month' },
                  { id: 'previous-month', label: 'Previous Month' },
                  { id: 'current-year', label: `Current Year (${selectedYear})` },
                  { id: 'custom', label: 'Custom Date Range' }
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSelectPreset(opt.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold border text-left transition-colors ${
                    preset === opt.id
                      ? 'bg-sky-600 text-white border-sky-600 shadow-xs'
                      : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Start Date
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="date"
                  aria-label="Financial Report Start Date"
                  value={startDate}
                  onChange={(e) => {
                    setPreset('custom');
                    setStartDate(e.target.value);
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }}
                  className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:bg-white focus:border-sky-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                End Date
              </label>
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                <input
                  type="date"
                  aria-label="Financial Report End Date"
                  value={endDate}
                  onChange={(e) => {
                    setPreset('custom');
                    setEndDate(e.target.value);
                    setErrorMsg(null);
                    setSuccessMsg(null);
                  }}
                  className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:bg-white focus:border-sky-500"
                />
              </div>
            </div>
          </div>

          {previewSummary.data && (
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
                <span>
                  Report Preview ({previewSummary.data.incomeRows.length} Income •{' '}
                  {previewSummary.data.expenseRows.length} Expense Entries)
                </span>
                {loadingAccounts && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" />}
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2 min-w-0">
                  <div className="text-[10px] font-bold text-emerald-800">Income</div>
                  <div className="font-black text-emerald-700 truncate">
                    {formatIndianRupees(previewSummary.data.totalIncomeRupees)}
                  </div>
                </div>
                <div className="bg-red-50 border border-red-200 rounded-xl p-2 min-w-0">
                  <div className="text-[10px] font-bold text-red-800">Expense</div>
                  <div className="font-black text-red-700 truncate">
                    {formatIndianRupees(previewSummary.data.totalExpenseRupees)}
                  </div>
                </div>
                <div className="bg-sky-50 border border-sky-200 rounded-xl p-2 min-w-0">
                  <div className="text-[10px] font-bold text-sky-800">Balance</div>
                  <div className="font-black text-sky-700 truncate">
                    {formatIndianRupees(previewSummary.data.closingBalanceRupees)}
                  </div>
                </div>
              </div>
              <div className="font-mono text-[10px] text-slate-500 truncate">
                File: {fileNamePreview}
              </div>
            </div>
          )}

          {isNativeAndroid && (
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 bg-sky-50/70 border border-sky-200 rounded-xl px-3 py-2 cursor-pointer">
              <input
                type="checkbox"
                checked={shareOnAndroid}
                onChange={(e) => setShareOnAndroid(e.target.checked)}
                className="rounded border-slate-300 text-sky-600 focus:ring-sky-500"
              />
              <Share2 className="w-3.5 h-3.5 text-sky-700 shrink-0" />
              <span>Open Android Share / PDF Viewer after saving</span>
            </label>
          )}

          {(errorMsg || previewSummary.rangeError) && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMsg || previewSummary.rangeError}</span>
            </div>
          )}

          {successMsg && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2 font-semibold">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}
        </div>

        <div className="px-4 py-3 sm:px-5 border-t border-slate-100 bg-slate-50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={downloading || loadingAccounts || Boolean(previewSummary.rangeError)}
            className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold shadow-sm inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            {downloading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>
              {downloading
                ? 'Generating PDF...'
                : isNativeAndroid && shareOnAndroid
                  ? 'Save & Share PDF'
                  : 'Download PDF'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
