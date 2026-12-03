import React, { useMemo, useState } from 'react';
import {
  BusinessBrandingConfig,
  DailyAccountsRecord,
  InvoiceRecord,
  SiteRecord
} from '../../types/database';
import { DEFAULT_BUSINESS_BRANDING } from '../../services/brandingService';
import { FinancialReportPdfModal } from './FinancialReportPdfModal';
import { toRupees, formatIndianRupees } from '../../utils/money';
import { getKolkataDateString } from '../../utils/kolkataDate';
import type { ActiveTab } from '../layout/AppLayout';
import {
  Building2,
  Wallet,
  TrendingUp,
  TrendingDown,
  Scale,
  Plus,
  Download,
  CheckCircle2,
  Layers,
<<<<<<< HEAD
  Calendar,
  FileSpreadsheet,
  Users,
  Receipt
=======
  MapPin
>>>>>>> origin/master
} from 'lucide-react';

export interface DashboardFinancialSummary {
  incomePaise: number;
  expensePaise: number;
  balancePaise: number;
  officialExpensePaise: number;
  personalExpensePaise: number;
  grossBillingPaise: number;
  discountTotalPaise: number;
  totalTanksServiced: number;
  incomeRupees: number;
  expenseRupees: number;
  balanceRupees: number;
  activeSites: SiteRecord[];
  activeAccounts: DailyAccountsRecord[];
}

export function calculateDashboardFinancialSummary(
  sites: SiteRecord[],
  accounts: DailyAccountsRecord[]
): DashboardFinancialSummary {
  // 1. Active, non-superseded, non-deleted site records deduplicated by stable record chain
  const activeSitesMap = new Map<string, SiteRecord>();
  for (const site of sites) {
    if (!site || site.isDeleted || !site.isLatestValidVersion || site.status === 'SUPERSEDED') {
      continue;
    }
    const stableId = site.originalRecordId || site.id;
    const prev = activeSitesMap.get(stableId);
    if (!prev || (site.version || 0) >= (prev.version || 0)) {
      activeSitesMap.set(stableId, site);
    }
  }
  const activeSites = Array.from(activeSitesMap.values());

  let incomePaise = 0;
  let grossBillingPaise = 0;
  let discountTotalPaise = 0;
  let totalTanksServiced = 0;
  for (const s of activeSites) {
    incomePaise += Math.round(Number(s.finalValuePaise) || 0);
    grossBillingPaise += Math.round(Number(s.billValuePaise) || 0);
    discountTotalPaise += Math.round(Number(s.discountPaise) || 0);
    totalTanksServiced += Math.max(0, Math.round(Number(s.totalTanks) || (Array.isArray(s.tanks) ? s.tanks.length : 0)));
  }

  // 2. Non-deleted daily account records deduplicated by entryDate (combined Official + Personal)
  const activeAccountsMap = new Map<string, DailyAccountsRecord>();
  for (const acc of accounts) {
    if (!acc || acc.isDeleted) continue;
    const prev = activeAccountsMap.get(acc.entryDate);
    if (!prev || (acc.revisionsCount || 0) >= (prev.revisionsCount || 0)) {
      activeAccountsMap.set(acc.entryDate, acc);
    }
  }
  const activeAccounts = Array.from(activeAccountsMap.values());

  let officialExpensePaise = 0;
  let personalExpensePaise = 0;
  for (const acc of activeAccounts) {
    const off = acc.official;
    const pers = acc.personal;

    let officialDayPaise = 0;
    if (off) {
      if (typeof off.totalOfficialPaise === 'number' && Number.isFinite(off.totalOfficialPaise)) {
        officialDayPaise = Math.round(off.totalOfficialPaise);
      } else {
        const salaryFallbackPaise =
          typeof off.staffSalaryPaise === 'number' && off.staffSalaryPaise > 0
            ? off.staffSalaryPaise
            : Array.isArray(off.salaryEntries)
              ? off.salaryEntries.reduce((sum, entry) => sum + (Number(entry.amountPaise) || 0), 0)
              : 0;
        officialDayPaise =
          (Number(off.refreshmentPaise) || 0) +
          (Number(off.transportPaise) || 0) +
          (Number(off.sparesHOPaise) || 0) +
          (Number(off.staffAttendanceExpensePaise) || 0) +
          salaryFallbackPaise;
      }
    }

    let personalDayPaise = 0;
    if (pers) {
      if (typeof pers.totalPersonalPaise === 'number' && Number.isFinite(pers.totalPersonalPaise)) {
        personalDayPaise = Math.round(pers.totalPersonalPaise);
      } else {
        personalDayPaise =
          (Number(pers.transportPaise) || 0) +
          (Number(pers.refreshmentPaise) || 0) +
          (Number(pers.groceriesVegMilkPaise) || 0) +
          (Number(pers.lunchDinnerPaise) || 0) +
          (Number(pers.otherPaise) || 0);
      }
    }

    officialExpensePaise += officialDayPaise;
    personalExpensePaise += personalDayPaise;
  }

  const expensePaise = officialExpensePaise + personalExpensePaise;
  const balancePaise = incomePaise - expensePaise;

  return {
    incomePaise,
    expensePaise,
    balancePaise,
    officialExpensePaise,
    personalExpensePaise,
    grossBillingPaise,
    discountTotalPaise,
    totalTanksServiced,
    incomeRupees: toRupees(incomePaise),
    expenseRupees: toRupees(expensePaise),
    balanceRupees: toRupees(balancePaise),
    activeSites,
    activeAccounts
  };
}

