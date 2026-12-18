import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Building2,
  Wallet
} from 'lucide-react';
import type {
  BusinessBrandingConfig,
  DailyAccountsRecord,
  SiteRecord
} from '../../types/database';
import { DEFAULT_BUSINESS_BRANDING } from '../../services/brandingService';
import {
  buildDownloadCenterAccountExportData,
  buildDownloadCenterSiteExportData
} from '../../services/downloadCenterService';
import {
  downloadDownloadCenterAccountExcel,
  downloadDownloadCenterSiteExcel
} from '../../services/excelService';
import {
  downloadDownloadCenterAccountPdf,
  downloadDownloadCenterSitePdf
} from '../../services/pdfService';
import {
  formatIsoDateToDisplayDDMMYYYY,
  parseDisplayDateToIso
} from '../../utils/kolkataDate';
import { formatIndianRupees } from '../../utils/money';
import { describeFileSaveOutcome, type FileSaveResult } from '../../utils/fileDownloader';
import type { PdfDownloadNotificationResult } from '../../utils/downloadNotification';

interface DownloadCenterScreenProps {
  selectedYear: number;
  sites: SiteRecord[];
  accounts: DailyAccountsRecord[];
  branding?: BusinessBrandingConfig;
  onFetchAccountsForRange?: (startDate: string, endDate: string) => Promise<DailyAccountsRecord[]>;
}

type ExportKey = 'site-excel' | 'site-pdf' | 'account-excel' | 'account-pdf';

