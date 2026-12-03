import React, { useMemo, useState } from 'react';
import type {
  BusinessBrandingConfig,
  CustomerRecord,
  DailyAccountsRecord,
  InvoiceRecord,
  SiteRecord
} from '../../types/database';
import {
  downloadCustomerDetailsRangeExcel,
  downloadExcelWorkbook,
  downloadOfficialExpensesRangeExcel,
  filterActiveSitesByDateRange,
  filterOfficialAccountsByDateRange,
  validateDateRange
} from '../../services/excelService';
import {
  downloadCustomerDetailsRangePdf,
  downloadFinancialReportPdf,
  downloadOfficialExpensesRangePdf
} from '../../services/pdfService';
import { formatIndianRupees, toRupees } from '../../utils/money';
import { getKolkataDateString } from '../../utils/kolkataDate';
import { DEFAULT_BUSINESS_BRANDING } from '../../services/brandingService';
import {
  BarChart3,
  Calendar,
  CheckCircle2,
  FileSpreadsheet,
  FileText,
  AlertTriangle,
  Users
} from 'lucide-react';

interface ReportsScreenProps {
  selectedYear: number;
  sites: SiteRecord[];
  allSites: SiteRecord[];
  accounts: DailyAccountsRecord[];
  customers: CustomerRecord[];
  invoices: InvoiceRecord[];
  branding?: BusinessBrandingConfig;
}

type PeriodMode = 'day' | 'month' | 'year' | 'custom';

function computeRangeForPeriod(
  mode: PeriodMode,
  selectedYear: number,
  day: string,
  month: string,
  customStart: string,
  customEnd: string
): { startDate: string; endDate: string } {
  if (mode === 'day') {
    return { startDate: day, endDate: day };
  }
  if (mode === 'month' && /^\d{4}-\d{2}$/.test(month)) {
    const y = Number(month.slice(0, 4));
    const m = Number(month.slice(5, 7));
    const lastDay = new Date(y, m, 0).getDate();
    return {
      startDate: `${month}-01`,
      endDate: `${month}-${String(lastDay).padStart(2, '0')}`
    };
  }
  if (mode === 'custom') {
    return { startDate: customStart, endDate: customEnd };
  }
  return {
    startDate: `${selectedYear}-01-01`,
    endDate: `${selectedYear}-12-31`
  };
}