interface DashboardScreenProps {
  selectedYear: number;
  sites: SiteRecord[];
  allSites?: SiteRecord[];
  accounts: DailyAccountsRecord[];
  invoices?: InvoiceRecord[];
  customerCount?: number;
  branding?: BusinessBrandingConfig;
  onFetchAccountsForRange?: (startDate: string, endDate: string) => Promise<DailyAccountsRecord[]>;
  onOpenNewSiteModal: () => void;
  onOpenAccountsEntry: (date?: string) => void;
  onDownloadExcel: () => void;
  onNavigateToTab: (tab: ActiveTab) => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  selectedYear,
  sites,
  allSites,
  accounts,
  invoices = [],
  customerCount,
  branding = DEFAULT_BUSINESS_BRANDING,
  onFetchAccountsForRange,
  onOpenNewSiteModal,
  onOpenAccountsEntry,
  onDownloadExcel,
  onNavigateToTab
}) => {
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [filterMode, setFilterMode] = useState<'year' | 'month' | 'day'>('year');
  const todayIst = getKolkataDateString();
  const currentMonthIst = todayIst.slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState<string>(`${selectedYear}-${todayIst.slice(5, 7)}`);
  const [selectedDay, setSelectedDay] = useState<string>(todayIst);

  const filteredSites = useMemo(() => {
    if (filterMode === 'month') {
      return sites.filter((s) => s.workDate.startsWith(selectedMonth));
    }
    if (filterMode === 'day') {
      return sites.filter((s) => s.workDate === selectedDay);
    }
    return sites;
  }, [sites, filterMode, selectedMonth, selectedDay]);

  const filteredAccounts = useMemo(() => {
    if (filterMode === 'month') {
      return accounts.filter((a) => a.entryDate.startsWith(selectedMonth));
    }
    if (filterMode === 'day') {
      return accounts.filter((a) => a.entryDate === selectedDay);
    }
    return accounts;
  }, [accounts, filterMode, selectedMonth, selectedDay]);

  const summary = calculateDashboardFinancialSummary(filteredSites, filteredAccounts);
  const {
    incomeRupees,
    expenseRupees,
    balanceRupees,
    officialExpensePaise,
    personalExpensePaise,
    grossBillingPaise,
    discountTotalPaise,
    totalTanksServiced,
    activeSites,
    activeAccounts
  } = summary;

  const currentMonthSummary = useMemo(() => {
    const monthSites = (allSites || sites).filter((s) => s.workDate.startsWith(currentMonthIst));
    const monthAccounts = accounts.filter((a) => a.entryDate.startsWith(currentMonthIst));
    return calculateDashboardFinancialSummary(monthSites, monthAccounts);
  }, [allSites, sites, accounts, currentMonthIst]);

  const unbilledCount = useMemo(() => {
    const invoicedIds = new Set(invoices.filter((i) => !i.isDeleted).map((i) => i.stableSiteId));
    return activeSites.filter((s) => !invoicedIds.has(s.originalRecordId || s.id)).length;
  }, [activeSites, invoices]);

  return (
<<<<<<< HEAD
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      <div className="bg-gradient-to-r from-sky-700 via-sky-600 to-cyan-600 rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 lg:p-6 text-white shadow-lg shadow-sky-700/15 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0 w-full lg:w-auto">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mb-1">
            <span className="px-2 py-0.5 rounded-full text-[11px] sm:text-xs font-bold bg-white/20 text-white backdrop-blur whitespace-nowrap">
=======
    <div className="min-w-0 space-y-4 sm:space-y-5">
      
      <div className="bg-gradient-to-r from-sky-700 via-sky-600 to-cyan-600 rounded-2xl sm:rounded-3xl p-4 sm:p-6 text-white shadow-xl shadow-sky-700/15 flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/20 text-white backdrop-blur">
>>>>>>> origin/master
              Calendar Year {selectedYear}
            </span>
            <span className="text-[11px] sm:text-xs text-sky-100 flex items-center gap-1 whitespace-nowrap">
              <CheckCircle2 className="w-3.5 h-3.5 text-cyan-200 shrink-0" />
              <span>Real-time Active Ledger</span>
            </span>
          </div>
<<<<<<< HEAD
          <h1 className="text-lg sm:text-2xl lg:text-3xl font-black tracking-tight leading-tight">
=======
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight leading-tight">
>>>>>>> origin/master
            VWS Operations Cockpit
          </h1>
          <p className="text-[11px] sm:text-sm text-sky-100 mt-0.5 sm:mt-1 max-w-xl leading-snug">
            Live overview of water tank cleaning operations, customer billing, and operating expenditures.
          </p>
        </div>

<<<<<<< HEAD
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full lg:w-auto shrink-0">
=======
        <div className="grid w-full grid-cols-2 gap-2 xl:flex xl:w-auto">
>>>>>>> origin/master
          <button
            type="button"
            onClick={onOpenNewSiteModal}
<<<<<<< HEAD
            className="flex-1 lg:flex-none min-w-0 px-3 sm:px-4 py-2 sm:py-2.5 bg-white text-sky-800 hover:bg-sky-50 active:bg-sky-100 font-bold rounded-xl text-xs sm:text-sm shadow-sm transition-all flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">New Site Entry</span>
=======
            aria-label="+ New Site Entry"
            className="min-w-0 xl:flex-none px-3 sm:px-4 py-2.5 bg-white text-sky-800 hover:bg-sky-50 active:bg-sky-100 font-bold rounded-xl text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-1.5 leading-tight"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>New Site Entry</span>
>>>>>>> origin/master
          </button>
          <button
            type="button"
            onClick={() => onOpenAccountsEntry()}
<<<<<<< HEAD
            className="flex-1 lg:flex-none min-w-0 px-3 sm:px-4 py-2 sm:py-2.5 bg-sky-900/60 hover:bg-sky-900/80 active:bg-sky-950 font-bold rounded-xl text-xs sm:text-sm border border-white/20 transition-all flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Wallet className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">Daily Expense</span>
=======
            className="min-w-0 xl:flex-none px-3 sm:px-4 py-2.5 bg-sky-900/60 hover:bg-sky-900/80 active:bg-sky-950 font-bold rounded-xl text-xs sm:text-sm border border-white/20 transition-all flex items-center justify-center gap-1.5 leading-tight"
          >
            <Wallet className="w-4 h-4 shrink-0" />
            <span>Daily Expense</span>
>>>>>>> origin/master
          </button>
          <button
            type="button"
            onClick={onDownloadExcel}
<<<<<<< HEAD
            aria-label="Download Excel Workbook"
            title="Download Excel Workbook"
            className="shrink-0 p-2 sm:p-2.5 bg-white/10 hover:bg-white/20 active:bg-white/30 rounded-xl transition-colors border border-white/20 flex items-center justify-center"
=======
            className="col-span-2 justify-self-end p-2.5 bg-white/10 hover:bg-white/20 rounded-xl transition-colors border border-white/20 xl:col-span-1 xl:justify-self-auto"
            title="Download Excel Workbook"
            aria-label="Download Excel Workbook"
>>>>>>> origin/master
          >
            <Download className="w-4 h-4 text-white" />
          </button>
        </div>
      </div>

<<<<<<< HEAD
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-700 truncate">
              Financial Summary
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setIsPdfModalOpen(true)}
            aria-label="Download Financial Summary PDF"
            className="px-3 py-1.5 sm:px-3.5 sm:py-2 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white text-xs font-bold rounded-xl shadow-xs transition-colors inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Download PDF</span>
          </button>
        </div>

        <section
          aria-label="Financial Summary"
          data-testid="dashboard-financial-summary"
          style={{ fontFamily: "'Calibri', 'Carlito', 'Segoe UI', Arial, sans-serif" }}
          className="grid grid-cols-1 min-[520px]:grid-cols-3 gap-2.5 sm:gap-4"
        >
        <div
          data-testid="summary-card-income"
          className="bg-emerald-50/70 p-3 sm:p-4 lg:p-5 rounded-2xl border border-emerald-200 shadow-sm min-w-0 flex items-center justify-between min-[520px]:block gap-3"
        >
          <div className="flex items-center justify-between gap-2 min-[520px]:mb-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-emerald-900 truncate">
                  Income
                </div>
                <p className="text-[10px] sm:text-[11px] text-emerald-700/80 min-[520px]:hidden truncate">
                  Collected revenue
                </p>
              </div>
            </div>
          </div>
          <div className="text-right min-[520px]:text-left shrink-0 min-[520px]:shrink">
            <div className="text-base sm:text-xl lg:text-2xl font-black text-emerald-700 break-words tabular-nums">
              {formatIndianRupees(incomeRupees)}
            </div>
            <p className="hidden min-[520px]:block text-[11px] text-emerald-700/80 mt-1 truncate">
              Collected customer revenue
            </p>
          </div>
        </div>

        <div
          data-testid="summary-card-expense"
          className="bg-red-50/70 p-3 sm:p-4 lg:p-5 rounded-2xl border border-red-200 shadow-sm min-w-0 flex items-center justify-between min-[520px]:block gap-3"
        >
          <div className="flex items-center justify-between gap-2 min-[520px]:mb-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-red-100 text-red-700 flex items-center justify-center shrink-0">
                <TrendingDown className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-red-900 truncate">
                  Expense
                </div>
                <p className="text-[10px] sm:text-[11px] text-red-700/80 min-[520px]:hidden truncate">
                  Official &amp; personal
                </p>
              </div>
            </div>
          </div>
          <div className="text-right min-[520px]:text-left shrink-0 min-[520px]:shrink">
            <div className="text-base sm:text-xl lg:text-2xl font-black text-red-700 break-words tabular-nums">
              {formatIndianRupees(expenseRupees)}
            </div>
            <p className="hidden min-[520px]:block text-[11px] text-red-700/80 mt-1 truncate">
              Official &amp; personal expenses
            </p>
          </div>
        </div>

        <div
          data-testid="summary-card-balance"
          className="bg-sky-50/80 p-3 sm:p-4 lg:p-5 rounded-2xl border border-sky-200 shadow-sm min-w-0 flex items-center justify-between min-[520px]:block gap-3"
        >
          <div className="flex items-center justify-between gap-2 min-[520px]:mb-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                <Scale className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-sky-900 truncate">
                  Balance
                </div>
                <p className="text-[10px] sm:text-[11px] text-sky-700/80 min-[520px]:hidden truncate">
                  Income - Expense
                </p>
              </div>
            </div>
          </div>
          <div className="text-right min-[520px]:text-left shrink-0 min-[520px]:shrink">
            <div className="text-base sm:text-xl lg:text-2xl font-black text-sky-700 break-words tabular-nums">
              {formatIndianRupees(balanceRupees)}
            </div>
            <p className="hidden min-[520px]:block text-[11px] text-sky-700/80 mt-1 truncate">
              Income − Expense
            </p>
          </div>
=======
      <div className="grid min-w-0 grid-cols-2 lg:grid-cols-6 gap-3 sm:gap-4">
        
        <div className="min-w-0 bg-white p-3 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between gap-1 text-slate-600 mb-2">
            <span className="min-w-0 text-[11px] sm:text-xs font-semibold leading-tight">Total Sites</span>
            <Building2 className="w-4 h-4 shrink-0 text-sky-600" />
          </div>
          <div className="text-xl sm:text-2xl font-black text-slate-900 leading-tight">
            {totalSitesCount}
          </div>
          <p className="text-[11px] text-slate-500 mt-1 leading-tight">Active customer jobs</p>
        </div>

        <div className="min-w-0 bg-white p-3 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between gap-1 text-slate-600 mb-2">
            <span className="min-w-0 text-[11px] sm:text-xs font-semibold leading-tight">Gross Billing</span>
            <IndianRupee className="w-4 h-4 shrink-0 text-slate-600" />
          </div>
          <div className="break-words text-lg sm:text-xl font-black tracking-tight text-slate-900 leading-tight">
            {formatIndianRupees(grossBillRupees)}
          </div>
          <p className="text-[11px] text-slate-500 mt-1 leading-tight">Before discounts</p>
        </div>

        <div className="min-w-0 bg-white p-3 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between gap-1 text-slate-600 mb-2">
            <span className="min-w-0 text-[11px] sm:text-xs font-semibold leading-tight">Discounts</span>
            <Percent className="w-4 h-4 shrink-0 text-amber-600" />
          </div>
          <div className="break-words text-lg sm:text-xl font-black tracking-tight text-amber-700 leading-tight">
            {formatIndianRupees(discountsRupees)}
          </div>
          <p className="text-[11px] text-slate-500 mt-1 leading-tight">Concessions given</p>
        </div>

        <div className="min-w-0 bg-white p-3 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between gap-1 text-slate-600 mb-2">
            <span className="min-w-0 text-[11px] sm:text-xs font-semibold leading-tight">Net Billing</span>
            <Receipt className="w-4 h-4 shrink-0 text-emerald-600" />
          </div>
          <div className="break-words text-lg sm:text-xl font-black tracking-tight text-emerald-700 leading-tight">
            {formatIndianRupees(netBillingRupees)}
          </div>
          <p className="text-[11px] text-slate-500 mt-1 leading-tight">Final collected revenue</p>
>>>>>>> origin/master
        </div>
        </section>

<<<<<<< HEAD
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
              <span>Filter Metrics</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {(['year', 'month', 'day'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setFilterMode(mode)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                    filterMode === mode
                      ? 'bg-sky-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {mode === 'year' ? `Full Year (${selectedYear})` : mode === 'month' ? 'By Month' : 'By Date'}
                </button>
              ))}
              {filterMode === 'month' && (
                <input
                  type="month"
                  aria-label="Filter dashboard month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-slate-50 font-semibold"
                />
              )}
              {filterMode === 'day' && (
                <input
                  type="date"
                  aria-label="Filter dashboard date"
                  value={selectedDay}
                  onChange={(e) => setSelectedDay(e.target.value)}
                  className="px-2 py-1 text-xs border border-slate-200 rounded-lg bg-slate-50 font-semibold"
                />
              )}
            </div>
          </div>

          <div
            data-testid="dashboard-operational-metrics"
            className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3"
          >
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-500">Total Sites</div>
              <div className="text-base font-black text-slate-900 tabular-nums">{activeSites.length}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-500">Tanks Serviced</div>
              <div className="text-base font-black text-sky-700 tabular-nums">{totalTanksServiced}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-500">Gross Billing Value</div>
              <div className="text-sm sm:text-base font-black text-slate-900 tabular-nums">
                {formatIndianRupees(toRupees(grossBillingPaise))}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-500">Total Discounts</div>
              <div className="text-sm sm:text-base font-black text-amber-700 tabular-nums">
                {formatIndianRupees(toRupees(discountTotalPaise))}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-500">Official Expenses</div>
              <div className="text-sm font-black text-sky-800 tabular-nums">
                {formatIndianRupees(toRupees(officialExpensePaise))}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-500">Personal Expenses</div>
              <div className="text-sm font-black text-teal-700 tabular-nums">
                {formatIndianRupees(toRupees(personalExpensePaise))}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-500">
                Current Month ({currentMonthIst})
              </div>
              <div className="text-xs font-bold text-slate-800 tabular-nums">
                {currentMonthSummary.activeSites.length} sites •{' '}
                {formatIndianRupees(currentMonthSummary.incomeRupees)}
              </div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[10px] font-bold uppercase text-slate-500">Unbilled Active Sites</div>
              <div className="text-base font-black text-amber-700 tabular-nums">{unbilledCount}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigateToTab('customers')}
              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Customers{typeof customerCount === 'number' ? ` (${customerCount})` : ''}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateToTab('billing')}
              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Billing &amp; Invoices ({invoices.filter((i) => !i.isDeleted).length})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateToTab('reports')}
              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Full Reports</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
        <div className="bg-white p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm flex flex-col justify-between min-w-0">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center font-bold">
                  <Building2 className="w-4 h-4" />
                </div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
                  Site Details & Customer Ledger
                </h2>
