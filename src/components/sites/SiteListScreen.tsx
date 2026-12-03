
import React, { useState, useMemo, useEffect } from 'react';
import { SiteRecord, BusinessBrandingConfig } from '../../types/database';
import { toRupees, formatIndianRupees } from '../../utils/money';
import { DateRangeExportBar } from '../common/DateRangeExportBar';
import {
  downloadCustomerDetailsRangeExcel,
  filterActiveSitesByDateRange
} from '../../services/excelService';
import { downloadCustomerDetailsRangePdf } from '../../services/pdfService';
import { DEFAULT_BUSINESS_BRANDING } from '../../services/brandingService';
import { 
  Building2, 
  Search, 
  Plus, 
  Filter, 
  MapPin, 
  Phone, 
  Edit3, 
  History, 
  Trash2, 
  ExternalLink,
<<<<<<< HEAD
  Copy,
  Check,
  Sparkles,
  Loader2
=======
  Bell
>>>>>>> origin/master
} from 'lucide-react';

interface SiteListScreenProps {
  selectedYear: number;
  sites: SiteRecord[];
  branding?: BusinessBrandingConfig;
  highlightedSiteId?: string | null;
  unmigratedSiteCount?: number;
  onMigrateCustomerIds?: () => Promise<void>;
  onClearHighlight?: () => void;
  onOpenNewSiteModal: () => void;
  onEditSite: (site: SiteRecord) => void;
  onViewHistory: (site: SiteRecord) => void;
  onDeleteSite: (siteId: string) => Promise<void>;
  onConfigureReminder?: (site: SiteRecord) => void;
}

