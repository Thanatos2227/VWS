import React, { useMemo, useState } from 'react';
import { COLLECTION_PAYMENT_MODES } from '../../constants/app';
import type { CreateInvoicePaymentInput } from '../../repositories/interfaces';
import {
  BusinessBrandingConfig,
  InvoicePaymentRecord,
  InvoiceRecord,
  PaymentMode,
  SiteRecord
} from '../../types/database';
import { applyBrandingToInvoice, recordPaymentForInvoice } from '../../services/invoiceService';
import { CustomerDirectoryEntry } from '../../services/customerService';
import { formatCustomerDisplayName, normalizeCustomerPrefix } from '../../utils/customerPrefix';
import { downloadInvoicePdf } from '../../services/pdfService';
import { loadPreferredInvoiceLayout, loadPreferredThermalPaperSize } from '../../utils/thermalPrint';
import { describeFileSaveOutcome, describeShareOutcome } from '../../utils/fileDownloader';
import { formatIsoDateToDisplayDDMMYYYY, getKolkataDateString } from '../../utils/kolkataDate';
import { formatIndianRupees, toPaise, toRupees } from '../../utils/money';
import { resolveInvoiceItemDetailsType } from '../../utils/invoiceMath';
import { InvoicePreviewModal } from './InvoicePreviewModal';
import {
  Receipt,
  Search,
  Eye,
  Download,
  Share2,
  Loader2,
  Building2,
  CheckCircle2,
  Settings,
  AlertTriangle,
  UserCheck,
  History,
  Plus,
  X
} from 'lucide-react';

interface BillingScreenProps {
  sites: SiteRecord[];
  invoices: InvoiceRecord[];
  customerDirectory?: CustomerDirectoryEntry[];
  paymentHistory?: InvoicePaymentRecord[];
  branding: BusinessBrandingConfig;
  onRecordPayment?: (input: CreateInvoicePaymentInput) => Promise<void>;
  onOpenSiteRecord: (siteId: string, siteYear: number) => void;
  onOpenBrandingSettings: () => void;
}