=======
        <div className="min-w-0 bg-white p-3 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between gap-1 text-slate-600 mb-2">
            <span className="min-w-0 text-[11px] sm:text-xs font-semibold leading-tight">Official Expenses</span>
            <Wallet className="w-4 h-4 shrink-0 text-rose-600" />
          </div>
          <div className="break-words text-lg sm:text-xl font-black tracking-tight text-rose-700 leading-tight">
            {formatIndianRupees(officialExpensesRupees)}
          </div>
          <p className="text-[11px] text-slate-500 mt-1 leading-tight">Operating costs</p>
        </div>

        <div className="min-w-0 bg-white p-3 sm:p-4 rounded-xl sm:rounded-2xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between gap-1 text-slate-600 mb-2">
            <span className="min-w-0 text-[11px] sm:text-xs font-semibold leading-tight">Net Margin</span>
            <TrendingUp className="w-4 h-4 shrink-0 text-sky-600" />
          </div>
          <div className={`break-words text-lg sm:text-xl font-black tracking-tight leading-tight ${netMarginRupees >= 0 ? 'text-sky-700' : 'text-red-700'}`}>
            {formatIndianRupees(netMarginRupees)}
          </div>
          <p className="text-[11px] text-slate-500 mt-1 leading-tight">Revenue - Official</p>
        </div>

      </div>

      <div className="grid min-w-0 grid-cols-1 md:grid-cols-2 gap-4">
        
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="min-w-0 flex items-center gap-2">
                <div className="w-8 h-8 shrink-0 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center font-bold">
                  <Building2 className="w-4 h-4" />
                </div>
                <h2 className="min-w-0 font-bold text-sm text-slate-900 leading-tight">Site Details & Customer Ledger</h2>
