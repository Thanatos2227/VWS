import React, { useEffect, useMemo, useRef, useState } from 'react';
import { COLLECTION_PAYMENT_MODES } from '../../constants/app';
import type {
  CustomerRecord,
  InvoicePaymentRecord,
  InvoiceRecord,
  PaymentMode,
  SiteRecord
} from '../../types/database';
import {
  buildOutstandingPaymentDues,
  deduplicatePaymentHistory,
  type OutstandingPaymentDueItem,
  type PaymentRecordInput
} from '../../utils/dashboardAnalytics';
import { formatIsoDateToDisplayDDMMYYYY, getKolkataDateString } from '../../utils/kolkataDate';
import { formatIndianRupees, toPaise, toRupees } from '../../utils/money';
import type { CreateInvoicePaymentInput } from '../../repositories/interfaces';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  History,
  Loader2,
  Phone,
  Plus,
  Search,
  Users
} from 'lucide-react';

interface PendingDuesScreenProps {
  sites: SiteRecord[];
  deletedSites?: SiteRecord[];
  invoices: InvoiceRecord[];
  customers?: CustomerRecord[];
  payments?: PaymentRecordInput[];
  paymentHistory?: InvoicePaymentRecord[];
  initialCollectTargetKey?: string | null;
  onRecordPayment?: (input: CreateInvoicePaymentInput & { siteId?: string }) => Promise<void>;
  onOpenSiteRecord?: (siteId: string, siteYear: number) => void;
  onBackToDashboard?: () => void;
}