export const DownloadCenterScreen: React.FC<DownloadCenterScreenProps> = ({
  selectedYear,
  sites,
  accounts,
  branding = DEFAULT_BUSINESS_BRANDING,
  onFetchAccountsForRange
}) => {
  const defaultStartIso = `${selectedYear}-01-01`;
  const defaultEndIso = `${selectedYear}-12-31`;

  const [startDateIso, setStartDateIso] = useState<string>(defaultStartIso);
  const [endDateIso, setEndDateIso] = useState<string>(defaultEndIso);
  const [fromInputText, setFromInputText] = useState<string>(() =>
    formatIsoDateToDisplayDDMMYYYY(defaultStartIso)
  );
  const [toInputText, setToInputText] = useState<string>(() =>
    formatIsoDateToDisplayDDMMYYYY(defaultEndIso)
  );
  const [dateError, setDateError] = useState<string | null>(null);
  const [rangeAccounts, setRangeAccounts] = useState<DailyAccountsRecord[]>(accounts);
  const [busyExport, setBusyExport] = useState<ExportKey | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    const nextStart = `${selectedYear}-01-01`;
    const nextEnd = `${selectedYear}-12-31`;
    setStartDateIso(nextStart);
    setEndDateIso(nextEnd);
    setFromInputText(formatIsoDateToDisplayDDMMYYYY(nextStart));
    setToInputText(formatIsoDateToDisplayDDMMYYYY(nextEnd));
    setDateError(null);
  }, [selectedYear]);

  useEffect(() => {
    setRangeAccounts(accounts);
  }, [accounts]);

  const validateDates = (fromRaw: string, toRaw: string): { startIso: string; endIso: string } | null => {
    const parsedStart = parseDisplayDateToIso(fromRaw);
    const parsedEnd = parseDisplayDateToIso(toRaw);
    if (!parsedStart || !parsedEnd) {
      setDateError('Enter valid dates in DD/MM/YYYY format.');
      return null;
    }
    if (parsedStart > parsedEnd) {
      setDateError('From Date cannot be later than To Date.');
      return null;
    }
    setDateError(null);
    return { startIso: parsedStart, endIso: parsedEnd };
  };

  useEffect(() => {
    if (dateError || !onFetchAccountsForRange) return;
    let active = true;
    void onFetchAccountsForRange(startDateIso, endDateIso)
      .then((rows) => {
        if (active) setRangeAccounts(rows);
      })
      .catch(() => {
        if (active) setRangeAccounts(accounts);
      });
    return () => {
      active = false;
    };
  }, [startDateIso, endDateIso, dateError, onFetchAccountsForRange, accounts]);

  const handleFromTextChange = (raw: string) => {
    setFromInputText(raw);
    setStatusMessage(null);
    setErrorMessage(null);
    const parsed = parseDisplayDateToIso(raw);
    if (parsed) {
      setStartDateIso(parsed);
      validateDates(parsed, endDateIso);
    } else if (raw.trim().length >= 10) {
      setDateError('Enter valid From Date in DD/MM/YYYY format.');
    }
  };

  const handleToTextChange = (raw: string) => {
    setToInputText(raw);
    setStatusMessage(null);
    setErrorMessage(null);
    const parsed = parseDisplayDateToIso(raw);
    if (parsed) {
      setEndDateIso(parsed);
      validateDates(startDateIso, parsed);
    } else if (raw.trim().length >= 10) {
      setDateError('Enter valid To Date in DD/MM/YYYY format.');
    }
  };

  const handlePickerChange = (which: 'from' | 'to', iso: string) => {
    if (!iso) return;
    setStatusMessage(null);
    setErrorMessage(null);
    if (which === 'from') {
      setStartDateIso(iso);
      setFromInputText(formatIsoDateToDisplayDDMMYYYY(iso));
      validateDates(iso, endDateIso);
    } else {
      setEndDateIso(iso);
      setToInputText(formatIsoDateToDisplayDDMMYYYY(iso));
      validateDates(startDateIso, iso);
    }
  };

  const isRangeValid = !dateError && startDateIso <= endDateIso;

  const siteExportData = useMemo(() => {
    if (!isRangeValid) return null;
    try {
      return buildDownloadCenterSiteExportData(sites, startDateIso, endDateIso);
    } catch {
      return null;
    }
  }, [sites, startDateIso, endDateIso, isRangeValid]);

  const accountExportData = useMemo(() => {
    if (!isRangeValid) return null;
    try {
      return buildDownloadCenterAccountExportData(sites, rangeAccounts, startDateIso, endDateIso);
    } catch {
      return null;
    }
  }, [sites, rangeAccounts, startDateIso, endDateIso, isRangeValid]);

  const runExport = async (
    key: ExportKey,
    emptyCheck: boolean,
    emptyMsg: string,
    executor: () => Promise<FileSaveResult & { notificationResult?: PdfDownloadNotificationResult }>
  ) => {
    setStatusMessage(null);
    setErrorMessage(null);

    const validated = validateDates(fromInputText, toInputText);
    if (!validated) {
      setErrorMessage('From Date cannot be later than To Date.');
      return;
    }
    if (emptyCheck) {
      setErrorMessage(emptyMsg);
      return;
    }

    setBusyExport(key);
    try {
      const res = await executor();
      setStatusMessage(describeFileSaveOutcome(res));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setBusyExport(null);
    }
  };

  const rangeDisplay = `${formatIsoDateToDisplayDDMMYYYY(startDateIso)} – ${formatIsoDateToDisplayDDMMYYYY(endDateIso)}`;

  return (
    <div className="space-y-4 sm:space-y-5 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 shrink-0 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
            <Download className="w-4 h-4" />
          </div>
          <h1 className="text-base sm:text-xl font-black text-slate-900 truncate">
            Download Center
          </h1>
        </div>
        <span
          data-testid="download-center-range-badge"
          className="px-2.5 py-1 rounded-lg bg-slate-100 text-xs font-bold text-slate-700 tabular-nums"
        >
          {rangeDisplay}
        </span>
      </div>

      {/* Date Range Selector */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
        <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-600">
          <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
          <span>Select Date Range</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              From Date
            </label>
            <div className="flex items-center gap-1.5 border border-slate-200 rounded-xl bg-slate-50 px-3 py-2">
              <input
                type="text"
                inputMode="numeric"
                aria-label="From Date"
                placeholder="DD/MM/YYYY"
                value={fromInputText}
                onChange={(e) => handleFromTextChange(e.target.value)}
                onBlur={() => {
                  const parsed = parseDisplayDateToIso(fromInputText);
                  if (parsed) setFromInputText(formatIsoDateToDisplayDDMMYYYY(parsed));
                }}
                className="flex-1 bg-transparent text-sm font-bold text-slate-800 outline-none tabular-nums"
              />
              <label
                className="relative inline-flex items-center justify-center w-6 h-6 text-slate-500 hover:text-sky-600 cursor-pointer shrink-0"
                title="Choose From Date"
              >
                <Calendar className="w-4 h-4" />
                <input
                  type="date"
                  aria-label="Pick From Date"
                  value={startDateIso}
                  onChange={(e) => handlePickerChange('from', e.target.value)}
                  className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              To Date
            </label>
            <div className="flex items-center gap-1.5 border border-slate-200 rounded-xl bg-slate-50 px-3 py-2">
              <input
                type="text"
                inputMode="numeric"
                aria-label="To Date"
                placeholder="DD/MM/YYYY"
                value={toInputText}
                onChange={(e) => handleToTextChange(e.target.value)}
                onBlur={() => {
                  const parsed = parseDisplayDateToIso(toInputText);
                  if (parsed) setToInputText(formatIsoDateToDisplayDDMMYYYY(parsed));
                }}
                className="flex-1 bg-transparent text-sm font-bold text-slate-800 outline-none tabular-nums"
              />
              <label
                className="relative inline-flex items-center justify-center w-6 h-6 text-slate-500 hover:text-sky-600 cursor-pointer shrink-0"
                title="Choose To Date"
              >
                <Calendar className="w-4 h-4" />
                <input
                  type="date"
                  aria-label="Pick To Date"
                  value={endDateIso}
                  onChange={(e) => handlePickerChange('to', e.target.value)}
                  className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                />
              </label>
            </div>
          </div>
        </div>

        {dateError && (
          <div
            role="alert"
            className="p-2.5 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-semibold flex items-center gap-2"
          >
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{dateError}</span>
          </div>
        )}
      </div>

      {errorMessage && !dateError && (
        <div
          role="alert"
          className="p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs font-semibold flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-bold flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span>{statusMessage}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* A. Site Details Export */}
        <section
          aria-label="Site Details Export"
          data-testid="download-section-sites"
          className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <h2 className="text-sm sm:text-base font-black text-slate-900">
                  Site Details
                </h2>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-bold text-slate-700">
                {siteExportData ? `${siteExportData.siteCount} Sites` : '0 Sites'}
              </span>
            </div>

            {siteExportData && siteExportData.siteCount > 0 ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 bg-slate-50 rounded-xl">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">
                    Total Billing
                  </span>
                  <strong className="text-slate-900 tabular-nums">
                    {formatIndianRupees(siteExportData.totalBillingRupees)}
                  </strong>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-xl">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">
                    Tank Rows
                  </span>
                  <strong className="text-sky-700 tabular-nums">
                    {siteExportData.rows.length}
                  </strong>
                </div>
              </div>
            ) : (
              <div className="p-3 bg-slate-50 rounded-xl text-xs font-medium text-slate-500">
                No site records in selected date range ({rangeDisplay}).
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              data-testid="download-site-excel"
              disabled={busyExport !== null}
              onClick={() =>
                void runExport(
                  'site-excel',
                  !siteExportData || siteExportData.siteCount === 0,
                  `No site records found for ${rangeDisplay}.`,
                  () => downloadDownloadCenterSiteExcel(sites, startDateIso, endDateIso, branding)
                )
              }
              className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              {busyExport === 'site-excel' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              <span>Download Excel</span>
            </button>

            <button
              type="button"
              data-testid="download-site-pdf"
              disabled={busyExport !== null}
              onClick={() =>
                void runExport(
                  'site-pdf',
                  !siteExportData || siteExportData.siteCount === 0,
                  `No site records found for ${rangeDisplay}.`,
                  () => downloadDownloadCenterSitePdf(sites, startDateIso, endDateIso, branding)
                )
              }
              className="py-2.5 px-3 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              {busyExport === 'site-pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileText className="w-3.5 h-3.5" />
              )}
              <span>Download PDF</span>
            </button>
          </div>
        </section>

        {/* B. Account Details Export */}
        <section
          aria-label="Account Details Export"
          data-testid="download-section-accounts"
          className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col justify-between gap-4"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </div>
                <h2 className="text-sm sm:text-base font-black text-slate-900">
                  Account Details
                </h2>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 text-[11px] font-bold text-slate-700">
                {accountExportData ? `${accountExportData.rows.length} Entries` : '0 Entries'}
              </span>
            </div>

            {accountExportData && accountExportData.rows.length > 0 ? (
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 bg-emerald-50/70 rounded-xl">
                  <span className="text-[10px] font-bold uppercase text-emerald-700 block">
                    Total Income
                  </span>
                  <strong className="text-emerald-800 tabular-nums">
                    {formatIndianRupees(accountExportData.totalIncomeRupees)}
                  </strong>
                </div>
                <div className="p-2.5 bg-red-50/70 rounded-xl">
                  <span className="text-[10px] font-bold uppercase text-red-700 block">
                    Total Expense
                  </span>
                  <strong className="text-red-800 tabular-nums">
                    {formatIndianRupees(accountExportData.totalExpenseRupees)}
                  </strong>
                </div>
              </div>
            ) : (
              <div className="p-3 bg-slate-50 rounded-xl text-xs font-medium text-slate-500">
                No account transactions in selected date range ({rangeDisplay}).
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              data-testid="download-account-excel"
              disabled={busyExport !== null}
              onClick={() =>
                void runExport(
                  'account-excel',
                  !accountExportData || accountExportData.rows.length === 0,
                  `No account records found for ${rangeDisplay}.`,
                  () =>
                    downloadDownloadCenterAccountExcel(
                      sites,
                      rangeAccounts,
                      startDateIso,
                      endDateIso,
                      branding
                    )
                )
              }
              className="py-2.5 px-3 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              {busyExport === 'account-excel' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="w-3.5 h-3.5" />
              )}
              <span>Download Excel</span>
            </button>

            <button
              type="button"
              data-testid="download-account-pdf"
              disabled={busyExport !== null}
              onClick={() =>
                void runExport(
                  'account-pdf',
                  !accountExportData || accountExportData.rows.length === 0,
                  `No account records found for ${rangeDisplay}.`,
                  () =>
                    downloadDownloadCenterAccountPdf(
                      sites,
                      rangeAccounts,
                      startDateIso,
                      endDateIso,
                      branding
                    )
                )
              }
              className="py-2.5 px-3 bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5"
            >
              {busyExport === 'account-pdf' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileText className="w-3.5 h-3.5" />
              )}
              <span>Download PDF</span>
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