>>>>>>> origin/master
              </div>
              <span className="text-[11px] sm:text-xs font-semibold text-slate-500 shrink-0 whitespace-nowrap">
                {activeSites.length} Records
              </span>
            </div>
<<<<<<< HEAD
            <p className="text-[11px] sm:text-xs text-slate-600 mb-3 sm:mb-4 leading-snug sm:leading-relaxed">
=======
            <p className="text-xs text-slate-600 mb-3 leading-relaxed">
>>>>>>> origin/master
              Customer site records, tank volume measurements (L*B*H in Feet, Litres), physical bill numbers, and Cash/Online billing history.
            </p>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => onNavigateToTab('sites')}
<<<<<<< HEAD
              className="flex-1 min-w-0 py-2 px-2.5 sm:px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition-colors truncate"
=======
              className="min-h-10 flex-1 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition-colors"
>>>>>>> origin/master
            >
              View Sites Table
            </button>
            <button
              type="button"
              onClick={onOpenNewSiteModal}
<<<<<<< HEAD
              className="shrink-0 py-2 px-3 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl transition-colors flex items-center gap-1 whitespace-nowrap"
=======
              className="min-h-10 shrink-0 py-2 px-3 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1"
>>>>>>> origin/master
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Add Entry</span>
            </button>
          </div>
        </div>