export const PendingDuesScreen: React.FC<PendingDuesScreenProps> = ({
  sites,
  deletedSites = [],
  invoices,
  customers = [],
  payments = [],
  paymentHistory = [],
  initialCollectTargetKey = null,
  onRecordPayment,
  onOpenSiteRecord,
  onBackToDashboard
}) => {
  const [groupMode, setGroupMode] = useState<'site' | 'customer'>('site');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeDueForPayment, setActiveDueForPayment] = useState<OutstandingPaymentDueItem | null>(null);
  const [historyDue, setHistoryDue] = useState<OutstandingPaymentDueItem | null>(null);

  const [payAmount, setPayAmount] = useState<string>('');
  const [payMode, setPayMode] = useState<PaymentMode>('Cash');
  const [payDate, setPayDate] = useState<string>(() => getKolkataDateString());
  const [payNotes, setPayNotes] = useState<string>('');
  const [savingPay, setSavingPay] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [paySuccess, setPaySuccess] = useState<string | null>(null);
  const submittingPaymentRef = useRef(false);
  const collectAttemptSeqRef = useRef(0);
  const collectAttemptKeyRef = useRef<string | null>(null);

  const summary = useMemo(
    () =>
      buildOutstandingPaymentDues({
        sites,
        deletedSites,
        invoices,
        customers,
        payments
      }),
    [sites, deletedSites, invoices, customers, payments]
  );

  const paymentsByTargetKey = useMemo(() => {
    const map = new Map<string, InvoicePaymentRecord[]>();
    for (const p of deduplicatePaymentHistory(paymentHistory)) {
      if (p.invoiceId) {
        const list = map.get(p.invoiceId) || [];
        list.push(p);
        map.set(p.invoiceId, list);
      }
      if (p.stableSiteId) {
        const siteKey = `site::${p.stableSiteId}`;
        const list = map.get(siteKey) || [];
        list.push(p);
        map.set(siteKey, list);
      }
    }
    return map;
  }, [paymentHistory]);

  const q = searchQuery.trim().toLowerCase();
  const filteredSiteItems = useMemo(() => {
    if (!q) return summary.items;
    return summary.items.filter(
      (d) =>
        d.customerDisplayName.toLowerCase().includes(q) ||
        d.receiptNumber.toLowerCase().includes(q) ||
        (d.customerId || '').toLowerCase().includes(q) ||
        d.contactNumber.toLowerCase().includes(q) ||
        d.location.toLowerCase().includes(q)
    );
  }, [summary.items, q]);

  const filteredCustomers = useMemo(() => {
    if (!q) return summary.customerSummaries;
    return summary.customerSummaries.filter(
      (c) =>
        c.customerDisplayName.toLowerCase().includes(q) ||
        (c.customerId || '').toLowerCase().includes(q) ||
        c.contactNumber.toLowerCase().includes(q) ||
        c.location.toLowerCase().includes(q) ||
        c.items.some((i) => i.receiptNumber.toLowerCase().includes(q))
    );
  }, [summary.customerSummaries, q]);

  const openRecordPaymentForm = (due: OutstandingPaymentDueItem) => {
    setPayError(null);
    setPaySuccess(null);
    setActiveDueForPayment(due);
    setPayAmount(String(due.outstandingRupees));
    setPayDate(getKolkataDateString());
    setPayMode('Cash');
    setPayNotes('');
    collectAttemptSeqRef.current += 1;
    const targetKey = due.invoiceId || due.stableSiteId;
    collectAttemptKeyRef.current = `ui_pay_${targetKey}_${Date.now().toString(36)}_${collectAttemptSeqRef.current}`;
  };

  useEffect(() => {
    if (!initialCollectTargetKey) return;
    const match = summary.items.find(
      (d) => d.invoiceId === initialCollectTargetKey || d.stableSiteId === initialCollectTargetKey || d.dueKey === initialCollectTargetKey
    );
    if (match) {
      openRecordPaymentForm(match);
    }
  }, [initialCollectTargetKey]);

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDueForPayment || !onRecordPayment || savingPay || submittingPaymentRef.current) return;
    setPayError(null);
    setPaySuccess(null);

    const parsedRupees = Number(payAmount);
    const amountPaise = Number.isFinite(parsedRupees) ? toPaise(parsedRupees) : 0;
    if (!Number.isFinite(parsedRupees) || amountPaise <= 0) {
      setPayError('Please enter a valid payment amount greater than ₹0.');
      return;
    }
    if (amountPaise > activeDueForPayment.outstandingPaise) {
      setPayError(
        `Overpayment prevented: maximum payable balance is ${formatIndianRupees(
          activeDueForPayment.outstandingRupees
        )}.`
      );
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate)) {
      setPayError('Please select a valid payment date.');
      return;
    }

    submittingPaymentRef.current = true;
    setSavingPay(true);
    try {
      const targetKey = activeDueForPayment.invoiceId || activeDueForPayment.stableSiteId;
      if (!collectAttemptKeyRef.current) {
        collectAttemptSeqRef.current += 1;
        collectAttemptKeyRef.current = `ui_pay_${targetKey}_${Date.now().toString(36)}_${collectAttemptSeqRef.current}`;
      }
      await onRecordPayment({
        invoiceId: activeDueForPayment.invoiceId,
        siteId: activeDueForPayment.stableSiteId,
        paymentDate: payDate,
        paymentMode: payMode,
        amountPaise,
        notes: payNotes.trim() || undefined,
        idempotencyKey: collectAttemptKeyRef.current
      });
      setPaySuccess(
        `Collected ${formatIndianRupees(toRupees(amountPaise))} via ${payMode} for ${
          activeDueForPayment.receiptNumber
            ? `Bill #${activeDueForPayment.receiptNumber}`
            : `Site #${activeDueForPayment.siteNumber || ''}`
        }.`
      );
      collectAttemptKeyRef.current = null;
      setActiveDueForPayment(null);
    } catch (err: unknown) {
      setPayError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      submittingPaymentRef.current = false;
      setSavingPay(false);
    }
  };

  return (
    <div data-testid="pending-dues-screen" className="space-y-4 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-4 sm:p-5 border border-slate-200 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              aria-label="Back to Dashboard"
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="text-base sm:text-xl font-black text-slate-900">PENDING AMOUNT</h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200">
            <span className="text-amber-800 font-semibold">Total Outstanding: </span>
            <strong className="text-amber-950 tabular-nums" data-testid="pending-dues-total-amount">
              {formatIndianRupees(summary.totalOutstandingRupees)}
            </strong>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-orange-50 border border-orange-200">
            <span className="text-orange-800 font-semibold">Sites: </span>
            <strong className="text-orange-950 tabular-nums" data-testid="pending-dues-site-count">
              {summary.items.length}
            </strong>
          </div>
          <div className="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200">
            <span className="text-sky-800 font-semibold">Customers: </span>
            <strong className="text-sky-950 tabular-nums" data-testid="pending-dues-customer-count">
              {summary.customerCount}
            </strong>
          </div>
        </div>
      </div>

      {paySuccess && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs text-emerald-800 flex items-center gap-2 font-semibold">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{paySuccess}</span>
        </div>
      )}

      {payError && !activeDueForPayment && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
          <span>{payError}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col sm:flex-row items-center gap-2.5">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search customer name, phone, receipt no., or location..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium outline-none focus:bg-white focus:border-sky-500"
          />
        </div>
        <div className="grid grid-cols-2 gap-1 bg-slate-100 p-1 rounded-xl w-full sm:w-auto shrink-0">
          <button
            type="button"
            data-testid="pending-dues-view-site"
            onClick={() => setGroupMode('site')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              groupMode === 'site' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Site-wise ({filteredSiteItems.length})
          </button>
          <button
            type="button"
            data-testid="pending-dues-view-customer"
            onClick={() => setGroupMode('customer')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              groupMode === 'customer' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Customer-wise ({filteredCustomers.length})
          </button>
        </div>
      </div>

      {activeDueForPayment && onRecordPayment && (
        <form
          onSubmit={handleSavePayment}
          data-testid="record-payment-form"
          className="bg-sky-50/70 border border-sky-200 rounded-2xl p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-black text-slate-900">
                Collect Payment — {activeDueForPayment.customerDisplayName}
              </h2>
              <p className="text-xs text-slate-600">
                {activeDueForPayment.receiptNumber
                  ? `Bill #${activeDueForPayment.receiptNumber}`
                  : `Site #${activeDueForPayment.siteNumber || ''}`}{' '}
                • Outstanding Balance:{' '}
                <strong className="text-red-700">
                  {formatIndianRupees(activeDueForPayment.outstandingRupees)}
                </strong>
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                collectAttemptKeyRef.current = null;
                setActiveDueForPayment(null);
              }}
              className="px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-white rounded-lg border border-slate-200"
            >
              Cancel
            </button>
          </div>

          {payError && (
            <div role="alert" className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-semibold">
              {payError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Amount Received (₹) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                max={activeDueForPayment.outstandingRupees}
                data-testid="record-payment-amount-input"
                value={payAmount}
                onChange={(e) => setPayAmount(e.target.value)}
                required
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-bold text-slate-900 outline-none focus:border-sky-500 tabular-nums"
              />
              <div className="flex gap-1.5 mt-1">
                <button
                  type="button"
                  onClick={() => setPayAmount(String(activeDueForPayment.outstandingRupees))}
                  className="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-800 rounded"
                >
                  Full Balance ({formatIndianRupees(activeDueForPayment.outstandingRupees)})
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Payment Date *</label>
              <input
                type="date"
                data-testid="record-payment-date-input"
                value={payDate}
                max={getKolkataDateString()}
                onChange={(e) => setPayDate(e.target.value)}
                required
                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-sm font-medium outline-none focus:border-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Payment Mode *</label>
              <div className="grid grid-cols-2 gap-1.5">
                {COLLECTION_PAYMENT_MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    data-testid={`collect-payment-mode-${m.toLowerCase()}`}
                    onClick={() => setPayMode(m)}
                    className={`py-2 px-2 rounded-xl border text-xs font-bold ${
                      payMode === m
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2 sm:items-center justify-between">
            <input
              type="text"
              placeholder="Payment notes / reference (optional)"
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-sky-500"
            />
            <button
              type="submit"
              disabled={savingPay}
              data-testid="record-payment-submit-btn"
              className="px-4 py-2 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl inline-flex items-center justify-center gap-1.5"
            >
              {savingPay ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Save Payment</span>
            </button>
          </div>
        </form>
      )}

      {groupMode === 'site' ? (
        filteredSiteItems.length === 0 ? (
          <div
            data-testid="pending-dues-empty"
            className="bg-white rounded-2xl border border-slate-200 py-10 px-4 text-center text-xs text-slate-500"
          >
            All customer invoices are settled — no pending dues found.
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredSiteItems.map((due) => {
              const history =
                (due.invoiceId ? paymentsByTargetKey.get(due.invoiceId) : undefined) ||
                paymentsByTargetKey.get(`site::${due.stableSiteId}`) ||
                [];
              const showHistory = historyDue?.dueKey === due.dueKey;
              return (
                <div
                  key={due.dueKey}
                  data-testid={`pending-due-site-card-${due.dueKey}`}
                  className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 space-y-2.5 shadow-2xs"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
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
                        <span className="font-semibold text-slate-800">
                          {due.siteNumber ? `Site #${due.siteNumber}` : 'Site'}
                          {due.location ? ` — ${due.location}` : ''}
                        </span>
                        <span className="font-mono font-semibold">
                          Bill #{due.receiptNumber || 'Unbilled'}
                        </span>
                        <span className="tabular-nums">
                          {formatIsoDateToDisplayDDMMYYYY(due.invoiceDate)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {due.contactNumber || '—'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 shrink-0 text-xs">
                      <div className="text-right">
                        <div className="text-[10px] text-slate-500 uppercase font-bold">Original Bill</div>
                        <div className="font-bold text-slate-800 tabular-nums">{formatIndianRupees(due.billTotalRupees)}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-slate-500 uppercase font-bold">Total Received</div>
                        <div className="font-bold text-emerald-700 tabular-nums">{formatIndianRupees(due.paidRupees)}</div>
                      </div>
                      <div className="text-right">
                        <div className="text-[10px] text-red-700 uppercase font-bold">Outstanding Balance</div>
                        <div className="font-black text-red-700 tabular-nums">{formatIndianRupees(due.outstandingRupees)}</div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1.5 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setHistoryDue(showHistory ? null : due)}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[11px] inline-flex items-center gap-1"
                    >
                      <History className="w-3.5 h-3.5" />
                      <span>Payment History ({history.length})</span>
                    </button>
                    {onOpenSiteRecord && (
                      <button
                        type="button"
                        onClick={() => onOpenSiteRecord(due.siteId, due.siteYear)}
                        className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-bold text-[11px] inline-flex items-center gap-1"
                      >
                        <ExternalLink className="w-3 h-3" />
                        <span>Site</span>
                      </button>
                    )}
                    {onRecordPayment && (
                      <button
                        type="button"
                        data-testid={`record-payment-btn-${due.invoiceId || due.stableSiteId}`}
                        onClick={() => openRecordPaymentForm(due)}
                        className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Collect Payment</span>
                      </button>
                    )}
                  </div>

                  {showHistory && (
                    <div className="bg-slate-50 rounded-xl border border-slate-200 p-3 space-y-1.5 text-xs">
                      <div className="font-bold text-slate-700">Payment History</div>
                      {history.length === 0 ? (
                        <div className="text-slate-500 text-[11px]">No payments recorded yet.</div>
                      ) : (
                        history.map((h) => (
                          <div key={h.paymentId} className="flex items-center justify-between gap-2 py-1 border-b border-slate-200/70 last:border-b-0">
                            <div>
                              <span className="font-semibold text-slate-800 tabular-nums">
                                {formatIsoDateToDisplayDDMMYYYY(h.paymentDate)}
                              </span>{' '}
                              <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-bold">
                                {h.paymentMode}
                              </span>
                              {h.notes && <span className="ml-2 text-[11px] text-slate-500">{h.notes}</span>}
                            </div>
                            <strong className="text-emerald-700 tabular-nums">
                              {formatIndianRupees(toRupees(h.amountPaise))}
                            </strong>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : filteredCustomers.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 py-10 px-4 text-center text-xs text-slate-500">
          No customers with pending dues found.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredCustomers.map((cust) => (
            <div
              key={cust.customerKey}
              data-testid={`pending-due-customer-card-${cust.customerKey}`}
              className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 shadow-2xs"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                    <Users className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-black text-slate-900 text-sm truncate">{cust.customerDisplayName}</div>
                    <div className="text-[11px] text-slate-500">
                      {cust.siteCount} {cust.siteCount === 1 ? 'Site' : 'Sites'} • {cust.contactNumber || 'No phone'} • {cust.location}
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
                  <div className="text-right">
                    <div className="text-[10px] text-slate-500 uppercase font-bold">Total Bill</div>
                    <div className="font-bold text-slate-800 tabular-nums">{formatIndianRupees(cust.totalBillRupees)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-slate-500 uppercase font-bold">Received</div>
                    <div className="font-bold text-emerald-700 tabular-nums">{formatIndianRupees(cust.totalPaidRupees)}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-[10px] text-red-700 uppercase font-bold">Balance</div>
                    <div className="font-black text-red-700 tabular-nums">{formatIndianRupees(cust.totalOutstandingRupees)}</div>
                  </div>
                </div>
              </div>
              <div className="divide-y divide-slate-100 bg-slate-50 rounded-xl border border-slate-200/80 px-3">
                {cust.items.map((siteDue) => (
                  <div key={siteDue.dueKey} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-mono font-bold text-sky-700">Receipt #{siteDue.receiptNumber}</span>{' '}
                      <span className="text-slate-600">
                        • {formatIsoDateToDisplayDDMMYYYY(siteDue.invoiceDate)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-red-700 tabular-nums">
                        {formatIndianRupees(siteDue.outstandingRupees)} due
                      </span>
                      {onRecordPayment && (
                        <button
                          type="button"
                          onClick={() => openRecordPaymentForm(siteDue)}
                          className="px-2 py-1 rounded bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold"
                        >
                          Pay
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
