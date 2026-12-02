
import React from 'react';
import { SiteRecord, DailyAccountsRecord } from '../../types/database';
import { toRupees, formatIndianRupees } from '../../utils/money';
import { 
  Building2, 
  Wallet, 
  TrendingUp, 
  Percent, 
  IndianRupee, 
  Receipt, 
  Plus, 
  Download, 
  CheckCircle2,
  Layers,
  MapPin
} from 'lucide-react';

interface DashboardScreenProps {
  selectedYear: number;
  sites: SiteRecord[];
  accounts: DailyAccountsRecord[];
  onOpenNewSiteModal: () => void;
  onOpenAccountsEntry: (date?: string) => void;
  onDownloadExcel: () => void;
  onNavigateToTab: (tab: 'sites' | 'accounts' | 'backup') => void;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  selectedYear,
  sites,
  accounts,
  onOpenNewSiteModal,
  onOpenAccountsEntry,
  onDownloadExcel,
  onNavigateToTab
}) => {
  const activeSites = sites.filter((s) => s.isLatestValidVersion && !s.isDeleted);
  const totalSitesCount = activeSites.length;

  let grossBillPaise = 0;
  let totalDiscountsPaise = 0;
  let netBillingPaise = 0;

  activeSites.forEach((s) => {
    grossBillPaise += s.billValuePaise;
    totalDiscountsPaise += s.discountPaise;
    netBillingPaise += s.finalValuePaise;
  });

  let totalOfficialExpensesPaise = 0;
  let totalPersonalExpensesPaise = 0;

  accounts.forEach((a) => {
    totalOfficialExpensesPaise += a.official.totalOfficialPaise;
    totalPersonalExpensesPaise += a.personal.totalPersonalPaise;
  });

  const netBusinessMarginPaise = netBillingPaise - totalOfficialExpensesPaise;

  const grossBillRupees = toRupees(grossBillPaise);
  const discountsRupees = toRupees(totalDiscountsPaise);
  const netBillingRupees = toRupees(netBillingPaise);
  const officialExpensesRupees = toRupees(totalOfficialExpensesPaise);
  const netMarginRupees = toRupees(netBusinessMarginPaise);

  return (
    <div className="min-w-0 space-y-4 sm:space-y-5">
      
      <div className="bg-gradient-to-r from-sky-700 via-sky-600 to-cyan-600 rounded-2xl sm:rounded-3xl p-4 sm:p-6 text-white shadow-xl shadow-sky-700/15 flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 mb-1">
            <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-white/20 text-white backdrop-blur">
              Calendar Year {selectedYear}
            </span>
            <span className="text-xs text-sky-100 flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-cyan-200" />
              Real-time Active Ledger
            </span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight leading-tight">
            VWS Operations Cockpit
          </h1>
          <p className="text-xs sm:text-sm text-sky-100 mt-1 max-w-xl">
            Live overview of water tank cleaning operations, customer billing, and operating expenditures.
          </p>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 xl:flex xl:w-auto">
          <button
            onClick={onOpenNewSiteModal}
            aria-label="+ New Site Entry"
            className="min-w-0 xl:flex-none px-3 sm:px-4 py-2.5 bg-white text-sky-800 hover:bg-sky-50 active:bg-sky-100 font-bold rounded-xl text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-1.5 leading-tight"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>New Site Entry</span>
          </button>
          <button
            onClick={() => onOpenAccountsEntry()}
            className="min-w-0 xl:flex-none px-3 sm:px-4 py-2.5 bg-sky-900/60 hover:bg-sky-900/80 active:bg-sky-950 font-bold rounded-xl text-xs sm:text-sm border border-white/20 transition-all flex items-center justify-center gap-1.5 leading-tight"
          >
            <Wallet className="w-4 h-4 shrink-0" />
            <span>Daily Expense</span>
          </button>
          <button
            onClick={onDownloadExcel}
            className="col-span-2 justify-self-end p-2.5 bg-white/10 hover:bg-white/20 rounded-xl transition-colors border border-white/20 xl:col-span-1 xl:justify-self-auto"
            title="Download Excel Workbook"
            aria-label="Download Excel Workbook"
          >
            <Download className="w-4 h-4 text-white" />
          </button>
        </div>
      </div>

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
        </div>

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
              </div>
              <span className="text-xs font-semibold text-slate-500">
                {activeSites.length} Records
              </span>
            </div>
            <p className="text-xs text-slate-600 mb-3 leading-relaxed">
              Customer site records, tank volume measurements (L*B*H in Feet, Litres), physical bill numbers, and Cash/Online billing history.
            </p>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
            <button
              onClick={() => onNavigateToTab('sites')}
              className="min-h-10 flex-1 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition-colors"
            >
              View Sites Table
            </button>
            <button
              onClick={onOpenNewSiteModal}
              className="min-h-10 shrink-0 py-2 px-3 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Entry</span>
            </button>
          </div>
        </div>

        <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="min-w-0 flex items-center gap-2">
                <div className="w-8 h-8 shrink-0 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center font-bold">
                  <Wallet className="w-4 h-4" />
                </div>
                <h2 className="min-w-0 font-bold text-sm text-slate-900 leading-tight">Daily Accounts & Expenses</h2>
              </div>
              <span className="text-xs font-semibold text-slate-500">
                {accounts.length} Days Logged
              </span>
            </div>
            <p className="text-xs text-slate-600 mb-3 leading-relaxed">
              Official operating expenses (attendance wages+tea+bata, transport, spares, salary) and combined household personal expenses.
            </p>
          </div>

          <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
            <button
              onClick={() => onNavigateToTab('accounts')}
              className="min-h-10 flex-1 py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-xl transition-colors"
            >
              View Accounts Ledger
            </button>
            <button
              onClick={() => onOpenAccountsEntry()}
              className="min-h-10 shrink-0 py-2 px-3 bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Expense</span>
            </button>
          </div>
        </div>

      </div>

      <div className="min-w-0 bg-white rounded-2xl border border-slate-200 shadow-xs p-4">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-sky-600" />
            <h3 className="font-bold text-slate-900 text-sm">Recent Customer Site Visits</h3>
          </div>
          <button
            onClick={() => onNavigateToTab('sites')}
            className="text-xs font-bold text-sky-700 hover:underline"
          >
            View All ({activeSites.length})
          </button>
        </div>

        {activeSites.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6">
            <MapPin className="w-6 h-6 text-sky-600 mb-2" aria-hidden="true" />
            <p className="text-sm font-semibold text-slate-700">No customer site visits yet</p>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
              No customer site entries logged for {selectedYear}. Click "New Site Entry" to record a job.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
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
                    <td className="py-2.5 font-medium text-slate-700">{s.workDate}</td>
                    <td className="py-2.5 font-bold text-slate-900">{s.customerName}</td>
                    <td className="py-2.5 text-slate-600">{s.location}</td>
                    <td className="py-2.5 text-slate-600">
                      {s.totalTanks} {s.totalTanks === 1 ? 'Tank' : 'Tanks'}
                    </td>
                    <td className="py-2.5 font-mono text-slate-600">{s.billNumber}</td>
                    <td className="py-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        s.paymentMode === 'Cash' 
                          ? 'bg-emerald-50 text-emerald-700' 
                          : 'bg-sky-50 text-sky-700'
                      }`}>
                        {s.paymentMode}
                      </span>
                    </td>
                    <td className="py-2.5 text-right font-bold text-slate-900">
                      {formatIndianRupees(toRupees(s.finalValuePaise))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </div>
  );
};
