import React, { useMemo, useState } from 'react';
import {
  BusinessBrandingConfig,
  InvoiceRecord,
  SiteRecord
} from '../../types/database';
import {
  buildInvoicePreviewFromSite,
  buildStableInvoiceId,
  generateInvoiceForSite
} from '../../services/invoiceService';
import { CustomerDirectoryEntry } from '../../services/customerService';
import { downloadInvoicePdf } from '../../services/pdfService';
import { describeFileSaveOutcome } from '../../utils/fileDownloader';
import { formatIndianRupees, toRupees } from '../../utils/money';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import {
  Receipt,
  Search,
  Eye,
  Download,
  Loader2,
  Building2,
  FilePlus2,
  CheckCircle2,
  Settings,
  AlertTriangle,
  Copy,
  Check,
  UserCheck,
  History,
  X
} from 'lucide-react';

interface BillingScreenProps {
  sites: SiteRecord[];
  invoices: InvoiceRecord[];
  customerDirectory?: CustomerDirectoryEntry[];
  branding: BusinessBrandingConfig;
  onOpenSiteRecord: (siteId: string, siteYear: number) => void;
  onOpenBrandingSettings: () => void;
}

export const BillingScreen: React.FC<BillingScreenProps> = ({
  sites,
  invoices,
  customerDirectory = [],
  branding,
  onOpenSiteRecord,
  onOpenBrandingSettings
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'generated' | 'unbilled'>('generated');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [copiedCustomerId, setCopiedCustomerId] = useState<string | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceRecord | null>(null);
  const [previewSite, setPreviewSite] = useState<SiteRecord | null>(null);
  const [isDraftPreview, setIsDraftPreview] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);

  const handleCopyCustomerId = async (custId: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(custId);
      }
      setCopiedCustomerId(custId);
      setTimeout(() => setCopiedCustomerId((prev) => (prev === custId ? null : prev)), 2000);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  const activeSites = useMemo(
    () => sites.filter((s) => s.isLatestValidVersion && !s.isDeleted),
    [sites]
  );

  const invoiceByStableSiteId = useMemo(() => {
    const map = new Map<string, InvoiceRecord>();
    for (const inv of invoices) {
      if (!inv.isDeleted) {
        map.set(inv.stableSiteId, inv);
      }
    }
    return map;
  }, [invoices]);

  const unbilledSites = useMemo(
    () =>
      activeSites
        .filter((s) => !invoiceByStableSiteId.has(s.originalRecordId || s.id))
        .sort((a, b) => b.workDate.localeCompare(a.workDate)),
    [activeSites, invoiceByStableSiteId]
  );

  const activeInvoices = useMemo(
    () => invoices.filter((inv) => !inv.isDeleted),
    [invoices]
  );

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeInvoices.filter((inv) => {
      if (!q) return true;
      return (
        (inv.customerId || '').toLowerCase().includes(q) ||
        inv.invoiceNumber.toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.invoiceDate.toLowerCase().includes(q) ||
        inv.customerLocation.toLowerCase().includes(q) ||
        (inv.customerContact || '').toLowerCase().includes(q)
      );
    });
  }, [activeInvoices, searchQuery]);

  const filteredUnbilledSites = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unbilledSites.filter((s) => {
      if (!q) return true;
      return (
        (s.customerId || '').toLowerCase().includes(q) ||
        s.billNumber.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.workDate.toLowerCase().includes(q) ||
        s.location.toLowerCase().includes(q) ||
        (s.contactNumber || '').toLowerCase().includes(q)
      );
    });
  }, [unbilledSites, searchQuery]);

  const matchingDirectoryCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || customerDirectory.length === 0) return [];
    return customerDirectory
      .filter(
        (c) =>
          c.customerId.toLowerCase().includes(q) ||
          c.customerName.toLowerCase().includes(q) ||
          c.contactNumber.toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [searchQuery, customerDirectory]);

  const selectedCustomer = useMemo(() => {
    if (!selectedCustomerId) return null;
    return customerDirectory.find((c) => c.customerId === selectedCustomerId) || null;
  }, [selectedCustomerId, customerDirectory]);

  const selectedCustomerSites = useMemo(() => {
    if (!selectedCustomerId) return [];
    return activeSites
      .filter((s) => s.customerId === selectedCustomerId)
      .sort((a, b) => b.workDate.localeCompare(a.workDate));
  }, [selectedCustomerId, activeSites]);

  const selectedCustomerInvoices = useMemo(() => {
    if (!selectedCustomerId) return [];
    return invoices
      .filter((inv) => !inv.isDeleted && inv.customerId === selectedCustomerId)
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
  }, [selectedCustomerId, invoices]);

  const handleOpenDraftPreview = (site: SiteRecord) => {
    setActionError(null);
    const existing = invoiceByStableSiteId.get(site.originalRecordId || site.id);
    if (existing) {
      setPreviewSite(null);
      setPreviewInvoice(existing);
      setIsDraftPreview(false);
      return;
    }
    const draft = buildInvoicePreviewFromSite(site, branding);
    setPreviewSite(site);
    setPreviewInvoice(draft);
    setIsDraftPreview(true);
  };

  const handleOpenGeneratedInvoice = (inv: InvoiceRecord) => {
    setActionError(null);
    setPreviewSite(null);
    setPreviewInvoice(inv);
    setIsDraftPreview(false);
  };

  const handleCommitInvoice = async () => {
    if (!previewSite) return;
    setActionError(null);
    const res = await generateInvoiceForSite(previewSite);
    setActionSuccess(`Invoice #${res.invoiceNumber} generated and saved.`);
    setTimeout(() => setActionSuccess(null), 4000);
    setIsDraftPreview(false);
    setPreviewSite(null);
    setPreviewInvoice(
      res.invoice ||
        (previewInvoice
          ? {
              ...previewInvoice,
              invoiceId: res.invoiceId || buildStableInvoiceId(previewSite),
              invoiceNumber: res.invoiceNumber
            }
          : null)
    );
    setViewMode('generated');
  };

  const handleDownloadDirect = async (inv: InvoiceRecord) => {
    if (downloadingInvoiceId) return;
    setActionError(null);
    setActionSuccess(null);
    setDownloadingInvoiceId(inv.invoiceId);
    try {
      const saveRes = await downloadInvoicePdf(inv);
      setActionSuccess(describeFileSaveOutcome(saveRes));
      setTimeout(() => setActionSuccess(null), 5000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to download PDF.');
    } finally {
      setDownloadingInvoiceId(null);
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3 sm:gap-4">
        <div className="w-full md:w-auto min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center font-bold">
              <Receipt className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900 leading-snug break-words min-w-0">
              Billing Session &amp; Invoice Generator
            </h1>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1 break-words">
            Generate official invoices from Site Details using physical bill-book numbers • {activeInvoices.length} Generated • {unbilledSites.length} Ready to Bill
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenBrandingSettings}
          className="w-full md:w-auto px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs transition-colors inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
        >
          <Settings className="w-4 h-4 text-sky-600" />
          <span>Logo &amp; Signature Settings</span>
        </button>
      </div>

      {actionError && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
          <span>{actionError}</span>
        </div>
      )}

      {actionSuccess && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-800 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
          <span className="font-semibold">{actionSuccess}</span>
        </div>
      )}

      <div className="bg-white p-3 sm:p-3.5 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
        <div className="flex flex-col sm:flex-row items-center gap-2.5 sm:gap-3">
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search by Customer ID (VWS-CUS-...), invoice no., customer name, or date..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm focus:bg-white focus:border-sky-500 outline-none font-medium"
            />
          </div>

          <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('generated')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                viewMode === 'generated'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Generated Bills ({filteredInvoices.length})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('unbilled')}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors whitespace-nowrap ${
                viewMode === 'unbilled'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Create from Site ({filteredUnbilledSites.length})
            </button>
          </div>
        </div>

        {matchingDirectoryCustomers.length > 0 && (
          <div className="pt-1 border-t border-slate-100 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-bold text-slate-500 mr-1">
              Matching Customers:
            </span>
            {matchingDirectoryCustomers.map((cust) => (
              <button
                key={cust.customerId}
                type="button"
                onClick={() => {
                  setSelectedCustomerId(cust.customerId);
                  setSearchQuery(cust.customerId);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
                  selectedCustomerId === cust.customerId
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-200'
                }`}
              >
                <UserCheck className="w-3 h-3 shrink-0" />
                <span className="font-mono">{cust.customerId}</span>
                <span className="truncate max-w-[140px]">• {cust.customerName}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {selectedCustomer && (
        <div className="bg-sky-50/70 border border-sky-200 rounded-2xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-mono text-xs font-black px-2 py-0.5 rounded bg-sky-600 text-white">
                  {selectedCustomer.customerId}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopyCustomerId(selectedCustomer.customerId)}
                  aria-label={`Copy Customer ID ${selectedCustomer.customerId}`}
                  className="px-2 py-0.5 rounded bg-white border border-sky-200 text-[11px] font-bold text-sky-800 hover:bg-sky-100 inline-flex items-center gap-1"
                >
                  {copiedCustomerId === selectedCustomer.customerId ? (
                    <>
                      <Check className="w-3 h-3 text-emerald-600" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>Copy ID</span>
                    </>
                  )}
                </button>
              </div>
              <div className="text-sm sm:text-base font-black text-slate-900">
                {selectedCustomer.customerName}
              </div>
              <div className="text-xs text-slate-600">
                Mobile: <strong>{selectedCustomer.contactNumber || 'N/A'}</strong> •{' '}
                {selectedCustomer.primaryLocation}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSelectedCustomerId(null)}
              aria-label="Clear selected customer"
              className="p-1.5 bg-white hover:bg-slate-100 text-slate-500 rounded-lg border border-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="bg-white rounded-xl border border-sky-100 p-3 space-y-2">
              <div className="font-bold text-slate-800 flex items-center justify-between">
                <span>Linked Sites ({selectedCustomerSites.length})</span>
                <span className="text-[11px] text-slate-500">1 Bill per Site</span>
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {selectedCustomerSites.map((s) => {
                  const existingInv = invoiceByStableSiteId.get(s.originalRecordId || s.id);
                  return (
                    <div
                      key={s.id}
                      className="p-2 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 truncate">{s.location}</div>
                        <div className="text-[11px] text-slate-500">
                          {s.workDate} • Bill Book #{s.billNumber} •{' '}
                          {formatIndianRupees(toRupees(s.finalValuePaise))}
                        </div>
                      </div>
                      {existingInv ? (
                        <button
                          type="button"
                          onClick={() => handleOpenGeneratedInvoice(existingInv)}
                          className="px-2.5 py-1 bg-sky-100 hover:bg-sky-200 text-sky-800 font-bold rounded-lg text-[11px] shrink-0"
                        >
                          View Bill #{existingInv.invoiceNumber}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleOpenDraftPreview(s)}
                          className="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-lg text-[11px] shrink-0"
                        >
                          Create Bill
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white rounded-xl border border-sky-100 p-3 space-y-2">
              <div className="font-bold text-slate-800 flex items-center justify-between">
                <span className="inline-flex items-center gap-1">
                  <History className="w-3.5 h-3.5 text-sky-600" />
                  <span>Previous Billing History ({selectedCustomerInvoices.length})</span>
                </span>
                <span className="font-black text-sky-800">
                  {formatIndianRupees(
                    toRupees(
                      selectedCustomerInvoices.reduce((sum, i) => sum + (i.totalPaise || 0), 0)
                    )
                  )}
                </span>
              </div>
              {selectedCustomerInvoices.length === 0 ? (
                <div className="text-[11px] text-slate-500 py-3">
                  No invoices generated yet for {selectedCustomer.customerId}.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {selectedCustomerInvoices.map((inv) => (
                    <div
                      key={inv.invoiceId}
                      className="p-2 rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-sky-700 text-[11px]">
                          Invoice #{inv.invoiceNumber} • {inv.invoiceDate}
                        </div>
                        <div className="text-[11px] text-slate-600 truncate">
                          {inv.customerLocation} •{' '}
                          <strong>{formatIndianRupees(toRupees(inv.totalPaise))}</strong>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenGeneratedInvoice(inv)}
                        className="px-2 py-1 bg-sky-50 hover:bg-sky-100 text-sky-800 font-bold rounded text-[11px] shrink-0"
                      >
                        Preview
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
        {viewMode === 'generated' ? (
          filteredInvoices.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <p className="text-xs sm:text-sm text-slate-500 font-semibold">
                {searchQuery
                  ? 'No generated bills match your search.'
                  : 'No invoices generated yet. Switch to "Create from Site" to preview and generate a bill from an existing Site Details record.'}
              </p>
              {unbilledSites.length > 0 && !searchQuery && (
                <button
                  type="button"
                  onClick={() => setViewMode('unbilled')}
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl"
                >
                  Create Bill from Site ({unbilledSites.length} Ready)
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100">
                {filteredInvoices.map((inv) => (
                  <div key={inv.invoiceId} className="p-3.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-sky-700">
                            Invoice #{inv.invoiceNumber}
                          </span>
                          {inv.customerId && (
                            <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">
                              {inv.customerId}
                            </span>
                          )}
                        </div>
                        <div className="font-black text-slate-900 text-sm break-words">
                          {inv.customerName}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {inv.invoiceDate} • {inv.customerLocation}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-black text-slate-900 text-sm">
                          {formatIndianRupees(toRupees(inv.totalPaise))}
                        </div>
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Paid • {inv.paymentMode}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => onOpenSiteRecord(inv.siteId, inv.siteYear)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg inline-flex items-center gap-1"
                      >
                        <Building2 className="w-3.5 h-3.5" />
                        <span>Site</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenGeneratedInvoice(inv)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-lg inline-flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadDirect(inv)}
                        disabled={downloadingInvoiceId !== null}
                        className="px-2.5 py-1.5 text-xs font-semibold text-teal-700 bg-teal-50 hover:bg-teal-100 disabled:opacity-50 rounded-lg inline-flex items-center gap-1"
                      >
                        {downloadingInvoiceId === inv.invoiceId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>PDF</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50/80 border-b border-slate-200 text-slate-500 font-bold uppercase tracking-wider text-[11px]">
                      <th className="py-3 px-4">Invoice No.</th>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Customer</th>
                      <th className="py-3 px-4">Tanks</th>
                      <th className="py-3 px-4 text-right">Total</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.invoiceId} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono font-bold text-sky-700 whitespace-nowrap">
                          {inv.invoiceNumber}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-700 whitespace-nowrap">
                          {inv.invoiceDate}
                        </td>
                        <td className="py-3 px-4">
                          {inv.customerId && (
                            <div className="flex items-center gap-1 mb-0.5">
                              <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">
                                {inv.customerId}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCopyCustomerId(inv.customerId!)}
                                aria-label={`Copy Customer ID ${inv.customerId}`}
                                className="p-0.5 text-slate-400 hover:text-sky-700"
                              >
                                {copiedCustomerId === inv.customerId ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          )}
                          <div className="font-bold text-slate-900">{inv.customerName}</div>
                          <div className="text-[11px] text-slate-500">{inv.customerLocation}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {inv.items.length} {inv.items.length === 1 ? 'Tank' : 'Tanks'}
                        </td>
                        <td className="py-3 px-4 text-right font-black text-slate-900 whitespace-nowrap">
                          {formatIndianRupees(toRupees(inv.totalPaise))}
                        </td>
                        <td className="py-3 px-4">
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Paid ({inv.paymentMode})
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenGeneratedInvoice(inv)}
                              className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold rounded-lg inline-flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Preview</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadDirect(inv)}
                              disabled={downloadingInvoiceId !== null}
                              className="px-2.5 py-1 bg-teal-50 hover:bg-teal-100 disabled:opacity-50 text-teal-700 font-bold rounded-lg inline-flex items-center gap-1"
                            >
                              {downloadingInvoiceId === inv.invoiceId ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>PDF</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenSiteRecord(inv.siteId, inv.siteYear)}
                              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg inline-flex items-center gap-1"
                            >
                              <Building2 className="w-3.5 h-3.5" />
                              <span>Site</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )
        ) : filteredUnbilledSites.length === 0 ? (
          <div className="py-12 px-4 text-center text-xs sm:text-sm text-slate-400">
            All active site records already have generated invoices, or no sites match your search.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredUnbilledSites.map((site) => (
              <div
                key={site.id}
                className="p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-slate-900 text-sm">{site.customerName}</span>
                    {site.customerId && (
                      <span className="font-mono text-[10px] font-bold px-2 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200">
                        {site.customerId}
                      </span>
                    )}
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                      Bill Book #{site.billNumber}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {site.workDate} • {site.location} • {site.totalTanks}{' '}
                    {site.totalTanks === 1 ? 'Tank' : 'Tanks'} •{' '}
                    <strong className="text-slate-800">
                      {formatIndianRupees(toRupees(site.finalValuePaise))}
                    </strong>{' '}
                    ({site.paymentMode})
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenSiteRecord(site.id, site.calendarYear || site.year)}
                    className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl inline-flex items-center gap-1"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Open Site</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenDraftPreview(site)}
                    className="px-3.5 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5 shadow-sm"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Preview &amp; Create Bill</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <InvoicePreviewModal
        isOpen={Boolean(previewInvoice)}
        onClose={() => {
          setPreviewInvoice(null);
          setPreviewSite(null);
        }}
        invoice={previewInvoice}
        isDraftPreview={isDraftPreview}
        onGenerateInvoice={isDraftPreview ? handleCommitInvoice : undefined}
        onOpenSiteRecord={(inv) => {
          setPreviewInvoice(null);
          setPreviewSite(null);
          onOpenSiteRecord(inv.siteId, inv.siteYear);
        }}
      />
    </div>
  );
};
