
import React, { useState, useMemo, useEffect } from 'react';
import { SiteRecord, BusinessBrandingConfig } from '../../types/database';
import { formatCustomerDisplayName } from '../../utils/customerPrefix';
import { formatTankRowMeasurementLabel } from '../../utils/tank';
import { toRupees, formatIndianRupees } from '../../utils/money';
import { formatIsoDateToDisplayDDMMYYYY, getKolkataDateString } from '../../utils/kolkataDate';
import { DateMonthArrowNavigator } from '../common/DateMonthArrowNavigator';
import { 
  Building2, 
  Search, 
  Plus, 
  MapPin, 
  Phone, 
  Edit3, 
  History, 
  Trash2, 
  ExternalLink,
  HardDrive,
  Users
} from 'lucide-react';

interface SiteListScreenProps {
  selectedYear: number;
  sites: SiteRecord[];
  allSites?: SiteRecord[];
  branding?: BusinessBrandingConfig;
  highlightedSiteId?: string | null;
  unmigratedSiteCount?: number;
  onMigrateCustomerIds?: () => Promise<void>;
  onClearHighlight?: () => void;
  onOpenNewSiteModal: () => void;
  onEditSite: (site: SiteRecord) => void;
  onViewHistory: (site: SiteRecord) => void;
  onDeleteSite: (siteId: string) => Promise<void>;
  onOpenRecycleBin?: () => void;
  onOpenCustomers?: () => void;
  onOpenBackup?: () => void;
}