<<<<<<< HEAD
        <div className="bg-white p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm flex flex-col justify-between min-w-0">
          <div>
            <div className="flex items-center justify-between gap-2 mb-2 sm:mb-3">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center font-bold">
                  <Wallet className="w-4 h-4" />
                </div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 leading-snug">
                  Daily Accounts & Expenses
                </h2>
=======
        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="min-w-0 flex items-center gap-2">
                <div className="w-8 h-8 shrink-0 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center font-bold">
                  <Wallet className="w-4 h-4" />
                </div>
                <h2 className="min-w-0 font-bold text-sm text-slate-900 leading-tight">Daily Accounts & Expenses</h2>
>>>>>>> origin/master
              </div>
              <span className="text-[11px] sm:text-xs font-semibold text-slate-500 shrink-0 whitespace-nowrap">
                {activeAccounts.length} Days Logged
              </span>
            </div>
<<<<<<< HEAD
            <p className="text-[11px] sm:text-xs text-slate-600 mb-3 sm:mb-4 leading-snug sm:leading-relaxed">
=======
            <p className="text-xs text-slate-600 mb-3 leading-relaxed">
>>>>>>> origin/master
              Official operating expenses (attendance wages+tea+bata, transport, spares, salary) and combined household personal expenses.
            </p>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => onNavigateToTab('accounts')}