export const BillingScreen: React.FC<BillingScreenProps> = ({
  sites,
  invoices,
  customerDirectory = [],
  paymentHistory = [],
  branding,
  onRecordPayment,
  onOpenSiteRecord,
  onOpenBrandingSettings
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [previewInvoice, setPreviewInvoice] = useState<InvoiceRecord | null>(null);
  const [paymentModalInvoice, setPaymentModalInvoice] = useState<InvoiceRecord | null>(null);
  const [payAmount, setPayAmount] = useState<string>('');
  const [payDate, setPayDate] = useState<string>(() => getKolkataDateString());
  const [payMode, setPayMode] = useState<PaymentMode>('GPay');
  const [payNotes, setPayNotes] = useState<string>('');
  const [savingPay, setSavingPay] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);
  const [sharingInvoiceId, setSharingInvoiceId] = useState<string | null>(null);

  const paymentsByInvoiceId = useMemo(() => {
    const map = new Map<string, InvoicePaymentRecord[]>();
    for (const p of paymentHistory) {
      if (p.isDeleted) continue;
      const list = map.get(p.invoiceId) || [];
      list.push(p);
      map.set(p.invoiceId, list);
    }
    return map;
  }, [paymentHistory]);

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

  const sitePrefixByStableId = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sites) {
      if (s.isDeleted) continue;
      const p = normalizeCustomerPrefix(s.customerPrefix);
      if (p) {
        map.set(s.id, p);
        if (s.originalRecordId) map.set(s.originalRecordId, p);
      }
    }
    return map;
  }, [sites]);

  const customerPrefixByCustomerId = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of customerDirectory) {
      const p = normalizeCustomerPrefix(c.customerPrefix);
      if (c.customerId && p) map.set(c.customerId, p);
    }
    return map;
  }, [customerDirectory]);

  const resolveInvoiceWithPrefix = useMemo(() => {
    return (inv: InvoiceRecord): InvoiceRecord => {
      const ownPrefix = normalizeCustomerPrefix(inv.customerPrefix);
      const sitePrefix = normalizeCustomerPrefix(
        sitePrefixByStableId.get(inv.siteId) || sitePrefixByStableId.get(inv.stableSiteId)
      );
      const custPrefix = inv.customerId
        ? normalizeCustomerPrefix(customerPrefixByCustomerId.get(inv.customerId))
        : '';
      const resolvedPrefix = ownPrefix || sitePrefix || custPrefix;
      if (!resolvedPrefix || resolvedPrefix === ownPrefix) {
        return ownPrefix === (inv.customerPrefix || '') ? inv : { ...inv, customerPrefix: ownPrefix };
      }
      return { ...inv, customerPrefix: resolvedPrefix };
    };
  }, [sitePrefixByStableId, customerPrefixByCustomerId]);

  const activeInvoices = useMemo(
    () => invoices.filter((inv) => !inv.isDeleted).map(resolveInvoiceWithPrefix),
    [invoices, resolveInvoiceWithPrefix]
  );

  const filteredInvoices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeInvoices.filter((inv) => {
      if (!q) return true;
      return (
        inv.invoiceNumber.toLowerCase().includes(q) ||
        formatCustomerDisplayName(inv.customerName, inv.customerPrefix).toLowerCase().includes(q) ||
        inv.customerName.toLowerCase().includes(q) ||
        inv.invoiceDate.toLowerCase().includes(q) ||
        inv.customerLocation.toLowerCase().includes(q) ||
        (inv.customerContact || '').toLowerCase().includes(q)
      );
    });
  }, [activeInvoices, searchQuery]);

  const matchingDirectoryCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q || customerDirectory.length === 0) return [];
    return customerDirectory
      .filter(
        (c) =>
          formatCustomerDisplayName(c.customerName, c.customerPrefix).toLowerCase().includes(q) ||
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
    return activeInvoices
      .filter((inv) => inv.customerId === selectedCustomerId)
      .sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate));
  }, [selectedCustomerId, activeInvoices]);

  const handleOpenGeneratedInvoice = (inv: InvoiceRecord) => {
    setActionError(null);
    setPreviewInvoice(resolveInvoiceWithPrefix(inv));
  };

  const handleOpenPaymentsModal = (inv: InvoiceRecord) => {
    const remainingPaise = Math.max(0, (inv.totalPaise || 0) - (inv.paidPaise || 0));
    setActionError(null);
    setPaymentModalInvoice(inv);
    setPayAmount(remainingPaise > 0 ? String(toRupees(remainingPaise)) : '');
    setPayDate(getKolkataDateString());
    setPayMode('Cash');
    setPayNotes('');
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentModalInvoice || savingPay) return;
    setActionError(null);
    const remainingPaise = Math.max(
      0,
      (paymentModalInvoice.totalPaise || 0) - (paymentModalInvoice.paidPaise || 0)
    );
    const parsedRupees = Number(payAmount);
    const amountPaise = Number.isFinite(parsedRupees) ? toPaise(parsedRupees) : 0;
    if (amountPaise <= 0) {
      setActionError('Payment amount must be greater than ₹0.');
      return;
    }
    if (amountPaise > remainingPaise) {
      setActionError(
        `Overpayment prevented: remaining balance is ${formatIndianRupees(toRupees(remainingPaise))}.`
      );
      return;
    }

    setSavingPay(true);
    try {
      const payload: CreateInvoicePaymentInput = {
        invoiceId: paymentModalInvoice.invoiceId,
        paymentDate: payDate,
        paymentMode: payMode,
        amountPaise,
        notes: payNotes.trim() || undefined,
        idempotencyKey: `bill_pay_${paymentModalInvoice.invoiceId}_${Date.now().toString(36)}`
      };
      if (onRecordPayment) {
        await onRecordPayment(payload);
      } else {
        await recordPaymentForInvoice(payload);
      }
      setActionSuccess(
        `Recorded ${formatIndianRupees(toRupees(amountPaise))} via ${payMode} for Receipt #${
          paymentModalInvoice.invoiceNumber
        }.`
      );
      setPaymentModalInvoice(null);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setSavingPay(false);
    }
  };

  const withEffectiveFranchise = (inv: InvoiceRecord): InvoiceRecord =>
    applyBrandingToInvoice(resolveInvoiceWithPrefix(inv), branding);

  const handleDownloadDirect = async (inv: InvoiceRecord) => {
    if (downloadingInvoiceId || sharingInvoiceId) return;
    setActionError(null);
    setActionSuccess(null);
    setDownloadingInvoiceId(inv.invoiceId);
    try {
      const saveRes = await downloadInvoicePdf(withEffectiveFranchise(inv), {
        layout: loadPreferredInvoiceLayout(),
        paperSize: loadPreferredThermalPaperSize()
      });
      setActionSuccess(describeFileSaveOutcome(saveRes));
      setTimeout(() => setActionSuccess(null), 5000);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to download PDF.');
    } finally {
      setDownloadingInvoiceId(null);
    }
  };

  const handleShareDirect = async (inv: InvoiceRecord) => {
    if (downloadingInvoiceId || sharingInvoiceId) return;
    setActionError(null);
    setActionSuccess(null);
    setSharingInvoiceId(inv.invoiceId);
    try {
      const saveRes = await downloadInvoicePdf(withEffectiveFranchise(inv), {
        layout: loadPreferredInvoiceLayout(),
        paperSize: loadPreferredThermalPaperSize(),
        shareAfterSave: true,
        shareTitle: `VWS Service Bill #${inv.invoiceNumber}`
      });
      const outcome = describeShareOutcome(saveRes);
      if (outcome.ok) {
        setActionSuccess(outcome.message);
        setTimeout(() => setActionSuccess(null), 5000);
      } else {
        setActionError(outcome.message);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to share PDF.');
    } finally {
      setSharingInvoiceId(null);
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3 sm:gap-4">
        <div className="w-full md:w-auto min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-lg bg-orange-100 text-orange-700 flex items-center justify-center font-bold">
              <Receipt className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900 leading-snug break-words min-w-0">
              Bill
            </h1>
          </div>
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
              placeholder="Search receipt no., customer name, location, or date..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm focus:bg-white focus:border-sky-500 outline-none font-medium"
            />
          </div>

          <div className="px-3 py-1.5 rounded-xl bg-slate-100 text-xs font-bold text-slate-800 whitespace-nowrap shrink-0">
            Generated Bills ({filteredInvoices.length})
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
                  setSearchQuery(cust.customerName);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors inline-flex items-center gap-1.5 ${
                  selectedCustomerId === cust.customerId
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-200'
                }`}
              >
                <UserCheck className="w-3 h-3 shrink-0" />
                <span className="truncate max-w-[160px]">{formatCustomerDisplayName(cust.customerName, cust.customerPrefix)}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {selectedCustomer && (
        <div className="bg-sky-50/70 border border-sky-200 rounded-2xl p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="space-y-0.5 min-w-0">
              <div className="text-sm sm:text-base font-black text-slate-900">
                {formatCustomerDisplayName(selectedCustomer.customerName, selectedCustomer.customerPrefix)}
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
                          {s.workDate}
                          {s.billNumber?.trim() ? ` • Bill Book #${s.billNumber}` : ''} •{' '}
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
                          onClick={() => onOpenSiteRecord(s.id, s.calendarYear || s.year)}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-[11px] shrink-0"
                        >
                          Open Site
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
                  No invoices generated yet.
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
                          Receipt #{inv.invoiceNumber} • {inv.invoiceDate}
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
                        View Bill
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
        {filteredInvoices.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2">
            <p className="text-xs sm:text-sm text-slate-500 font-semibold">
              {searchQuery ? 'No matching bills.' : 'No generated Service Bills yet.'}
            </p>
          </div>
        ) : (
          <>
            <div className="md:hidden divide-y divide-slate-100">
              {filteredInvoices.map((inv) => {
                const duePaise = Math.max(0, (inv.totalPaise || 0) - (inv.paidPaise || 0));
                const payStatusLabel =
                  duePaise <= 0
                    ? `Paid • ${inv.paymentMode}`
                    : inv.paidPaise > 0
                      ? `Partial • ${formatIndianRupees(toRupees(duePaise))} due`
                      : `Unpaid • ${formatIndianRupees(toRupees(duePaise))} due`;
                const payStatusClass =
                  duePaise <= 0
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : inv.paidPaise > 0
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-red-50 text-red-700 border-red-200';
                const tankSummaryText = (inv.items || [])
                  .map(
                    (it) =>
                      `${it.qty}× ${resolveInvoiceItemDetailsType(it)} @ ${formatIndianRupees(
                        toRupees(it.ratePaise || 0)
                      )}`
                  )
                  .join(' • ');
                return (
                  <div
                    key={inv.invoiceId}
                    data-testid={`billing-invoice-card-${inv.invoiceId}`}
                    className="p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-xs font-bold text-sky-700">
                            Receipt #{inv.invoiceNumber}
                          </span>
                        </div>
                        <div className="font-black text-slate-900 text-sm break-words">
                          {formatCustomerDisplayName(inv.customerName, inv.customerPrefix)}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatIsoDateToDisplayDDMMYYYY(inv.invoiceDate)} • {inv.customerLocation}
                          {inv.customerContact ? ` • ${inv.customerContact}` : ''}
                        </div>
                        {tankSummaryText && (
                          <div className="text-[11px] text-slate-600 mt-0.5 break-words">
                            {tankSummaryText}
                          </div>
                        )}
                        <div className="text-[10px] text-slate-500 mt-0.5 flex flex-wrap gap-x-2">
                          <span>Received: {formatIndianRupees(toRupees(inv.paidPaise || 0))}</span>
                          <span>Due: {formatIndianRupees(toRupees(duePaise))}</span>
                          {(inv.discountPaise || 0) > 0 && (
                            <span>Discount: {formatIndianRupees(toRupees(inv.discountPaise || 0))}</span>
                          )}
                          {(inv.extraChargesPaise || 0) > 0 && (
                            <span>Extra: {formatIndianRupees(toRupees(inv.extraChargesPaise || 0))}</span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-black text-slate-900 text-sm">
                          {formatIndianRupees(toRupees(inv.totalPaise))}
                        </div>
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold border ${payStatusClass}`}>
                          {payStatusLabel}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => handleOpenPaymentsModal(inv)}
                        className="px-2.5 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-lg inline-flex items-center gap-1"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>{duePaise > 0 ? 'Pay / History' : 'Payments'}</span>
                      </button>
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
                        <span>View Bill</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleShareDirect(inv)}
                        disabled={downloadingInvoiceId !== null || sharingInvoiceId !== null}
                        className="px-2.5 py-1.5 text-xs font-semibold text-sky-800 bg-white border border-sky-200 hover:bg-sky-50 disabled:opacity-50 rounded-lg inline-flex items-center gap-1"
                      >
                        {sharingInvoiceId === inv.invoiceId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Share2 className="w-3.5 h-3.5" />
                        )}
                        <span>Share</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadDirect(inv)}
                        disabled={downloadingInvoiceId !== null || sharingInvoiceId !== null}
                        className="px-2.5 py-1.5 text-xs font-semibold text-white bg-orange-600 hover:bg-orange-700 disabled:opacity-50 rounded-lg inline-flex items-center gap-1"
                      >
                        {downloadingInvoiceId === inv.invoiceId ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Download className="w-3.5 h-3.5" />
                        )}
                        <span>Download PDF</span>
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
                    <th className="py-3 px-4">Receipt No.</th>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Tanks</th>
                    <th className="py-3 px-4 text-right">Total</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredInvoices.map((inv) => {
                    const duePaise = Math.max(0, (inv.totalPaise || 0) - (inv.paidPaise || 0));
                    const payStatusLabel =
                      duePaise <= 0
                        ? `Paid (${inv.paymentMode})`
                        : inv.paidPaise > 0
                          ? `Partial (${formatIndianRupees(toRupees(duePaise))} due)`
                          : `Unpaid (${formatIndianRupees(toRupees(duePaise))} due)`;
                    const payStatusClass =
                      duePaise <= 0
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : inv.paidPaise > 0
                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                          : 'bg-red-50 text-red-700 border-red-200';
                    const tankSummaryDesktop = (inv.items || [])
                      .map(
                        (it) =>
                          `${it.qty}× ${resolveInvoiceItemDetailsType(it)} @ ${formatIndianRupees(
                            toRupees(it.ratePaise || 0)
                          )}`
                      )
                      .join(', ');
                    return (
                      <tr
                        key={inv.invoiceId}
                        data-testid={`billing-invoice-row-${inv.invoiceId}`}
                        className="hover:bg-slate-50/70"
                      >
                        <td className="py-3 px-4 font-mono font-bold text-sky-700 whitespace-nowrap">
                          {inv.invoiceNumber}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-700 whitespace-nowrap">
                          {formatIsoDateToDisplayDDMMYYYY(inv.invoiceDate)}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">
                            {formatCustomerDisplayName(inv.customerName, inv.customerPrefix)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {inv.customerLocation}
                            {inv.customerContact ? ` • ${inv.customerContact}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <div>
                            {inv.items.length} {inv.items.length === 1 ? 'Tank' : 'Tanks'}
                          </div>
                          {tankSummaryDesktop && (
                            <div className="text-[10px] text-slate-500 max-w-[220px] truncate" title={tankSummaryDesktop}>
                              {tankSummaryDesktop}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="font-black text-slate-900">
                            {formatIndianRupees(toRupees(inv.totalPaise))}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Paid: {formatIndianRupees(toRupees(inv.paidPaise || 0))} • Due: {formatIndianRupees(toRupees(duePaise))}
                          </div>
                          {(inv.discountPaise || 0) > 0 && (
                            <div className="text-[10px] text-slate-500">
                              Discount: {formatIndianRupees(toRupees(inv.discountPaise || 0))}
                            </div>
                          )}
                          {(inv.extraChargesPaise || 0) > 0 && (
                            <div className="text-[10px] text-slate-500">
                              Incl. Extra: {formatIndianRupees(toRupees(inv.extraChargesPaise || 0))}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${payStatusClass}`}>
                            {payStatusLabel}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleOpenPaymentsModal(inv)}
                              className="px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 font-bold rounded-lg inline-flex items-center gap-1"
                            >
                              <History className="w-3.5 h-3.5" />
                              <span>{duePaise > 0 ? 'Pay' : 'History'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenGeneratedInvoice(inv)}
                              className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold rounded-lg inline-flex items-center gap-1"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View Bill</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleShareDirect(inv)}
                              disabled={downloadingInvoiceId !== null || sharingInvoiceId !== null}
                              className="px-2.5 py-1 bg-white border border-sky-200 hover:bg-sky-50 disabled:opacity-50 text-sky-800 font-bold rounded-lg inline-flex items-center gap-1"
                            >
                              {sharingInvoiceId === inv.invoiceId ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Share2 className="w-3.5 h-3.5" />
                              )}
                              <span>Share</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadDirect(inv)}
                              disabled={downloadingInvoiceId !== null || sharingInvoiceId !== null}
                              className="px-2.5 py-1 bg-orange-600 hover:bg-orange-700 disabled:opacity-50 text-white font-bold rounded-lg inline-flex items-center gap-1"
                            >
                              {downloadingInvoiceId === inv.invoiceId ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>Download PDF</span>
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
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {paymentModalInvoice && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Invoice Payment History and Collection"
          className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3"
        >
          <div className="bg-white rounded-2xl w-full max-w-lg p-4 sm:p-5 shadow-2xl border border-slate-200 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm sm:text-base font-black text-slate-900">
                  Payments — Receipt #{paymentModalInvoice.invoiceNumber}
                </h2>
                <p className="text-xs text-slate-600">
                  {formatCustomerDisplayName(
                    paymentModalInvoice.customerName,
                    paymentModalInvoice.customerPrefix
                  )}{' '}
                  • Bill {formatIndianRupees(toRupees(paymentModalInvoice.totalPaise))} • Received{' '}
                  {formatIndianRupees(toRupees(paymentModalInvoice.paidPaise))} • Balance{' '}
                  <strong className="text-red-700">
                    {formatIndianRupees(
                      toRupees(
                        Math.max(
                          0,
                          (paymentModalInvoice.totalPaise || 0) - (paymentModalInvoice.paidPaise || 0)
                        )
                      )
                    )}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPaymentModalInvoice(null)}
                aria-label="Close payments dialog"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 space-y-1.5 text-xs max-h-40 overflow-y-auto">
              <div className="font-bold text-slate-700">Payment History</div>
              {(paymentsByInvoiceId.get(paymentModalInvoice.invoiceId) || []).length === 0 ? (
                <div className="text-slate-500 text-[11px]">No payment transactions logged yet.</div>
              ) : (
                (paymentsByInvoiceId.get(paymentModalInvoice.invoiceId) || []).map((p) => (
                  <div key={p.paymentId} className="flex items-center justify-between gap-2 py-1 border-b border-slate-200/70 last:border-b-0">
                    <div>
                      <span className="font-semibold text-slate-800">
                        {formatIsoDateToDisplayDDMMYYYY(p.paymentDate)}
                      </span>{' '}
                      <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold">
                        {p.paymentMode}
                      </span>
                      {p.notes && <span className="ml-2 text-[11px] text-slate-500">{p.notes}</span>}
                    </div>
                    <strong className="text-emerald-700">{formatIndianRupees(toRupees(p.amountPaise))}</strong>
                  </div>
                ))
              )}
            </div>

            {Math.max(0, (paymentModalInvoice.totalPaise || 0) - (paymentModalInvoice.paidPaise || 0)) > 0 && (
              <form onSubmit={handleSubmitPayment} className="space-y-2.5 pt-2 border-t border-slate-200 text-xs">
                <div className="font-bold text-slate-800">Record New Payment</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-bold text-slate-700 mb-0.5">Amount (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={payAmount}
                      onChange={(e) => setPayAmount(e.target.value)}
                      required
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-bold"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-0.5">Date</label>
                    <input
                      type="date"
                      value={payDate}
                      max={getKolkataDateString()}
                      onChange={(e) => setPayDate(e.target.value)}
                      required
                      className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg font-medium"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {COLLECTION_PAYMENT_MODES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPayMode(m)}
                      className={`py-1.5 rounded-lg border font-bold ${
                        payMode === m ? 'bg-sky-600 text-white border-sky-600' : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <input
                  type="text"
                  placeholder="Optional payment note"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="submit"
                    disabled={savingPay}
                    className="px-4 py-2 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white font-bold rounded-xl inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{savingPay ? 'Saving...' : 'Save Payment'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      <InvoicePreviewModal
        isOpen={Boolean(previewInvoice)}
        onClose={() => setPreviewInvoice(null)}
        invoice={previewInvoice ? applyBrandingToInvoice(resolveInvoiceWithPrefix(previewInvoice), branding) : null}
        branding={branding}
        isDraftPreview={false}
        onOpenSiteRecord={(inv) => {
          setPreviewInvoice(null);
          onOpenSiteRecord(inv.siteId, inv.siteYear);
        }}
      />
    </div>
  );
};