export const SiteListScreen: React.FC<SiteListScreenProps> = ({
  selectedYear,
  sites,
  allSites,
  highlightedSiteId,
  onClearHighlight,
  onOpenNewSiteModal,
  onEditSite,
  onViewHistory,
  onDeleteSite,
  onOpenRecycleBin,
  onOpenCustomers,
  onOpenBackup
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const todayIst = getKolkataDateString();
  const [siteDateScope, setSiteDateScope] = useState<'all' | 'month' | 'day'>('all');
  const [siteNavDate, setSiteNavDate] = useState<string>(todayIst);
  const [siteNavMonth, setSiteNavMonth] = useState<string>(() => {
    const candidate = `${selectedYear}-${todayIst.slice(5, 7)}`;
    const maxMonth = todayIst.slice(0, 7);
    return candidate > maxMonth ? maxMonth : candidate;
  });

  useEffect(() => {
    if (!highlightedSiteId) return;
    setSearchQuery('');
    setSiteDateScope('all');

    const timer = setTimeout(() => {
      const targetEl = document.querySelector(`[data-site-id="${highlightedSiteId}"]`);
      if (targetEl && typeof targetEl.scrollIntoView === 'function') {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 100);

    return () => clearTimeout(timer);
  }, [highlightedSiteId]);

  const activeSites = useMemo(() => {
    return sites.filter((s) => s.isLatestValidVersion && !s.isDeleted);
  }, [sites]);

  const activeAllSites = useMemo(() => {
    const pool = allSites && allSites.length > 0 ? allSites : sites;
    return pool.filter((s) => s.isLatestValidVersion && !s.isDeleted);
  }, [allSites, sites]);

  const filteredSites = useMemo(() => {
    const basePool = siteDateScope === 'all' ? activeSites : activeAllSites;
    return basePool.filter((s) => {
      if (siteDateScope === 'month' && !s.workDate.startsWith(siteNavMonth)) {
        return false;
      }
      if (siteDateScope === 'day' && s.workDate !== siteNavDate) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesName =
          s.customerName.toLowerCase().includes(q) ||
          formatCustomerDisplayName(s.customerName, s.customerPrefix).toLowerCase().includes(q);
        const matchesPhone = s.contactNumber.toLowerCase().includes(q);
        const matchesLocation = s.location.toLowerCase().includes(q);
        const matchesBillNo = s.billNumber.toLowerCase().includes(q);
        return (
          matchesName ||
          matchesPhone ||
          matchesLocation ||
          matchesBillNo
        );
      }

      return true;
    });
  }, [activeSites, activeAllSites, siteDateScope, siteNavMonth, siteNavDate, searchQuery]);

  const handleDelete = async (site: SiteRecord) => {
    const billSuffix = site.billNumber?.trim() ? ` (Bill #${site.billNumber})` : '';
    const confirmText = `Are you sure you want to delete customer entry for "${site.customerName}"${billSuffix}?\n\nThis will send the record to the 30-day Recycle Bin, where it can be restored anytime.`;
    if (confirm(confirmText)) {
      setDeletingId(site.id);
      try {
        await onDeleteSite(site.id);
      } finally {
        setDeletingId(null);
      }
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3 sm:gap-4">
        <div className="w-full md:w-auto min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center font-bold">
              <Building2 className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900 leading-snug break-words min-w-0">
              Site Details
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {onOpenCustomers && (
            <button
              type="button"
              onClick={onOpenCustomers}
              className="px-3.5 py-2 sm:py-2.5 bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 font-bold rounded-xl text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Users className="w-4 h-4 shrink-0" />
              <span>Customers</span>
            </button>
          )}
          {onOpenBackup && (
            <button
              type="button"
              data-testid="site-list-backup-btn"
              onClick={onOpenBackup}
              aria-label="Open Backup"
              title="Backup"
              className="px-3.5 py-2 sm:py-2.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 font-bold rounded-xl text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <HardDrive className="w-4 h-4 shrink-0" />
              <span>Backup</span>
            </button>
          )}
          {onOpenRecycleBin && (
            <button
              type="button"
              onClick={onOpenRecycleBin}
              className="px-3.5 py-2 sm:py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-4 h-4 shrink-0" />
              <span>Recycle Bin</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenNewSiteModal}
            className="flex-1 md:flex-none px-4 py-2 sm:py-2.5 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-bold rounded-xl text-xs sm:text-sm shadow-sm shadow-sky-600/20 transition-all flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>New Customer Site Entry</span>
          </button>
        </div>
      </div>

      <div className="bg-white p-3 sm:p-3.5 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
        <div className="relative w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search name, phone, location, or bill no..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm focus:bg-white focus:border-sky-500 outline-none font-medium"
          />
        </div>

        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">
            Recent Site Visits
          </span>
          <DateMonthArrowNavigator
            selectedDate={siteNavDate}
            selectedMonth={siteNavMonth}
            maxDate={todayIst}
            activeScope={siteDateScope}
            onActivateScope={setSiteDateScope}
            allButtonLabel="All"
            dateFormatMode="dd-mmm"
            onSelectMonth={(nextMonth) => {
              setSiteNavMonth(nextMonth);
              if (siteNavDate.slice(0, 7) !== nextMonth) {
                const candidate = `${nextMonth}-01`;
                setSiteNavDate(candidate <= todayIst ? candidate : todayIst);
              }
              setSiteDateScope('month');
            }}
            onSelectDate={(nextDate) => {
              setSiteNavDate(nextDate);
              setSiteNavMonth(nextDate.slice(0, 7));
              setSiteDateScope('day');
            }}
            variant="light"
            testIdPrefix="site-list-nav"
          />
        </div>

      </div>

      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        {filteredSites.length === 0 ? (
          <div className="py-12 sm:py-16 px-4 text-center text-slate-400 text-xs sm:text-sm">
            {searchQuery
              ? 'No matching sites.'
              : `No sites for ${selectedYear}.`}
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {filteredSites.map((site) => {
                const billRupees = toRupees(site.billValuePaise);
                const discountRupees = toRupees(site.discountPaise);
                const extraChargesRupees = toRupees(site.extraChargesPaise || 0);
                const finalRupees = toRupees(site.finalValuePaise);
                const mapsUrl = typeof site.googleLocation === 'string'
                  ? site.googleLocation
                  : site.googleLocation?.mapsUrl;

                const isHighlighted = Boolean(highlightedSiteId && site.id === highlightedSiteId);

                return (
                  <div
                    key={site.id}
                    data-site-id={site.id}
                    className={`p-3.5 space-y-2.5 transition-colors ${
                      isHighlighted ? 'bg-sky-50/90 ring-2 ring-inset ring-sky-500' : ''
                    }`}
                  >
                    {isHighlighted && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-sky-100 text-sky-800 text-[11px] font-bold">
                        <span>Annual Service Reminder Selected Site</span>
                        {onClearHighlight && (
                          <button
                            type="button"
                            onClick={onClearHighlight}
                            className="text-sky-700 hover:underline"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-black text-slate-900 text-sm break-words">
                            {formatCustomerDisplayName(site.customerName, site.customerPrefix)}
                          </span>
                          <button
                            type="button"
                            onClick={() => onViewHistory(site)}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 ${
                              site.version > 1
                                ? 'bg-sky-100 text-sky-800 border border-sky-300'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            <span>v{site.version}</span>
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 mt-0.5">
                          <span className="font-semibold text-slate-700 tabular-nums">
                            {formatIsoDateToDisplayDDMMYYYY(site.workDate)}
                          </span>
                          <a
                            href={`tel:${site.contactNumber}`}
                            className="hover:text-sky-700 inline-flex items-center gap-1"
                          >
                            <Phone className="w-3 h-3 shrink-0" />
                            <span>{site.contactNumber}</span>
                          </a>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="font-black text-slate-900 text-sm">
                          {formatIndianRupees(finalRupees)}
                        </div>
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold mt-0.5 border ${
                            site.paymentMode === 'Cash'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : site.paymentMode === 'GPay'
                                ? 'bg-sky-50 text-sky-800 border-sky-200'
                                : site.paymentMode === 'Transfer'
                                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {site.paymentMode}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-slate-600 space-y-1 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-700 break-words">{site.location}</span>
                        {site.billNumber?.trim() && (
                          <span className="font-mono text-[11px] font-bold text-slate-700 shrink-0">
                            Bill #{site.billNumber}
                          </span>
                        )}
                      </div>
                      {mapsUrl && (
                        <a
                          href={mapsUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] text-sky-700 hover:underline inline-flex items-center gap-1"
                        >
                          <MapPin className="w-3 h-3 shrink-0" />
                          <span>Maps Link</span>
                          <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                        </a>
                      )}
                      <div className="text-[11px] text-slate-500 pt-0.5 space-y-1">
                        <div className="font-bold text-slate-700">
                          {site.totalTanks} {site.totalTanks === 1 ? 'Tank' : 'Tanks'}
                        </div>
                        {site.tanks.map((t, idx) => (
                          <div
                            key={t.tankIndex || idx}
                            data-testid="saved-site-tank-row"
                            className="flex items-center justify-between gap-2 bg-white/80 px-2 py-1 rounded border border-slate-200/60"
                          >
                            <span className="text-slate-700 break-words">
                              <strong className="text-slate-800">Tank {t.tankIndex || idx + 1}</strong>{' '}
                              <span className="px-1 py-0.5 rounded bg-sky-50 text-sky-800 font-bold text-[10px]">
                                {t.tankType}
                              </span>{' '}
                              <span>
                                {formatTankRowMeasurementLabel(t)}
                              </span>
                              {typeof t.ratePaise !== 'number' && (t.qty || 1) > 1 && (
                                <span className="font-semibold text-sky-700 ml-1">
                                  • {t.qty} Tanks
                                </span>
                              )}
                              {typeof t.ratePaise === 'number' && (
                                <span className="text-slate-600 font-semibold ml-1">
                                  • {formatIndianRupees(toRupees(t.ratePaise))} × {t.qty || 1} ={' '}
                                  {formatIndianRupees(toRupees(t.amountPaise ?? Math.round(t.ratePaise * (t.qty || 1))))}
                                </span>
                              )}
                            </span>
                            <span className="font-bold text-slate-800 tabular-nums shrink-0">
                              {t.capacityLitres.toLocaleString('en-IN')} L
                            </span>
                          </div>
                        ))}
                      </div>
                      {(discountRupees > 0 || extraChargesRupees > 0) && (
                        <div className="text-[10px] text-slate-400 pt-0.5">
                          Bill: {formatIndianRupees(billRupees)}
                          {discountRupees > 0 ? ` - Disc: ${formatIndianRupees(discountRupees)}` : ''}
                          {extraChargesRupees > 0 ? ` + Extra: ${formatIndianRupees(extraChargesRupees)}` : ''}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center justify-end gap-1.5 pt-0.5">
                      <button
                        type="button"
                        onClick={() => onEditSite(site)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-lg inline-flex items-center gap-1"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onViewHistory(site)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>History</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(site)}
                        disabled={deletingId === site.id}
                        className="px-2.5 py-1.5 text-xs font-semibold text-red-600 bg-red-50 hover:bg-red-100 rounded-lg inline-flex items-center gap-1 disabled:opacity-40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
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
                  <th className="py-3 px-4">Customer Details</th>
                  <th className="py-3 px-4">Location</th>
                  <th className="py-3 px-4">Tanks Cleaned</th>
                  <th className="py-3 px-4">Bill No.</th>
                  <th className="py-3 px-4">Mode</th>
                  <th className="py-3 px-4 text-right">Amount (₹)</th>
                  <th className="py-3 px-4 text-center">Version</th>
                  <th className="py-3 px-4 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredSites.map((site) => {
                  const billRupees = toRupees(site.billValuePaise);
                  const discountRupees = toRupees(site.discountPaise);
                  const extraChargesRupees = toRupees(site.extraChargesPaise || 0);
                  const finalRupees = toRupees(site.finalValuePaise);
                  const isHighlighted = Boolean(highlightedSiteId && site.id === highlightedSiteId);

                  return (
                    <tr
                      key={site.id}
                      data-site-id={site.id}
                      className={`transition-colors ${
                        isHighlighted
                          ? 'bg-sky-50 ring-2 ring-inset ring-sky-500'
                          : 'hover:bg-slate-50/70'
                      }`}
                    >
                      
                      <td className="py-3.5 px-4 font-bold text-slate-800 whitespace-nowrap tabular-nums">
                        {formatIsoDateToDisplayDDMMYYYY(site.workDate)}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-black text-slate-900 text-sm">
                          {formatCustomerDisplayName(site.customerName, site.customerPrefix)}
                        </div>
                        <a 
                          href={`tel:${site.contactNumber}`} 
                          className="text-slate-500 hover:text-sky-700 flex items-center gap-1 mt-0.5"
                        >
                          <Phone className="w-3 h-3" />
                          <span>{site.contactNumber}</span>
                        </a>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="text-slate-700 font-medium max-w-xs truncate">
                          {site.location}
                        </div>
                        {(() => {
                          const mapsUrl = typeof site.googleLocation === 'string'
                            ? site.googleLocation
                            : site.googleLocation?.mapsUrl;
                          if (!mapsUrl) return null;
                          return (
                            <a
                              href={mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] text-sky-700 hover:underline flex items-center gap-1 mt-0.5"
                            >
                              <MapPin className="w-3 h-3" />
                              <span>Maps Link</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          );
                        })()}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-bold text-slate-800">
                          {site.totalTanks} {site.totalTanks === 1 ? 'Tank' : 'Tanks'}
                        </div>
                        <div className="text-[11px] text-slate-500 space-y-1 mt-1">
                          {site.tanks.map((t, idx) => (
                            <div
                              key={t.tankIndex || idx}
                              data-testid="saved-site-tank-row"
                              className="flex items-center justify-between gap-2 bg-slate-50 px-2 py-0.5 rounded border border-slate-200/70 whitespace-nowrap"
                            >
                              <span>
                                <strong className="text-slate-700">Tank {t.tankIndex || idx + 1}</strong>{' '}
                                <span className="font-semibold text-sky-700">{t.tankType}</span>{' '}
                                <span>
                                  {formatTankRowMeasurementLabel(t)}
                                </span>
                                {typeof t.ratePaise !== 'number' && (t.qty || 1) > 1 && (
                                  <span className="font-semibold text-sky-700 ml-1">
                                    • {t.qty} Tanks
                                  </span>
                                )}
                                {typeof t.ratePaise === 'number' && (
                                  <span className="text-slate-600 font-semibold ml-1">
                                    • {formatIndianRupees(toRupees(t.ratePaise))} × {t.qty || 1} ={' '}
                                    {formatIndianRupees(toRupees(t.amountPaise ?? Math.round(t.ratePaise * (t.qty || 1))))}
                                  </span>
                                )}
                              </span>
                              <span className="font-bold text-slate-700 tabular-nums">
                                {t.capacityLitres.toLocaleString('en-IN')} L
                              </span>
                            </div>
                          ))}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono font-bold text-slate-700">
                        {site.billNumber?.trim() || '—'}
                      </td>

                      <td className="py-3.5 px-4">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                            site.paymentMode === 'Cash'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : site.paymentMode === 'GPay'
                                ? 'bg-sky-50 text-sky-800 border-sky-200'
                                : site.paymentMode === 'Transfer'
                                  ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                                  : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {site.paymentMode}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="font-black text-slate-900 text-sm">
                          {formatIndianRupees(finalRupees)}
                        </div>
                        {(discountRupees > 0 || extraChargesRupees > 0) && (
                          <div className="text-[10px] text-slate-400">
                            Bill: {formatIndianRupees(billRupees)}
                            {discountRupees > 0 ? ` - Disc: ${formatIndianRupees(discountRupees)}` : ''}
                            {extraChargesRupees > 0 ? ` + Extra: ${formatIndianRupees(extraChargesRupees)}` : ''}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <button
                          onClick={() => onViewHistory(site)}
                          title="View Version Audit Timeline"
                          className={`px-2 py-0.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1 transition-transform hover:scale-105 ${
                            site.version > 1 
                              ? 'bg-sky-100 text-sky-800 border border-sky-300' 
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          <span>v{site.version}</span>
                          {site.version > 1 && <span className="text-[10px]">(Corrected)</span>}
                        </button>
                      </td>

                      <td className="py-3.5 px-4 text-center">
                        <div className="flex items-center justify-center gap-1">
                          
                          <button
                            onClick={() => onEditSite(site)}
                            className="p-1.5 text-slate-500 hover:text-sky-700 hover:bg-sky-50 rounded-lg transition-colors"
                            title="Correct / Edit Entry (Creates Linked Version)"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => onViewHistory(site)}
                            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                            title="View Full Version Progression"
                          >
                            <History className="w-4 h-4" />
                          </button>

                          <button
                            onClick={() => handleDelete(site)}
                            disabled={deletingId === site.id}
                            className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-40"
                            title="Send to 30-Day Recycle Bin"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>

                        </div>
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
  );
};
