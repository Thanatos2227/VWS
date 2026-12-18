import React, { useEffect, useMemo, useState } from 'react';
import {
  BusinessBrandingConfig,
  CustomerRecord,
  DailyAccountsRecord,
  InvoicePaymentRecord,
  InvoiceRecord,
  NextDueReminderStateRecord,
  SiteRecord
} from '../../types/database';
import { formatCustomerDisplayName, normalizeCustomerPrefix } from '../../utils/customerPrefix';
import { buildNextDueTrackingData, NEXT_DUE_SOON_WINDOW_DAYS, type NextDueEntry } from '../../utils/nextDue';
import {
  buildOutstandingPaymentDues,
  buildSelectedDateActivity,
  type PaymentRecordInput
} from '../../utils/dashboardAnalytics';
import { NextDuePanel } from './NextDuePanel';
import { PendingDuesScreen } from './PendingDuesScreen';
import { InvoicePreviewModal } from '../billing/InvoicePreviewModal';
import { WhatsAppBillShareModal } from '../billing/WhatsAppBillShareModal';
import { applyBrandingToInvoice, resolveInvoiceForSite } from '../../services/invoiceService';
import { DEFAULT_BUSINESS_BRANDING } from '../../services/brandingService';
import type { CreateInvoicePaymentInput } from '../../repositories/interfaces';
import { toRupees, formatIndianRupees } from '../../utils/money';
import { getPaymentModeBadgeClass } from '../../constants/app';
import {
  canStepDateForward,
  formatIsoDateToDisplayDDMMYYYY,
  getKolkataDateString,
  getLocalCalendarDateString,
  shiftIsoDateByDays
} from '../../utils/kolkataDate';
import { DateMonthArrowNavigator } from '../common/DateMonthArrowNavigator';
import type { ActiveTab } from '../layout/AppLayout';
import {
  Building2,
  Wallet,
  TrendingUp,
  TrendingDown,
  Scale,
  Plus,
  Layers,
  Calendar,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  BellRing,
  CreditCard,
  Phone,
  ExternalLink,
  Eye,
  MessageCircle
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
  deletedSites?: SiteRecord[];
  accounts: DailyAccountsRecord[];
  invoices?: InvoiceRecord[];
  payments?: PaymentRecordInput[];
  paymentHistory?: InvoicePaymentRecord[];
  customers?: CustomerRecord[];
  branding?: BusinessBrandingConfig;
  customerCount?: number;
  nextDueReminderStates?: Record<string, Partial<NextDueReminderStateRecord>>;
  referenceDateIso?: string;
  initialDashboardTab?: 'overview' | 'next-due';
  onToggleNextDueReminderSent?: (entry: NextDueEntry) => void;
  onOpenPendingDues?: () => void;
  onRecordPayment?: (input: CreateInvoicePaymentInput & { siteId?: string }) => Promise<void>;
  onOpenSiteRecord?: (siteId: string, siteYear: number) => void;
  onOpenCustomerProfile?: (customerId: string) => void;
  onFetchAccountsForRange?: (startDate: string, endDate: string) => Promise<DailyAccountsRecord[]>;
  onOpenNewSiteModal: () => void;
  onOpenAccountsEntry: (date?: string) => void;
  onNavigateToTab: (tab: ActiveTab) => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  selectedYear,
  sites,
  allSites,
  deletedSites = [],
  accounts,
  invoices = [],
  payments = [],
  paymentHistory = [],
  customers = [],
  branding,
  nextDueReminderStates = {},
  referenceDateIso,
  initialDashboardTab = 'overview',
  onToggleNextDueReminderSent,
  onOpenPendingDues,
  onRecordPayment,
  onOpenSiteRecord,
  onOpenCustomerProfile,
  onFetchAccountsForRange,
  onOpenNewSiteModal,
  onOpenAccountsEntry,
  onNavigateToTab
}) => {
  const [dashboardTab, setDashboardTab] = useState<'overview' | 'next-due'>(initialDashboardTab);
  const [isPendingDuesModalOpen, setIsPendingDuesModalOpen] = useState<boolean>(false);
  const [pendingModalCollectKey, setPendingModalCollectKey] = useState<string | null>(null);
  const [viewingRecentInvoiceId, setViewingRecentInvoiceId] = useState<string | null>(null);
  const [sharingWhatsAppInvoiceId, setSharingWhatsAppInvoiceId] = useState<string | null>(null);
  const todayIst = referenceDateIso || getKolkataDateString();
  const todayLocalIso = referenceDateIso || getLocalCalendarDateString();
  const [selectedDay, setSelectedDay] = useState<string>(todayIst);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    const candidate = `${selectedYear}-${todayIst.slice(5, 7)}`;
    const maxMonth = todayIst.slice(0, 7);
    return candidate > maxMonth ? maxMonth : candidate;
  });
  const [recentSiteScope, setRecentSiteScope] = useState<'all' | 'month' | 'day'>('all');
  const [crossYearAccounts, setCrossYearAccounts] = useState<DailyAccountsRecord[]>([]);

  useEffect(() => {
    if (!onFetchAccountsForRange) return;
    const targetYear = Number(selectedDay.slice(0, 4));
    if (Number.isInteger(targetYear) && targetYear !== selectedYear) {
      let active = true;
      onFetchAccountsForRange(selectedDay, selectedDay)
        .then((rows) => {
          if (active && Array.isArray(rows)) {
            setCrossYearAccounts((prev) => {
              const map = new Map<string, DailyAccountsRecord>();
              for (const r of prev) map.set(r.entryDate, r);
              for (const r of rows) map.set(r.entryDate, r);
              return Array.from(map.values());
            });
          }
        })
        .catch(() => {
          // Non-fatal fallback
        });
      return () => {
        active = false;
      };
    }
  }, [selectedDay, selectedYear, onFetchAccountsForRange]);

  const combinedAccounts = useMemo(() => {
    const map = new Map<string, DailyAccountsRecord>();
    for (const a of crossYearAccounts) {
      if (a && !a.isDeleted) map.set(a.entryDate, a);
    }
    for (const a of accounts) {
      if (a && !a.isDeleted) map.set(a.entryDate, a);
    }
    return Array.from(map.values());
  }, [accounts, crossYearAccounts]);

  const updateSharedDate = (nextIsoDate: string) => {
    setSelectedDay(nextIsoDate);
    setSelectedMonth(nextIsoDate.slice(0, 7));
  };

  const stepSharedDate = (deltaDays: number) => {
    const nextDate = shiftIsoDateByDays(selectedDay, deltaDays, { maxDate: todayIst });
    updateSharedDate(nextDate);
  };

  const canStepSharedNextDate = canStepDateForward(selectedDay, todayIst);

  const effectiveSitePool = useMemo(
    () => (allSites && allSites.length > 0 ? allSites : sites),
    [allSites, sites]
  );

  const filteredSites = useMemo(
    () => effectiveSitePool.filter((s) => s.workDate === selectedDay),
    [effectiveSitePool, selectedDay]
  );

  const filteredAccounts = useMemo(
    () => combinedAccounts.filter((a) => a.entryDate === selectedDay),
    [combinedAccounts, selectedDay]
  );

  const yearSummary = calculateDashboardFinancialSummary(sites, accounts);
  const {
    incomeRupees,
    expenseRupees,
    balanceRupees,
    activeSites: yearActiveSites
  } = yearSummary;

  const filterSummary = calculateDashboardFinancialSummary(filteredSites, filteredAccounts);
  const {
    incomeRupees: filteredIncomeRupees,
    officialExpensePaise: filteredOfficialExpensePaise,
    personalExpensePaise: filteredPersonalExpensePaise,
    activeSites: filteredActiveSites
  } = filterSummary;

  const selectedDateActivity = useMemo(
    () =>
      buildSelectedDateActivity({
        selectedDate: selectedDay,
        sites: effectiveSitePool,
        accounts: combinedAccounts
      }),
    [selectedDay, effectiveSitePool, combinedAccounts]
  );

  const pendingDuesSummary = useMemo(
    () =>
      buildOutstandingPaymentDues({
        sites: effectiveSitePool,
        deletedSites,
        invoices,
        customers,
        payments
      }),
    [effectiveSitePool, deletedSites, invoices, customers, payments]
  );

  const allActiveSitesPool = useMemo(() => {
    return calculateDashboardFinancialSummary(effectiveSitePool, []).activeSites;
  }, [effectiveSitePool]);

  const nextDueSummary = useMemo(
    () =>
      buildNextDueTrackingData({
        sites: effectiveSitePool,
        customers,
        reminderStates: nextDueReminderStates,
        referenceDateIso: todayLocalIso,
        dueSoonWindowDays: NEXT_DUE_SOON_WINDOW_DAYS
      }),
    [effectiveSitePool, customers, nextDueReminderStates, todayLocalIso]
  );

  // Dashboard Next Due indicator displays Overdue & upcoming reminders due within the next 15 days only
  const nearDueEntries = useMemo(
    () => nextDueSummary.entries.filter((entry) => entry.daysUntilDue <= NEXT_DUE_SOON_WINDOW_DAYS),
    [nextDueSummary.entries]
  );

  const customerPrefixById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customers) {
      if (c && c.customerId && !c.isDeleted) {
        const p = normalizeCustomerPrefix(c.customerPrefix);
        if (p) map.set(c.customerId, p);
      }
    }
    return map;
  }, [customers]);

  const invoicePrefixBySiteId = useMemo(() => {
    const map = new Map<string, string>();
    for (const inv of invoices) {
      if (!inv || inv.isDeleted) continue;
      const p = normalizeCustomerPrefix(inv.customerPrefix);
      if (p) {
        map.set(inv.siteId, p);
        if (inv.stableSiteId) map.set(inv.stableSiteId, p);
      }
    }
    return map;
  }, [invoices]);

  const resolveSiteCustomerPrefix = useMemo(() => {
    return (site: SiteRecord) =>
      normalizeCustomerPrefix(site.customerPrefix) ||
      (site.customerId ? normalizeCustomerPrefix(customerPrefixById.get(site.customerId)) : '') ||
      normalizeCustomerPrefix(
        invoicePrefixBySiteId.get(site.originalRecordId || site.id) || invoicePrefixBySiteId.get(site.id)
      );
  }, [customerPrefixById, invoicePrefixBySiteId]);

  const recentDisplayedSites = useMemo(() => {
    if (recentSiteScope === 'month') {
      return allActiveSitesPool.filter((s) => s.workDate.startsWith(selectedMonth));
    }
    if (recentSiteScope === 'day') {
      return allActiveSitesPool.filter((s) => s.workDate === selectedDay);
    }
    return yearActiveSites.slice(0, 5);
  }, [recentSiteScope, selectedMonth, selectedDay, allActiveSitesPool, yearActiveSites]);

  const resolveInvoiceCustomerPrefix = useMemo(() => {
    return (inv: InvoiceRecord): InvoiceRecord => {
      const own = normalizeCustomerPrefix(inv.customerPrefix);
      const custP = inv.customerId ? normalizeCustomerPrefix(customerPrefixById.get(inv.customerId)) : '';
      const siteMatch = effectiveSitePool.find(
        (s) => s.id === inv.siteId || s.originalRecordId === inv.stableSiteId
      );
      const siteP = siteMatch ? normalizeCustomerPrefix(siteMatch.customerPrefix) : '';
      const resolved = own || siteP || custP;
      if (!resolved || resolved === own) {
        return own === (inv.customerPrefix || '') ? inv : { ...inv, customerPrefix: own };
      }
      return { ...inv, customerPrefix: resolved };
    };
  }, [customerPrefixById, effectiveSitePool]);

  const activeRecentViewInvoice = useMemo(
    () => {
      const found = viewingRecentInvoiceId
        ? invoices.find((inv) => !inv.isDeleted && inv.invoiceId === viewingRecentInvoiceId) || null
        : null;
      return found ? resolveInvoiceCustomerPrefix(found) : null;
    },
    [invoices, viewingRecentInvoiceId, resolveInvoiceCustomerPrefix]
  );

  const activeWhatsAppShareInvoice = useMemo(
    () => {
      const found = sharingWhatsAppInvoiceId
        ? invoices.find((inv) => !inv.isDeleted && inv.invoiceId === sharingWhatsAppInvoiceId) || null
        : null;
      return found ? resolveInvoiceCustomerPrefix(found) : null;
    },
    [invoices, sharingWhatsAppInvoiceId, resolveInvoiceCustomerPrefix]
  );

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      <div className="bg-gradient-to-r from-sky-700 via-sky-600 to-cyan-600 rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 lg:p-6 text-white shadow-lg shadow-sky-700/15 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3 sm:gap-4">
        <div className="min-w-0 w-full lg:w-auto">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 mb-1">
            <span className="px-2 py-0.5 rounded-full text-[11px] sm:text-xs font-bold bg-white/20 text-white backdrop-blur whitespace-nowrap">
              Calendar Year {selectedYear}
            </span>
          </div>
          <h1 className="text-lg sm:text-2xl lg:text-3xl font-black tracking-tight leading-tight">
            Dashboard
          </h1>
        </div>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full lg:w-auto shrink-0">
          <button
            type="button"
            onClick={onOpenNewSiteModal}
            className="flex-1 lg:flex-none min-w-0 px-3 sm:px-4 py-2 sm:py-2.5 bg-white text-sky-800 hover:bg-sky-50 active:bg-sky-100 font-bold rounded-xl text-xs sm:text-sm shadow-sm transition-all flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">New Site Entry</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenAccountsEntry()}
            className="flex-1 lg:flex-none min-w-0 px-3 sm:px-4 py-2 sm:py-2.5 bg-sky-900/60 hover:bg-sky-900/80 active:bg-sky-950 font-bold rounded-xl text-xs sm:text-sm border border-white/20 transition-all flex items-center justify-center gap-1 whitespace-nowrap"
          >
            <Wallet className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
            <span className="truncate">Daily Expense</span>
          </button>
          <button
            type="button"
            data-testid="dashboard-pending-payments-button"
            onClick={() => {
              if (onOpenPendingDues) {
                onOpenPendingDues();
              } else {
                setPendingModalCollectKey(null);
                setIsPendingDuesModalOpen(true);
              }
            }}
            aria-label="Open Pending Payment Details"
            title="Pending Payments"
            className="shrink-0 px-2.5 py-1.5 sm:px-3 sm:py-2 bg-amber-500/95 hover:bg-amber-500 active:bg-amber-600 text-white rounded-xl transition-colors border border-amber-300/60 shadow-xs inline-flex items-center gap-1.5 text-left"
          >
            <CreditCard className="w-4 h-4 shrink-0" />
            <div className="leading-tight">
              <div
                data-testid="dashboard-pending-payments-total"
                className="text-[11px] sm:text-xs font-black tabular-nums whitespace-nowrap"
              >
                {formatIndianRupees(pendingDuesSummary.totalOutstandingRupees)}
              </div>
              <div
                data-testid="dashboard-pending-payments-site-count"
                className="text-[10px] font-bold text-amber-50 whitespace-nowrap"
              >
                {pendingDuesSummary.items.length} {pendingDuesSummary.items.length === 1 ? 'Site' : 'Sites'} Pending
              </div>
            </div>
          </button>
          <button
            type="button"
            data-testid="dashboard-reminders-button"
            onClick={() => onNavigateToTab('reminders')}
            aria-label="Open Reminders"
            title="Reminders"
            className="shrink-0 p-2 sm:p-2.5 bg-white/15 hover:bg-white/25 active:bg-white/30 rounded-xl transition-colors border border-white/25 flex items-center justify-center"
          >
            <BellRing className="w-4 h-4 sm:w-5 sm:h-5 text-white" />
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-1.5 flex items-center gap-1.5">
        <button
          type="button"
          data-testid="dashboard-tab-overview"
          onClick={() => setDashboardTab('overview')}
          className={`flex-1 py-2 px-3 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
            dashboardTab === 'overview'
              ? 'bg-sky-600 text-white shadow-2xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Dashboard Overview
        </button>
        <button
          type="button"
          data-testid="dashboard-tab-next-due"
          onClick={() => setDashboardTab('next-due')}
          className={`flex-1 py-2 px-3 rounded-xl text-xs sm:text-sm font-bold transition-colors inline-flex items-center justify-center gap-1.5 ${
            dashboardTab === 'next-due'
              ? 'bg-sky-600 text-white shadow-2xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <CalendarClock className="w-4 h-4 shrink-0" />
          <span>Next Due</span>
          <span
            className={`px-1.5 py-0.5 rounded-full text-[10px] font-black tabular-nums ${
              dashboardTab === 'next-due'
                ? 'bg-white/20 text-white'
                : 'bg-sky-100 text-sky-800'
            }`}
          >
            {nearDueEntries.filter((e) => !e.isOverdue).length}
          </span>
          {nextDueSummary.overdueCount > 0 && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-black tabular-nums ${
                dashboardTab === 'next-due'
                  ? 'bg-red-500 text-white'
                  : 'bg-red-100 text-red-700'
              }`}
            >
              {nextDueSummary.overdueCount} Overdue
            </span>
          )}
        </button>
      </div>

      {dashboardTab === 'next-due' ? (
        <NextDuePanel
          summary={nextDueSummary}
          branding={branding}
          onOpenSiteRecord={onOpenSiteRecord}
          onOpenCustomerProfile={onOpenCustomerProfile}
          onToggleReminderSent={onToggleNextDueReminderSent}
        />
      ) : (
      <>
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-700 truncate">
              Financial Summary
            </h2>
          </div>
        </div>

        <section
          aria-label="Financial Summary"
          data-testid="dashboard-financial-summary"
          style={{ fontFamily: "'Calibri', 'Carlito', 'Segoe UI', Arial, sans-serif" }}
          className="grid grid-cols-3 gap-1.5 sm:gap-4"
        >
          {[
            {
              testId: 'summary-card-income',
              label: 'Income',
              value: formatIndianRupees(incomeRupees),
              Icon: TrendingUp,
              cardClass: 'bg-emerald-50 border-emerald-200',
              iconClass: 'bg-emerald-100 text-emerald-700',
              labelClass: 'text-emerald-950',
              valueClass: 'text-emerald-800'
            },
            {
              testId: 'summary-card-expense',
              label: 'Expense',
              value: formatIndianRupees(expenseRupees),
              Icon: TrendingDown,
              cardClass: 'bg-red-50/70 border-red-200',
              iconClass: 'bg-red-100 text-red-700',
              labelClass: 'text-red-900',
              valueClass: 'text-red-700'
            },
            {
              testId: 'summary-card-balance',
              label: 'Balance',
              value: formatIndianRupees(balanceRupees),
              Icon: Scale,
              cardClass: 'bg-indigo-50/80 border-indigo-200',
              iconClass: 'bg-indigo-100 text-indigo-700',
              labelClass: 'text-indigo-950',
              valueClass: 'text-indigo-800'
            }
          ].map(({ testId, label, value, Icon, cardClass, iconClass, labelClass, valueClass }) => (
            <div
              key={testId}
              data-testid={testId}
              className={`${cardClass} p-2 sm:p-4 lg:p-5 rounded-xl sm:rounded-2xl border shadow-sm min-w-0 flex flex-col justify-between gap-1.5 sm:gap-2`}
            >
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                <div
                  className={`w-5 h-5 sm:w-8 sm:h-8 rounded-lg sm:rounded-xl ${iconClass} flex items-center justify-center shrink-0`}
                >
                  <Icon className="w-3 h-3 sm:w-4 sm:h-4" />
                </div>
                <div className={`text-[11px] sm:text-sm font-bold ${labelClass} truncate`}>
                  {label}
                </div>
              </div>
              <div
                className={`text-xs min-[380px]:text-[13px] sm:text-xl lg:text-2xl font-black ${valueClass} break-words leading-tight tabular-nums`}
              >
                {value}
              </div>
            </div>
          ))}
        </section>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-700">
              <div className="flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-sky-600 shrink-0" />
                <span>Filter Metrics</span>
              </div>
              <div
                data-testid="dashboard-shared-date-nav"
                className="inline-flex items-center gap-1 bg-slate-100 border border-slate-200 rounded-lg px-1 py-0.5"
              >
                <button
                  type="button"
                  data-testid="dashboard-shared-prev-date"
                  aria-label="Previous date"
                  title="Previous date"
                  onClick={() => stepSharedDate(-1)}
                  className="p-1 rounded-md text-slate-700 hover:bg-white active:bg-slate-200 transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span
                  data-testid="filter-metrics-date-display"
                  className="px-1.5 py-0.5 text-[11px] font-extrabold text-slate-900 tabular-nums"
                >
                  {formatIsoDateToDisplayDDMMYYYY(selectedDay)}
                </span>
                <button
                  type="button"
                  data-testid="dashboard-shared-next-date"
                  aria-label="Next date"
                  title="Next date"
                  onClick={() => stepSharedDate(1)}
                  disabled={!canStepSharedNextDate}
                  className="p-1 rounded-md text-slate-700 hover:bg-white active:bg-slate-200 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div
            data-testid="dashboard-operational-metrics"
            className="grid grid-cols-2 gap-2.5 sm:gap-3"
          >
            <div
              data-testid="filter-metric-net-bill"
              className="p-2.5 sm:p-3 rounded-xl bg-orange-50 border border-orange-200"
            >
              <div className="text-[10px] font-bold uppercase text-orange-950">Net Bill</div>
              <div className="text-base font-black text-slate-900 tabular-nums">{filteredActiveSites.length}</div>
            </div>
            <div
              data-testid="filter-metric-amount"
              className="p-2.5 sm:p-3 rounded-xl bg-emerald-50 border border-emerald-200"
            >
              <div className="text-[10px] font-bold uppercase text-emerald-950">Income</div>
              <div className="text-sm sm:text-base font-black text-emerald-800 tabular-nums">
                {formatIndianRupees(filteredIncomeRupees)}
              </div>
            </div>
            <div
              data-testid="filter-metric-official-expense"
              className="p-2.5 sm:p-3 rounded-xl bg-sky-50 border border-sky-200"
            >
              <div className="text-[10px] font-bold uppercase text-sky-950">Official Expense</div>
              <div className="text-sm sm:text-base font-black text-sky-900 tabular-nums">
                {formatIndianRupees(toRupees(filteredOfficialExpensePaise))}
              </div>
            </div>
            <div
              data-testid="filter-metric-personal-expense"
              className="p-2.5 sm:p-3 rounded-xl bg-sky-50 border border-sky-200"
            >
              <div className="text-[10px] font-bold uppercase text-sky-950">Personal Expense</div>
              <div className="text-sm sm:text-base font-black text-sky-900 tabular-nums">
                {formatIndianRupees(toRupees(filteredPersonalExpensePaise))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <section
        data-testid="dashboard-selected-date-activity"
        aria-label={`Activity for ${formatIsoDateToDisplayDDMMYYYY(selectedDay)}`}
        className="space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-xs sm:text-sm font-black uppercase tracking-wider text-slate-800">
              Selected Date Summary — {formatIsoDateToDisplayDDMMYYYY(selectedDay)}
            </h2>
          </div>
          <span className="text-[11px] font-semibold text-slate-500">
            {selectedDateActivity.sites.length} Sites • Official {formatIndianRupees(selectedDateActivity.officialTotalRupees)} • Personal {formatIndianRupees(selectedDateActivity.personalTotalRupees)}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 sm:gap-4">
          <div
            data-testid="selected-date-sites-card"
            className="bg-orange-50 border border-orange-200 rounded-2xl p-3.5 sm:p-4 space-y-2.5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-orange-100 text-orange-700 flex items-center justify-center shrink-0">
                  <Building2 className="w-4 h-4" />
                </div>
                <h3 className="text-xs sm:text-sm font-black text-orange-950">
                  Site Entries ({selectedDateActivity.sites.length})
                </h3>
              </div>
              <span className="text-xs font-black text-emerald-800 tabular-nums">
                {formatIndianRupees(selectedDateActivity.siteBillTotalRupees)}
              </span>
            </div>

            {selectedDateActivity.sites.length === 0 ? (
              <div className="py-4 text-center text-xs text-orange-900/70 bg-white/70 rounded-xl border border-orange-100">
                No site entries recorded for {formatIsoDateToDisplayDDMMYYYY(selectedDay)}.
              </div>
            ) : (
              <div className="space-y-1.5">
                {selectedDateActivity.sites.map((site) => (
                  <div
                    key={site.id}
                    className="p-2.5 rounded-xl bg-white border border-orange-100 flex items-start justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">
                        {formatCustomerDisplayName(site.customerName, resolveSiteCustomerPrefix(site))}
                      </div>
                      <div className="text-[11px] text-slate-600 truncate">
                        Site #{site.siteNumber ?? site.sequenceNumber} • {site.location}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-black text-emerald-800 tabular-nums">
                        {formatIndianRupees(toRupees(site.finalValuePaise))}
                      </div>
                      <div className="text-[10px] font-semibold text-slate-500">
                        {site.paymentMode}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div
            data-testid="selected-date-official-expenses-card"
            className="bg-sky-50 border border-sky-200 rounded-2xl p-3.5 sm:p-4 space-y-2.5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </div>
                <h3 className="text-xs sm:text-sm font-black text-sky-950">
                  Official Expenses
                </h3>
              </div>
              <span className="text-xs font-black text-sky-900 tabular-nums">
                {formatIndianRupees(selectedDateActivity.officialTotalRupees)}
              </span>
            </div>

            {selectedDateActivity.officialExpenses.length === 0 ? (
              <div className="py-4 text-center text-xs text-sky-900/70 bg-white/70 rounded-xl border border-sky-100">
                No official expenses recorded for {formatIsoDateToDisplayDDMMYYYY(selectedDay)}.
              </div>
            ) : (
              <div className="space-y-1.5">
                {selectedDateActivity.officialExpenses.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl bg-white border border-sky-100 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-slate-800 truncate">{item.description}</span>
                    <span className="font-black text-sky-900 tabular-nums shrink-0">
                      {formatIndianRupees(item.amountRupees)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div
            data-testid="selected-date-personal-expenses-card"
            className="bg-sky-50 border border-sky-200 rounded-2xl p-3.5 sm:p-4 space-y-2.5 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                  <Wallet className="w-4 h-4" />
                </div>
                <h3 className="text-xs sm:text-sm font-black text-sky-950">
                  Personal Expenses
                </h3>
              </div>
              <span className="text-xs font-black text-sky-900 tabular-nums">
                {formatIndianRupees(selectedDateActivity.personalTotalRupees)}
              </span>
            </div>

            {selectedDateActivity.personalExpenses.length === 0 ? (
              <div className="py-4 text-center text-xs text-sky-900/70 bg-white/70 rounded-xl border border-sky-100">
                No personal expenses recorded for {formatIsoDateToDisplayDDMMYYYY(selectedDay)}.
              </div>
            ) : (
              <div className="space-y-1.5">
                {selectedDateActivity.personalExpenses.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl bg-white border border-sky-100 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-slate-800 truncate">{item.description}</span>
                    <span className="font-black text-sky-900 tabular-nums shrink-0">
                      {formatIndianRupees(item.amountRupees)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      <section
        data-testid="dashboard-pending-dues-section"
        aria-label="PENDING AMOUNT"
        className="bg-white rounded-2xl sm:rounded-3xl border border-amber-200 shadow-sm p-3.5 sm:p-5 space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-slate-900">PENDING AMOUNT</h2>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span
              data-testid="dashboard-pending-dues-total"
              className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 font-bold text-amber-900 tabular-nums"
            >
              PENDING AMOUNT: {formatIndianRupees(pendingDuesSummary.totalOutstandingRupees)}
            </span>
            <span
              data-testid="dashboard-pending-dues-sites-count"
              className="px-2.5 py-1 rounded-full bg-orange-50 border border-orange-200 font-bold text-orange-900 tabular-nums"
            >
              {pendingDuesSummary.items.length}{' '}
              {pendingDuesSummary.items.length === 1 ? 'Site' : 'Sites'}
            </span>
            <span
              data-testid="dashboard-pending-dues-customers-count"
              className="px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200 font-bold text-sky-900 tabular-nums"
            >
              {pendingDuesSummary.customerCount}{' '}
              {pendingDuesSummary.customerCount === 1 ? 'Customer' : 'Customers'}
            </span>
            <button
              type="button"
              data-testid="dashboard-view-all-pending-dues-btn"
              onClick={() => {
                if (onOpenPendingDues) {
                  onOpenPendingDues();
                } else {
                  setPendingModalCollectKey(null);
                  setIsPendingDuesModalOpen(true);
                }
              }}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px]"
            >
              View All PENDING AMOUNT
            </button>
          </div>
        </div>

        {pendingDuesSummary.items.length === 0 ? (
          <div
            data-testid="dashboard-pending-dues-empty"
            className="py-4 px-4 rounded-xl bg-emerald-50/50 border border-emerald-200 text-center text-xs font-semibold text-emerald-800"
          >
            All recorded bills are settled.
          </div>
        ) : (
          <div className="space-y-2">
            {pendingDuesSummary.items.slice(0, 5).map((due) => (
              <div
                key={due.dueKey}
                data-testid={`dashboard-pending-site-${due.dueKey}`}
                className="p-3 rounded-xl bg-amber-50/40 border border-amber-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-slate-900 text-sm">{due.customerDisplayName}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        due.status === 'PARTIALLY_PAID'
                          ? 'bg-amber-100 text-amber-900 border-amber-300'
                          : 'bg-red-100 text-red-800 border-red-200'
                      }`}
                    >
                      {due.statusLabel}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                    {due.siteNumber && <span className="font-semibold text-slate-800">Site #{due.siteNumber}</span>}
                    {due.location && <span>{due.location}</span>}
                    {due.receiptNumber && <span className="font-mono font-semibold">Receipt #{due.receiptNumber}</span>}
                    {due.contactNumber && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3 h-3 text-slate-400" />
                        {due.contactNumber}
                      </span>
                    )}
                    <span className="tabular-nums">{formatIsoDateToDisplayDDMMYYYY(due.invoiceDate)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <div className="text-right">
                    <div className="text-[10px] text-slate-500 uppercase font-bold">Bill Amount</div>
                    <div className="font-bold text-slate-800 tabular-nums">{formatIndianRupees(due.billTotalRupees)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-emerald-700 uppercase font-bold">Received</div>
                    <div className="font-bold text-emerald-700 tabular-nums">{formatIndianRupees(due.paidRupees)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-red-700 uppercase font-bold">Outstanding</div>
                    <div className="font-black text-red-700 tabular-nums">{formatIndianRupees(due.outstandingRupees)}</div>
                  </div>
                  {onRecordPayment && (
                    <button
                      type="button"
                      data-testid={`dashboard-collect-payment-${due.invoiceId || due.stableSiteId}`}
                      onClick={() => {
                        setPendingModalCollectKey(due.invoiceId || due.stableSiteId);
                        setIsPendingDuesModalOpen(true);
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] whitespace-nowrap"
                    >
                      Collect Payment
                    </button>
                  )}
                  {onOpenSiteRecord && (
                    <button
                      type="button"
                      onClick={() => onOpenSiteRecord(due.siteId, due.siteYear)}
                      className="px-2 py-1 rounded-lg bg-white hover:bg-sky-50 border border-slate-200 text-sky-800 font-bold text-[11px] inline-flex items-center gap-1"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Site</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {nearDueEntries.length > 0 && (
        <div
          data-testid="dashboard-next-due-overview-card"
          className="bg-white rounded-2xl sm:rounded-3xl border border-sky-200 shadow-sm p-3.5 sm:p-5 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
                <CalendarClock className="w-4 h-4" />
              </div>
              <h2 className="text-sm sm:text-base font-black text-slate-900">
                Next Due Reminders (15 Days)
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {nextDueSummary.overdueCount > 0 && (
                <div className="px-2.5 py-1 rounded-xl bg-red-50 border border-red-200 text-xs">
                  <span className="text-red-700 font-semibold">Overdue: </span>
                  <strong className="text-red-900 tabular-nums">{nextDueSummary.overdueCount}</strong>
                </div>
              )}
              <button
                type="button"
                data-testid="dashboard-open-next-due-btn"
                onClick={() => setDashboardTab('next-due')}
                className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl transition-colors whitespace-nowrap"
              >
                Open Next Due
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {nearDueEntries.slice(0, 6).map((entry) => (
              <div
                key={entry.dueEventKey}
                data-testid={`dashboard-near-due-${entry.dueEventKey}`}
                className="p-2.5 sm:p-3 rounded-xl bg-sky-50/50 border border-sky-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-slate-900 text-sm">{entry.customerDisplayName}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                        entry.isOverdue
                          ? 'bg-red-100 text-red-800 border-red-200'
                          : entry.daysUntilDue === 0
                            ? 'bg-amber-100 text-amber-900 border-amber-300'
                            : 'bg-sky-100 text-sky-800 border-sky-200'
                      }`}
                    >
                      {entry.statusLabel}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-800">Site #{entry.siteNumber}</span>
                    <span>{entry.serviceCycleLabel}</span>
                    {entry.siteAddress && <span>{entry.siteAddress}</span>}
                    {entry.contactNumber && (
                      <span className="inline-flex items-center gap-1">
                        <Phone className="w-3 h-3 text-slate-400" />
                        {entry.contactNumber}
                      </span>
                    )}
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-[10px] uppercase font-bold text-slate-500">Due Date</div>
                  <div className={`font-black tabular-nums ${entry.isOverdue ? 'text-red-700' : 'text-sky-900'}`}>
                    {formatIsoDateToDisplayDDMMYYYY(entry.nextDueDate)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div
        data-testid="recent-site-details-section"
        className="bg-orange-50/40 rounded-2xl sm:rounded-3xl border border-orange-200 shadow-sm p-3.5 sm:p-5 min-w-0 space-y-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <Layers className="w-4 h-4 text-orange-600 shrink-0" />
              <h3 className="font-bold text-orange-950 text-xs sm:text-sm truncate">Recent Site Visits</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigateToTab('sites')}
              className="text-xs font-bold text-orange-800 hover:underline shrink-0 whitespace-nowrap sm:hidden"
            >
              View All ({yearActiveSites.length})
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
            <DateMonthArrowNavigator
              selectedDate={selectedDay}
              selectedMonth={selectedMonth}
              maxDate={todayIst}
              activeScope={recentSiteScope}
              onActivateScope={(scope) => {
                setRecentSiteScope(scope);
              }}
              allButtonLabel="All"
              dateFormatMode="dd-mmm"
              onSelectMonth={(nextMonth) => {
                setSelectedMonth(nextMonth);
                if (selectedDay.slice(0, 7) !== nextMonth) {
                  const candidate = `${nextMonth}-01`;
                  setSelectedDay(candidate <= todayIst ? candidate : todayIst);
                }
                setRecentSiteScope('month');
              }}
              onSelectDate={(nextDate) => {
                updateSharedDate(nextDate);
                setRecentSiteScope('day');
              }}
              variant="light"
              testIdPrefix="recent-site-nav"
            />
            <button
              type="button"
              onClick={() => onNavigateToTab('sites')}
              className="hidden sm:inline-block text-xs font-bold text-orange-800 hover:underline shrink-0 whitespace-nowrap"
            >
              View All ({yearActiveSites.length})
            </button>
          </div>
        </div>

        {recentDisplayedSites.length === 0 ? (
          <div className="text-center py-6 sm:py-8 text-orange-900/70 text-xs bg-white/70 rounded-xl border border-orange-100">
            {recentSiteScope === 'day'
              ? `No site records for ${formatIsoDateToDisplayDDMMYYYY(selectedDay)}.`
              : recentSiteScope === 'month'
                ? `No site records for ${selectedMonth.slice(5, 7)}/${selectedMonth.slice(0, 4)}.`
                : `No site records for ${selectedYear}.`}
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {recentDisplayedSites.map((s) => {
                const savedInvoice = resolveInvoiceForSite(s, invoices);
                return (
                  <div key={s.id} className="py-2.5 first:pt-0 last:pb-0 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {formatCustomerDisplayName(s.customerName, resolveSiteCustomerPrefix(s))}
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
                          className={`inline-block px-1.5 py-0.5 rounded-full text-[10px] font-bold ${getPaymentModeBadgeClass(
                            s.paymentMode
                          )}`}
                        >
                          {s.paymentMode}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-500">
                      <span className="tabular-nums">{formatIsoDateToDisplayDDMMYYYY(s.workDate)}</span>
                      <span>{s.totalTanks} {s.totalTanks === 1 ? 'Tank' : 'Tanks'}</span>
                      {s.billNumber?.trim() && <span className="font-mono">Bill #{s.billNumber}</span>}
                    </div>
                    {savedInvoice && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          data-testid={`recent-site-view-bill-${s.id}`}
                          onClick={() => setViewingRecentInvoiceId(savedInvoice.invoiceId)}
                          className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Eye className="w-3 h-3" />
                          <span>View Bill</span>
                        </button>
                        <button
                          type="button"
                          data-testid={`recent-site-whatsapp-bill-${s.id}`}
                          onClick={() => setSharingWhatsAppInvoiceId(savedInvoice.invoiceId)}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <MessageCircle className="w-3 h-3" />
                          <span>Send Bill on WhatsApp</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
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
                    <th className="pb-2 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {recentDisplayedSites.map((s) => {
                    const savedInvoice = resolveInvoiceForSite(s, invoices);
                    return (
                      <tr key={s.id} className="hover:bg-slate-50/50">
                        <td className="py-2.5 font-medium text-slate-700 whitespace-nowrap tabular-nums">
                          {formatIsoDateToDisplayDDMMYYYY(s.workDate)}
                        </td>
                        <td className="py-2.5 font-bold text-slate-900">{formatCustomerDisplayName(s.customerName, resolveSiteCustomerPrefix(s))}</td>
                        <td className="py-2.5 text-slate-600">{s.location}</td>
                        <td className="py-2.5 text-slate-600 whitespace-nowrap">
                          {s.totalTanks} {s.totalTanks === 1 ? 'Tank' : 'Tanks'}
                        </td>
                        <td className="py-2.5 font-mono text-slate-600">{s.billNumber?.trim() || '—'}</td>
                        <td className="py-2.5">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${getPaymentModeBadgeClass(
                              s.paymentMode
                            )}`}
                          >
                            {s.paymentMode}
                          </span>
                        </td>
                        <td className="py-2.5 text-right font-bold text-slate-900 whitespace-nowrap">
                          {formatIndianRupees(toRupees(s.finalValuePaise))}
                        </td>
                        <td className="py-2.5 text-center whitespace-nowrap">
                          {savedInvoice ? (
                            <div className="inline-flex items-center justify-center gap-1.5">
                              <button
                                type="button"
                                data-testid={`recent-site-desktop-view-bill-${s.id}`}
                                onClick={() => setViewingRecentInvoiceId(savedInvoice.invoiceId)}
                                className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 text-[11px] font-bold inline-flex items-center gap-1"
                              >
                                <Eye className="w-3 h-3" />
                                <span>View Bill</span>
                              </button>
                              <button
                                type="button"
                                data-testid={`recent-site-desktop-whatsapp-bill-${s.id}`}
                                onClick={() => setSharingWhatsAppInvoiceId(savedInvoice.invoiceId)}
                                className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1"
                              >
                                <MessageCircle className="w-3 h-3" />
                                <span>Send Bill on WhatsApp</span>
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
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
      </>
      )}

      {isPendingDuesModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="View All PENDING AMOUNT"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto"
        >
          <div className="w-full max-w-3xl max-h-[92dvh] overflow-y-auto rounded-3xl bg-slate-50 p-3 sm:p-5 shadow-2xl border border-slate-200">
            <PendingDuesScreen
              sites={effectiveSitePool}
              deletedSites={deletedSites}
              invoices={invoices}
              customers={customers}
              payments={payments}
              paymentHistory={paymentHistory}
              initialCollectTargetKey={pendingModalCollectKey}
              onRecordPayment={onRecordPayment}
              onOpenSiteRecord={(siteId, siteYear) => {
                setIsPendingDuesModalOpen(false);
                setPendingModalCollectKey(null);
                onOpenSiteRecord?.(siteId, siteYear);
              }}
              onBackToDashboard={() => {
                setIsPendingDuesModalOpen(false);
                setPendingModalCollectKey(null);
              }}
            />
          </div>
        </div>
      )}

      <InvoicePreviewModal
        isOpen={activeRecentViewInvoice !== null}
        onClose={() => setViewingRecentInvoiceId(null)}
        invoice={activeRecentViewInvoice ? applyBrandingToInvoice(activeRecentViewInvoice, branding) : null}
        isDraftPreview={false}
        branding={branding || DEFAULT_BUSINESS_BRANDING}
        mode="invoice"
        onOpenSiteRecord={
          onOpenSiteRecord
            ? (inv) => {
                setViewingRecentInvoiceId(null);
                onOpenSiteRecord(inv.siteId, inv.siteYear);
              }
            : undefined
        }
      />

      <WhatsAppBillShareModal
        isOpen={activeWhatsAppShareInvoice !== null}
        invoice={activeWhatsAppShareInvoice}
        branding={branding}
        onClose={() => setSharingWhatsAppInvoiceId(null)}
      />
    </div>
  );
};