<<<<<<< HEAD
              className="flex-1 min-w-0 py-2 px-2.5 sm:px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition-colors truncate"
=======
              className="min-h-10 flex-1 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition-colors"
>>>>>>> origin/master
            >
              View Accounts Ledger
            </button>
            <button
              type="button"
              onClick={() => onOpenAccountsEntry()}
<<<<<<< HEAD
              className="shrink-0 py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl transition-colors flex items-center gap-1 whitespace-nowrap"
=======
              className="min-h-10 shrink-0 py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1"
>>>>>>> origin/master
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Add Expense</span>
            </button>
          </div>
        </div>
      </div>

<<<<<<< HEAD
      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm p-3.5 sm:p-5 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-3 sm:mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 text-sky-600 shrink-0" />
            <h3 className="font-bold text-slate-900 text-xs sm:text-sm truncate">Recent Customer Site Visits</h3>
=======
      <div className="min-w-0 bg-white rounded-2xl border border-slate-200 shadow-xs p-4">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-sky-600" />
            <h3 className="font-bold text-slate-900 text-sm">Recent Customer Site Visits</h3>
>>>>>>> origin/master
          </div>
          <button
            type="button"
            onClick={() => onNavigateToTab('sites')}
            className="text-xs font-bold text-sky-700 hover:underline shrink-0 whitespace-nowrap"
          >
            View All ({activeSites.length})
          </button>
        </div>

        {activeSites.length === 0 ? (
<<<<<<< HEAD
          <div className="text-center py-6 sm:py-8 text-slate-400 text-xs">
            No customer site entries logged for {selectedYear} yet. Tap &quot;New Site Entry&quot; to record a job.
=======
          <div className="flex flex-col items-center justify-center text-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6">
            <MapPin className="w-6 h-6 text-sky-600 mb-2" aria-hidden="true" />
            <p className="text-sm font-semibold text-slate-700">No customer site visits yet</p>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
              No customer site entries logged for {selectedYear}. Click "New Site Entry" to record a job.
            </p>
>>>>>>> origin/master
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {activeSites.slice(0, 5).map((s) => (
                <div key={s.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-slate-900 truncate">
                        {s.customerName}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {s.location}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-black text-slate-900">
                        {formatIndianRupees(toRupees(s.finalValuePaise))}
                      </div>
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                          s.paymentMode === 'Cash'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-sky-50 text-sky-700'
                        }`}
                      >
                        {s.paymentMode}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500">
                    <span>{s.workDate}</span>
                    <span>{s.totalTanks} {s.totalTanks === 1 ? 'Tank' : 'Tanks'}</span>
                    <span className="font-mono">Bill #{s.billNumber}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400 font-semibold">
                    <th className="pb-2">Date</th>
                    <th className="pb-2">Customer</th>
                    <th className="pb-2">Location</th>
                    <th className="pb-2">Tanks</th>
                    <th className="pb-2">Bill No.</th>
                    <th className="pb-2">Mode</th>
                    <th className="pb-2 text-right">Final Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activeSites.slice(0, 5).map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50/50">
                      <td className="py-2.5 font-medium text-slate-700 whitespace-nowrap">{s.workDate}</td>
                      <td className="py-2.5 font-bold text-slate-900">{s.customerName}</td>
                      <td className="py-2.5 text-slate-600">{s.location}</td>
                      <td className="py-2.5 text-slate-600 whitespace-nowrap">
                        {s.totalTanks} {s.totalTanks === 1 ? 'Tank' : 'Tanks'}
                      </td>
                      <td className="py-2.5 font-mono text-slate-600">{s.billNumber}</td>
                      <td className="py-2.5">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            s.paymentMode === 'Cash'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-sky-50 text-sky-700'
                          }`}
                        >
                          {s.paymentMode}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                        {formatIndianRupees(toRupees(s.finalValuePaise))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
      </div>

      <FinancialReportPdfModal
        isOpen={isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        selectedYear={selectedYear}
        sites={allSites || sites}
        accounts={accounts}
        branding={branding}
        onFetchAccountsForRange={onFetchAccountsForRange}
      />
    </div>
  );
};