export const ReportsScreen: React.FC<ReportsScreenProps> = ({
  selectedYear,
  sites,
  allSites,
  accounts,
  customers,
  invoices,
  branding = DEFAULT_BUSINESS_BRANDING
}) => {
  const today = getKolkataDateString();
  const [periodMode, setPeriodMode] = useState<PeriodMode>('year');
  const [dayValue, setDayValue] = useState(today);
  const [monthValue, setMonthValue] = useState(`${selectedYear}-${today.slice(5, 7)}`);
  const [customStart, setCustomStart] = useState(`${selectedYear}-01-01`);
  const [customEnd, setCustomEnd] = useState(`${selectedYear}-12-31`);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('ALL');
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [exportErr, setExportErr] = useState<string | null>(null);

  const { startDate, endDate } = useMemo(
    () => computeRangeForPeriod(periodMode, selectedYear, dayValue, monthValue, customStart, customEnd),
    [periodMode, selectedYear, dayValue, monthValue, customStart, customEnd]
  );

  const rangeValid = useMemo(() => {
    try {
      validateDateRange(startDate, endDate);
      return true;
    } catch {
      return false;
    }
  }, [startDate, endDate]);

  const matchingSites = useMemo(() => {
    if (!rangeValid) return [];
    const base = filterActiveSitesByDateRange(allSites, startDate, endDate);
    if (selectedCustomerId === 'ALL') return base;
    return base.filter((s) => s.customerId === selectedCustomerId);
  }, [allSites, startDate, endDate, rangeValid, selectedCustomerId]);

  const matchingAccounts = useMemo(() => {
    if (!rangeValid) return [];
    return filterOfficialAccountsByDateRange(accounts, startDate, endDate);
  }, [accounts, startDate, endDate, rangeValid]);

  const reportMetrics = useMemo(() => {
    let grossPaise = 0;
    let discountPaise = 0;
    let finalPaise = 0;
    let tankCount = 0;
    let cashPaise = 0;
    let onlinePaise = 0;
    for (const s of matchingSites) {
      grossPaise += s.billValuePaise;
      discountPaise += s.discountPaise;
      finalPaise += s.finalValuePaise;
      tankCount += s.totalTanks || 0;
      if (s.paymentMode === 'Cash') cashPaise += s.finalValuePaise;
      else onlinePaise += s.finalValuePaise;
    }

    let officialPaise = 0;
    let personalPaise = 0;
    let grandAccountsPaise = 0;
    let attendanceDays = 0;
    let totalHeadcount = 0;
    let attendanceExpensePaise = 0;
    let totalSalaryPaise = 0;
    const salaryLog: Array<{
      date: string;
      mode: string;
      staffName: string;
      amountPaise: number;
    }> = [];

    for (const a of matchingAccounts) {
      officialPaise += a.official.totalOfficialPaise;
      personalPaise += a.personal.totalPersonalPaise;
      grandAccountsPaise += a.dailyGrandTotalPaise;
      if (a.official.staffAttendanceCount > 0 || a.official.staffAttendanceExpensePaise > 0) {
        attendanceDays += 1;
        totalHeadcount += a.official.staffAttendanceCount || 0;
        attendanceExpensePaise += a.official.staffAttendanceExpensePaise || 0;
      }
      totalSalaryPaise += a.official.staffSalaryPaise || 0;

      if (a.official.salaryEntries && a.official.salaryEntries.length > 0) {
        for (const entry of a.official.salaryEntries) {
          salaryLog.push({
            date: a.entryDate,
            mode: 'Individual',
            staffName: entry.staffName || 'Staff',
            amountPaise: entry.amountPaise
          });
        }
      } else if (a.official.staffSalaryPaise > 0) {
        salaryLog.push({
          date: a.entryDate,
          mode: 'Combined',
          staffName: 'Combined Monthly Lump Sum',
          amountPaise: a.official.staffSalaryPaise
        });
      }
    }

    const siteMathReconciles = grossPaise - discountPaise === finalPaise && cashPaise + onlinePaise === finalPaise;
    const accountsMathReconciles = officialPaise + personalPaise === grandAccountsPaise;

    return {
      grossPaise,
      discountPaise,
      finalPaise,
      tankCount,
      cashPaise,
      onlinePaise,
      officialPaise,
      personalPaise,
      grandAccountsPaise,
      netBalancePaise: finalPaise - grandAccountsPaise,
      attendanceDays,
      totalHeadcount,
      attendanceExpensePaise,
      totalSalaryPaise,
      salaryLog,
      siteMathReconciles,
      accountsMathReconciles
    };
  }, [matchingSites, matchingAccounts]);

  const runExport = async (label: string, fn: () => Promise<unknown>) => {
    setExportMsg(null);
    setExportErr(null);
    try {
      validateDateRange(startDate, endDate);
      await fn();
      setExportMsg(`${label} exported cleanly for ${startDate} to ${endDate}.`);
    } catch (err) {
      setExportErr(err instanceof Error ? err.message : `${label} export failed.`);
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900">
              SQLite Reports &amp; Reconciliation Center
            </h1>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1">
            Daily, monthly, annual, staff attendance/salary, and customer history reports verified in integer paise.
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            void runExport('Master Excel Workbook', () =>
              downloadExcelWorkbook({
                calendarYears: [selectedYear],
                sitesByYear: { [selectedYear]: sites },
                accountsByYear: { [selectedYear]: accounts.filter((a) => a.calendarYear === selectedYear) }
              })
            )
          }
          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5 shrink-0"
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>Export Year {selectedYear} Workbook (.xlsx)</span>
        </button>
      </div>

      {exportMsg && (
        <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{exportMsg}</span>
        </div>
      )}
      {exportErr && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-800 rounded-2xl text-xs font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{exportErr}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-3.5 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <Calendar className="w-4 h-4 text-sky-600" />
            <span>Report Scope: {startDate} to {endDate}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['day', 'month', 'year', 'custom'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPeriodMode(m)}
                className={`px-3 py-1 rounded-lg text-xs font-bold ${
                  periodMode === m ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {m === 'day' ? 'Daily' : m === 'month' ? 'Monthly' : m === 'year' ? `Annual (${selectedYear})` : 'Custom Range'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          {periodMode === 'day' && (
            <input
              type="date"
              aria-label="Report day"
              value={dayValue}
              onChange={(e) => setDayValue(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
            />
          )}
          {periodMode === 'month' && (
            <input
              type="month"
              aria-label="Report month"
              value={monthValue}
              onChange={(e) => setMonthValue(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
            />
          )}
          {periodMode === 'custom' && (
            <>
              <input
                type="date"
                aria-label="Report start date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
              />
              <input
                type="date"
                aria-label="Report end date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold"
              />
            </>
          )}

          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-400 shrink-0" />
            <select
              aria-label="Filter report by customer"
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold"
            >
              <option value="ALL">All Customers ({customers.length})</option>
              {customers.map((c) => (
                <option key={c.customerId} value={c.customerId}>
                  {c.customerId} — {c.customerName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div
        data-testid="reports-reconciliation-banner"
        className={`p-3 rounded-2xl border text-xs flex flex-wrap items-center justify-between gap-2 ${
          reportMetrics.siteMathReconciles && reportMetrics.accountsMathReconciles
            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
            : 'bg-red-50 border-red-200 text-red-900'
        }`}
      >
        <span className="font-bold">
          SQLite Integer-Paise Reconciliation:{' '}
          {reportMetrics.siteMathReconciles && reportMetrics.accountsMathReconciles
            ? 'ALL TOTALS VERIFIED'
            : 'MISMATCH DETECTED'}
        </span>
        <span className="font-mono text-[11px]">
          {matchingSites.length} Sites • {matchingAccounts.length} Account Days • {invoices.filter((i) => i.invoiceDate >= startDate && i.invoiceDate <= endDate).length} Invoices
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Site Revenue Summary</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void runExport('Site Report Excel', () =>
                    downloadCustomerDetailsRangeExcel(matchingSites, startDate, endDate, branding)
                  )
                }
                className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  void runExport('Site Report PDF', () =>
                    downloadCustomerDetailsRangePdf(matchingSites, startDate, endDate, branding)
                  )
                }
                className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-800 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
              >
                <FileText className="w-3.5 h-3.5" />
                PDF
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Sites / Tanks</span>
              <strong>{matchingSites.length} Sites / {reportMetrics.tankCount} Tanks</strong>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Gross Billing</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.grossPaise))}</strong>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Discounts</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.discountPaise))}</strong>
            </div>
            <div className="p-2.5 bg-emerald-50 rounded-xl text-emerald-900">
              <span className="text-[10px] text-emerald-700 block">Final Revenue</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.finalPaise))}</strong>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Cash Mode</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.cashPaise))}</strong>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Online Mode</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.onlinePaise))}</strong>
            </div>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Official vs Personal Accounts</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  void runExport('Daily Ledger Expenses Excel', () =>
                    downloadOfficialExpensesRangeExcel(matchingAccounts, startDate, endDate, branding)
                  )
                }
                className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Excel
              </button>
              <button
                type="button"
                onClick={() =>
                  void runExport('Daily Ledger Expenses PDF', () =>
                    downloadOfficialExpensesRangePdf(matchingAccounts, startDate, endDate, branding)
                  )
                }
                className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-800 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
              >
                <FileText className="w-3.5 h-3.5" />
                Ledger PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  void runExport('Financial Summary PDF', async () => {
                    await downloadFinancialReportPdf(
                      matchingSites,
                      matchingAccounts,
                      startDate,
                      endDate,
                      branding
                    );
                  })
                }
                className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-bold"
              >
                Combined PDF
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="p-2.5 bg-sky-50 rounded-xl text-sky-900">
              <span className="text-[10px] text-sky-700 block">Official Expenses</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.officialPaise))}</strong>
            </div>
            <div className="p-2.5 bg-teal-50 rounded-xl text-teal-900">
              <span className="text-[10px] text-teal-700 block">Personal Expenses</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.personalPaise))}</strong>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Attendance ({reportMetrics.totalHeadcount} staff / {reportMetrics.attendanceDays}d)</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.attendanceExpensePaise))}</strong>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Staff Salary</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.totalSalaryPaise))}</strong>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Combined Expenses</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.grandAccountsPaise))}</strong>
            </div>
            <div className="p-2.5 bg-slate-50 rounded-xl">
              <span className="text-[10px] text-slate-500 block">Net Operating Balance</span>
              <strong>{formatIndianRupees(toRupees(reportMetrics.netBalancePaise))}</strong>
            </div>
          </div>
        </div>
      </div>

      {reportMetrics.salaryLog.length > 0 && (
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
          <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
            Staff Salary Entries ({reportMetrics.salaryLog.length})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-slate-500 font-bold">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Mode</th>
                  <th className="py-2 pr-3">Staff / Description</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reportMetrics.salaryLog.map((row, idx) => (
                  <tr key={`${row.date}_${row.staffName}_${idx}`}>
                    <td className="py-2 pr-3 font-medium">{row.date}</td>
                    <td className="py-2 pr-3">{row.mode}</td>
                    <td className="py-2 pr-3 font-semibold">{row.staffName}</td>
                    <td className="py-2 text-right font-bold">{formatIndianRupees(toRupees(row.amountPaise))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