export const SiteListScreen: React.FC<SiteListScreenProps> = ({
  selectedYear,
  sites,
  branding = DEFAULT_BUSINESS_BRANDING,
  highlightedSiteId,
  unmigratedSiteCount = 0,
  onMigrateCustomerIds,
  onClearHighlight,
  onOpenNewSiteModal,
  onEditSite,
  onViewHistory,
  onDeleteSite,
  onConfigureReminder
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [filterPaymentMode, setFilterPaymentMode] = useState<'All' | 'Cash' | 'Online'>('All');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedCustomerId, setCopiedCustomerId] = useState<string | null>(null);
  const [migratingIds, setMigratingIds] = useState<boolean>(false);
  const [migrationBannerMsg, setMigrationBannerMsg] = useState<string | null>(null);

  const handleCopyCustomerId = async (custId: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(custId);
      }
      setCopiedCustomerId(custId);
      setTimeout(() => setCopiedCustomerId((prev) => (prev === custId ? null : prev)), 2000);
    } catch {
      // Clipboard blocked in non-secure context; ignore gracefully
    }
  };

  const handleRunMigration = async () => {
    if (!onMigrateCustomerIds) return;
    setMigratingIds(true);
    setMigrationBannerMsg(null);
    try {
      await onMigrateCustomerIds();
      setMigrationBannerMsg('Customer IDs assigned safely to existing site records.');
    } catch (err) {
      setMigrationBannerMsg(
        err instanceof Error ? err.message : 'Failed to migrate existing Customer IDs.'
      );
    } finally {
      setMigratingIds(false);
    }
  };

  useEffect(() => {
    if (!highlightedSiteId) return;
    setSearchQuery('');
    setFilterPaymentMode('All');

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

  const filteredSites = useMemo(() => {
    return activeSites.filter((s) => {
      if (filterPaymentMode !== 'All' && s.paymentMode !== filterPaymentMode) {
        return false;
      }

      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const matchesCustomerId = (s.customerId || '').toLowerCase().includes(q);
        const matchesName = s.customerName.toLowerCase().includes(q);
        const matchesPhone = s.contactNumber.toLowerCase().includes(q);
        const matchesLocation = s.location.toLowerCase().includes(q);
        const matchesBillNo = s.billNumber.toLowerCase().includes(q);
        return (
          matchesCustomerId ||
          matchesName ||
          matchesPhone ||
          matchesLocation ||
          matchesBillNo
        );
      }

      return true;
    });
  }, [activeSites, searchQuery, filterPaymentMode]);

  const handleDelete = async (site: SiteRecord) => {
    const confirmText = `Are you sure you want to delete customer entry for "${site.customerName}" (Bill #${site.billNumber})?\n\nThis will send the record to the 30-day Recycle Bin, where it can be restored anytime.`;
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
              Site Details & Billing Ledger
            </h1>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1 break-words">
            Active customer sites for Year {selectedYear} • {activeSites.length} Active Records
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenNewSiteModal}
          className="w-full md:w-auto px-4 py-2 sm:py-2.5 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white font-bold rounded-xl text-xs sm:text-sm shadow-sm shadow-sky-600/20 transition-all flex items-center justify-center gap-1.5 whitespace-nowrap"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span>New Customer Site Entry</span>
        </button>
      </div>

      <div className="bg-white p-3 sm:p-3.5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center gap-2.5 sm:gap-3">
        
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            placeholder="Search Customer ID (VWS-CUS-...), name, phone, location, or bill no..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm focus:bg-white focus:border-sky-500 outline-none font-medium"
          />
        </div>

        <div className="flex items-center gap-1.5 w-full sm:w-auto shrink-0">
          <Filter className="w-3.5 h-3.5 text-slate-400 hidden sm:inline" />
          <span className="text-xs font-bold text-slate-600 hidden sm:inline">Mode:</span>
          <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-xl w-full sm:w-auto">
            {(['All', 'Cash', 'Online'] as const).map((mode) => (
              <button
                key={mode}
                onClick={() => setFilterPaymentMode(mode)}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-colors ${
                  filterPaymentMode === mode
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

      </div>

      {unmigratedSiteCount > 0 && onMigrateCustomerIds && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="text-xs text-amber-900">
            <span className="font-bold">
              {unmigratedSiteCount} existing site {unmigratedSiteCount === 1 ? 'record does' : 'records do'} not have a permanent Customer ID yet.
            </span>{' '}
            Run safe migration to assign sequential <span className="font-mono font-bold">VWS-CUS-XXXXXX</span> IDs without overwriting any existing customer details.
            {migrationBannerMsg && (
              <div className="mt-1 font-semibold text-sky-800">{migrationBannerMsg}</div>
            )}
          </div>
          <button
            type="button"
            onClick={handleRunMigration}
            disabled={migratingIds}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-xl inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            {migratingIds ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            <span>{migratingIds ? 'Assigning IDs...' : 'Assign Customer IDs'}</span>
          </button>
        </div>
      )}

      <DateRangeExportBar
        key={`sites-export-${selectedYear}`}
        title="Customer Details Date-Range Export"
        subtitle="Export active site billing & tank records (excludes superseded versions) in Calibri Excel or Landscape A4 PDF."
        defaultStartDate={`${selectedYear}-01-01`}
        defaultEndDate={`${selectedYear}-12-31`}
        matchingCount={(start, end) => filterActiveSitesByDateRange(sites, start, end).length}
        onExportExcel={(start, end) => downloadCustomerDetailsRangeExcel(sites, start, end, branding)}
        onExportPdf={(start, end) => downloadCustomerDetailsRangePdf(sites, start, end, branding)}
      />

      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        {filteredSites.length === 0 ? (
          <div className="py-12 sm:py-16 px-4 text-center text-slate-400 text-xs sm:text-sm">
            {searchQuery || filterPaymentMode !== 'All' 
              ? 'No matching customer sites found for your filter criteria.' 
              : `No customer site entries logged for ${selectedYear} yet.`}
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {filteredSites.map((site) => {
                const billRupees = toRupees(site.billValuePaise);
                const discountRupees = toRupees(site.discountPaise);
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
                        {site.customerId && (
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">
                              {site.customerId}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyCustomerId(site.customerId!)}
                              aria-label={`Copy Customer ID ${site.customerId}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700"
                            >
                              {copiedCustomerId === site.customerId ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600" />
                                  <span className="text-emerald-700">Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-black text-slate-900 text-sm break-words">
                            {site.customerName}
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
                          <span className="font-semibold text-slate-700">{site.workDate}</span>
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
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold mt-0.5 ${
                          site.paymentMode === 'Cash'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-sky-50 text-sky-800 border border-sky-200'
                        }`}>
                          {site.paymentMode}
                        </span>
                      </div>
                    </div>

                    <div className="text-xs text-slate-600 space-y-1 bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-700 break-words">{site.location}</span>
                        <span className="font-mono text-[11px] font-bold text-slate-700 shrink-0">
                          Bill #{site.billNumber}
                        </span>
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
                      <div className="text-[11px] text-slate-500 pt-0.5 space-y-0.5">
                        <div className="font-bold text-slate-700">
                          {site.totalTanks} {site.totalTanks === 1 ? 'Tank' : 'Tanks'}
                        </div>
                        {site.tanks.map((t, idx) => (
                          <div key={idx} className="break-words">
                            <span className="font-semibold text-slate-600">{t.tankType}:</span> {t.length}x{t.breadth}x{t.height} ft ({t.capacityLitres.toLocaleString('en-IN')} L)
                          </div>
                        ))}
                      </div>
                      {discountRupees > 0 && (
                        <div className="text-[10px] text-slate-400 pt-0.5">
                          Bill: {formatIndianRupees(billRupees)} - Disc: {formatIndianRupees(discountRupees)}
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
                      
                      <td className="py-3.5 px-4 font-bold text-slate-800 whitespace-nowrap">
                        {site.workDate}
                      </td>

                      <td className="py-3.5 px-4">
                        {site.customerId && (
                          <div className="flex items-center gap-1 mb-1">
                            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">
                              {site.customerId}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyCustomerId(site.customerId!)}
                              aria-label={`Copy Customer ID ${site.customerId}`}
                              className="p-0.5 text-slate-500 hover:text-sky-700 rounded"
                              title="Copy Customer ID"
                            >
                              {copiedCustomerId === site.customerId ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        )}
                        <div className="font-black text-slate-900 text-sm">
                          {site.customerName}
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
                        <div className="text-[11px] text-slate-500 space-y-0.5 mt-0.5">
                          {site.tanks.map((t, idx) => (
                            <div key={idx} className="whitespace-nowrap">
                              <span className="font-semibold text-slate-600">{t.tankType}:</span> {t.length}x{t.breadth}x{t.height} ft ({t.capacityLitres.toLocaleString('en-IN')} L)
                            </div>
                          ))}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 font-mono font-bold text-slate-700">
                        {site.billNumber}
                      </td>

                      <td className="py-3.5 px-4">
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                          site.paymentMode === 'Cash'
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-sky-50 text-sky-800 border border-sky-200'
                        }`}>
                          {site.paymentMode}
                        </span>
                      </td>

                      <td className="py-3.5 px-4 text-right">
                        <div className="font-black text-slate-900 text-sm">
                          {formatIndianRupees(finalRupees)}
                        </div>
                        {discountRupees > 0 && (
                          <div className="text-[10px] text-slate-400">
                            Bill: {formatIndianRupees(billRupees)} - Disc: {formatIndianRupees(discountRupees)}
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

                          {onConfigureReminder && (
                            <button
                              onClick={() => onConfigureReminder(site)}
                              className="p-1.5 text-slate-500 hover:text-sky-700 hover:bg-sky-50 rounded-lg transition-colors"
                              title="Configure Service Reminder"
                              aria-label="Configure Service Reminder"
                            >
                              <Bell className="w-4 h-4" />
                            </button>
                          )}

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
