import React, { useEffect, useMemo, useState } from 'react';
import type { CustomerPrefix, CustomerRecord, InvoicePaymentRecord, InvoiceRecord, SiteRecord } from '../../types/database';
import { updateCustomerProfile } from '../../services/customerService';
import {
  CUSTOMER_PREFIX_OPTIONS,
  formatCustomerDisplayName,
  normalizeCustomerPrefix,
  splitCustomerNameAndPrefix,
  stripLeadingCustomerPrefix
} from '../../utils/customerPrefix';
import { formatIndianRupees, toRupees } from '../../utils/money';
import { deduplicatePaymentHistory } from '../../utils/dashboardAnalytics';
import { formatIsoDateToDisplayDDMMYYYY } from '../../utils/kolkataDate';
import { RecentCallPickerModal } from '../common/RecentCallPickerModal';
import {
  Users,
  Search,
  Plus,
  Edit3,
  Phone,
  MapPin,
  Building2,
  Receipt,
  CheckCircle2,
  AlertTriangle,
  X,
  Loader2,
  Save
} from 'lucide-react';

interface CustomersScreenProps {
  customers: CustomerRecord[];
  sites: SiteRecord[];
  invoices: InvoiceRecord[];
  paymentHistory?: InvoicePaymentRecord[];
  initialSelectedCustomerId?: string | null;
  onOpenSiteRecord: (siteId: string, siteYear: number) => void;
  onOpenBillingForCustomer?: (customerId: string) => void;
}

export const CustomersScreen: React.FC<CustomersScreenProps> = ({
  customers,
  sites,
  invoices,
  paymentHistory = [],
  initialSelectedCustomerId,
  onOpenSiteRecord,
  onOpenBillingForCustomer
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(
    initialSelectedCustomerId || null
  );

  useEffect(() => {
    if (initialSelectedCustomerId) {
      setSelectedCustomerId(initialSelectedCustomerId);
    }
  }, [initialSelectedCustomerId]);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);

  const [customerPrefix, setCustomerPrefix] = useState<CustomerPrefix>('');
  const [customerName, setCustomerName] = useState('');
  const [primaryLocation, setPrimaryLocation] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [isCallPickerOpen, setIsCallPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedSignature, setSavedSignature] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const openEditForm = (cust: CustomerRecord) => {
    const custPrefix = normalizeCustomerPrefix(cust.customerPrefix);
    const cleanName = custPrefix ? stripLeadingCustomerPrefix(cust.customerName, custPrefix) : cust.customerName;
    setEditingCustomer(cust);
    setCustomerPrefix(custPrefix);
    setCustomerName(cleanName);
    setPrimaryLocation(cust.primaryLocation);
    setContactNumber(cust.contactNumber);
    setErrorMsg(null);
    setSavedSignature(null);
    setIsCallPickerOpen(false);
    setIsFormOpen(true);
  };

  const handlePickedCallOrContact = (picked: { phoneNumber: string; displayName: string; primaryLocation?: string }) => {
    if (picked.phoneNumber) {
      setContactNumber(picked.phoneNumber);
    }
    if (picked.displayName) {
      const split = splitCustomerNameAndPrefix(picked.displayName);
      if (split.customerPrefix) {
        setCustomerPrefix(split.customerPrefix);
      }
      if (split.customerName) {
        setCustomerName(split.customerName);
      }
    }
    if (picked.primaryLocation && !primaryLocation.trim()) {
      setPrimaryLocation(picked.primaryLocation);
    }
  };

  const currentEditSignature = JSON.stringify({
    customerId: editingCustomer?.customerId || '',
    customerPrefix,
    customerName: customerName.trim(),
    primaryLocation: primaryLocation.trim(),
    contactNumber: contactNumber.trim()
  });
  const isSavedUnchanged = Boolean(savedSignature && savedSignature === currentEditSignature);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer || saving || isSavedUnchanged) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    const digits = contactNumber.replace(/\D+/g, '');
    const cleanPrefix = normalizeCustomerPrefix(customerPrefix);
    const cleanName = cleanPrefix ? stripLeadingCustomerPrefix(customerName, cleanPrefix) : customerName.trim();
    if (cleanName.length < 2) {
      setErrorMsg('Customer name must be at least 2 characters.');
      return;
    }
    if (primaryLocation.trim().length < 2) {
      setErrorMsg('Primary location must be at least 2 characters.');
      return;
    }
    if (digits.length < 6) {
      setErrorMsg('Contact number must contain at least 6 numeric digits.');
      return;
    }

    setSaving(true);
    try {
      const updated = await updateCustomerProfile({
        customerId: editingCustomer.customerId,
        customerPrefix: cleanPrefix,
        customerName: cleanName,
        primaryLocation: primaryLocation.trim(),
        contactNumber: contactNumber.trim()
      });
      setSavedSignature(currentEditSignature);
      setSuccessMsg(
        `Saved ${formatCustomerDisplayName(updated.customerName, updated.customerPrefix)} successfully.`
      );
      setSelectedCustomerId(updated.customerId);
      setIsFormOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  };

  const sitesByCustomer = useMemo(() => {
    const map = new Map<string, SiteRecord[]>();
    for (const site of sites) {
      if (site.isDeleted || !site.isLatestValidVersion || !site.customerId) continue;
      const list = map.get(site.customerId) || [];
      list.push(site);
      map.set(site.customerId, list);
    }
    return map;
  }, [sites]);

  const invoicesByCustomer = useMemo(() => {
    const map = new Map<string, InvoiceRecord[]>();
    for (const inv of invoices) {
      if (inv.isDeleted || !inv.customerId) continue;
      const list = map.get(inv.customerId) || [];
      list.push(inv);
      map.set(inv.customerId, list);
    }
    return map;
  }, [invoices]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const active = customers.filter((c) => !c.isDeleted);
    if (!q) return active;
    return active.filter(
      (c) =>
        formatCustomerDisplayName(c.customerName, c.customerPrefix).toLowerCase().includes(q) ||
        c.customerName.toLowerCase().includes(q) ||
        c.primaryLocation.toLowerCase().includes(q) ||
        c.contactNumber.toLowerCase().includes(q)
    );
  }, [customers, searchQuery]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.customerId === selectedCustomerId) || null,
    [customers, selectedCustomerId]
  );

  const selectedSites = selectedCustomer ? sitesByCustomer.get(selectedCustomer.customerId) || [] : [];
  const selectedInvoices = selectedCustomer ? invoicesByCustomer.get(selectedCustomer.customerId) || [] : [];
  const selectedCustomerPayments = useMemo(() => {
    if (!selectedCustomer) return [];
    const custSiteIds = new Set(selectedSites.map((s) => s.originalRecordId || s.id));
    const custInvIds = new Set(selectedInvoices.map((i) => i.invoiceId));
    return deduplicatePaymentHistory(paymentHistory).filter(
      (p) =>
        p.customerId === selectedCustomer.customerId ||
        (p.invoiceId ? custInvIds.has(p.invoiceId) : false) ||
        custSiteIds.has(p.stableSiteId)
    );
  }, [selectedCustomer, selectedSites, selectedInvoices, paymentHistory]);

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900">
              Customers
            </h1>
          </div>
        </div>
      </div>

      {successMsg && (
        <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <div className="bg-white p-3 rounded-2xl border border-slate-200 shadow-sm">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            placeholder="Search by customer name, location, or mobile number..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm outline-none focus:bg-white focus:border-sky-500 font-medium"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
          {filteredCustomers.length === 0 ? (
            <div className="py-12 px-4 text-center text-slate-400 text-xs sm:text-sm">
              No customers found.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredCustomers.map((cust) => {
                const custSites = sitesByCustomer.get(cust.customerId) || [];
                const sortedCustSites = [...custSites].sort((a, b) => b.workDate.localeCompare(a.workDate));
                const latestSite = sortedCustSites[0] || null;
                const isSelected = cust.customerId === selectedCustomerId;
                const displayName = formatCustomerDisplayName(cust.customerName, cust.customerPrefix);
                return (
                  <div
                    key={cust.customerId}
                    data-testid={`customer-row-${cust.customerId}`}
                    className={`p-3.5 transition-colors space-y-2 ${
                      isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    {/* First line: Customer Name + Location + Mobile Number */}
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs sm:text-sm min-w-0">
                      <span className="font-black text-slate-900 truncate">{displayName}</span>
                      <span className="text-slate-400">•</span>
                      <span className="inline-flex items-center gap-1 text-slate-700 font-medium truncate">
                        <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span>{cust.primaryLocation}</span>
                      </span>
                      <span className="text-slate-400">•</span>
                      <a
                        href={`tel:${cust.contactNumber}`}
                        className="inline-flex items-center gap-1 text-sky-700 font-semibold hover:underline shrink-0"
                      >
                        <Phone className="w-3.5 h-3.5 shrink-0" />
                        <span>{cust.contactNumber}</span>
                      </a>
                    </div>

                    {/* Second line: View History + Site + Edit */}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedCustomerId(cust.customerId)}
                        className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs"
                      >
                        View History
                      </button>
                      <button
                        type="button"
                        disabled={!latestSite}
                        onClick={() => {
                          if (latestSite) {
                            onOpenSiteRecord(latestSite.id, latestSite.calendarYear || latestSite.year);
                          }
                        }}
                        className="px-2.5 py-1.5 bg-orange-50 hover:bg-orange-100 disabled:opacity-40 text-orange-800 font-bold rounded-lg text-xs inline-flex items-center gap-1"
                      >
                        <Building2 className="w-3.5 h-3.5" />
                        <span>Site</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(cust)}
                        aria-label={`Edit ${displayName}`}
                        className="px-2.5 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold rounded-lg text-xs inline-flex items-center gap-1"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm p-4 space-y-4">
          {!selectedCustomer ? (
            <div className="py-10 text-center text-slate-400 text-xs">
              Select a customer.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="min-w-0">
                  <h2 className="text-base font-black text-slate-900 truncate">
                    {formatCustomerDisplayName(selectedCustomer.customerName, selectedCustomer.customerPrefix)}
                  </h2>
                  <div className="text-xs text-slate-600 mt-0.5">
                    {selectedCustomer.contactNumber} • {selectedCustomer.primaryLocation}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openEditForm(selectedCustomer)}
                  className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold shrink-0"
                >
                  Edit
                </button>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-sky-600" />
                    Site History ({selectedSites.length})
                  </span>
                </div>
                {selectedSites.length === 0 ? (
                  <p className="text-xs text-slate-400">No site records.</p>
                ) : (
                  <div className="space-y-1.5 max-h-52 overflow-y-auto">
                    {selectedSites.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => onOpenSiteRecord(s.id, s.calendarYear || s.year)}
                        className="w-full text-left p-2.5 rounded-xl bg-slate-50 hover:bg-sky-50 border border-slate-100 text-xs space-y-0.5"
                      >
                        <div className="flex items-center justify-between font-bold text-slate-800">
                          <span>
                            {formatIsoDateToDisplayDDMMYYYY(s.workDate)}
                            {s.billNumber?.trim() ? ` • Bill #${s.billNumber}` : ''}
                          </span>
                          <span>{formatIndianRupees(toRupees(s.finalValuePaise))}</span>
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {s.location} • {s.totalTanks} tank(s) • {s.paymentMode}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                    Invoice History ({selectedInvoices.length})
                  </span>
                  {onOpenBillingForCustomer && selectedInvoices.length > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenBillingForCustomer(selectedCustomer.customerId)}
                      className="text-[11px] font-bold text-sky-700 hover:underline"
                    >
                      Open in Billing
                    </button>
                  )}
                </div>
                {selectedInvoices.length === 0 ? (
                  <p className="text-xs text-slate-400">No invoices.</p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {selectedInvoices.map((inv) => {
                      const duePaise = Math.max(0, (inv.totalPaise || 0) - (inv.paidPaise || 0));
                      return (
                        <div
                          key={inv.invoiceId}
                          data-testid={`customer-invoice-history-${inv.invoiceId}`}
                          className="p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-100 text-xs flex items-center justify-between gap-2"
                        >
                          <div>
                            <div className="font-bold text-slate-900">Receipt #{inv.invoiceNumber}</div>
                            <div className="text-[11px] text-slate-500">
                              {formatIsoDateToDisplayDDMMYYYY(inv.invoiceDate)} • {inv.paymentMode}
                            </div>
                            <div className="text-[11px] text-slate-600 tabular-nums mt-0.5">
                              Received: <strong className="text-emerald-700">{formatIndianRupees(toRupees(inv.paidPaise))}</strong>
                              {' • '}
                              {duePaise > 0 ? (
                                <span className="text-red-700 font-bold">
                                  Due: {formatIndianRupees(toRupees(duePaise))}
                                </span>
                              ) : (
                                <span className="text-emerald-700 font-bold">Settled</span>
                              )}
                            </div>
                          </div>
                          <div className="font-black text-emerald-800 shrink-0 tabular-nums">
                            {formatIndianRupees(toRupees(inv.totalPaise))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                {selectedCustomerPayments.length > 0 && (
                  <div className="pt-2 space-y-1.5" data-testid="customer-payment-collections-history">
                    <div className="text-[11px] font-bold text-slate-700">
                      Payment Collections ({selectedCustomerPayments.length})
                    </div>
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {selectedCustomerPayments.map((p) => (
                        <div
                          key={p.paymentId}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px] flex items-center justify-between gap-2"
                        >
                          <span className="text-slate-700 tabular-nums">
                            {formatIsoDateToDisplayDDMMYYYY(p.paymentDate)} • <strong>{p.paymentMode}</strong>
                          </span>
                          <strong className="text-emerald-700 tabular-nums">
                            {formatIndianRupees(toRupees(p.amountPaise))}
                          </strong>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {isFormOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                Edit Customer Details
              </h2>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                aria-label="Close customer form"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-4 space-y-3 text-xs">
              {errorMsg && (
                <div role="alert" className="p-2.5 bg-red-50 border border-red-200 text-red-800 rounded-xl font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
                  <span>{errorMsg}</span>
                </div>
              )}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block font-bold text-slate-700">Prefix &amp; Customer Name</label>
                  <button
                    type="button"
                    data-testid="customer-form-recent-call-plus-btn"
                    aria-label="Pick phone number from recent calls or contacts"
                    onClick={() => setIsCallPickerOpen(true)}
                    className="w-6 h-6 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 inline-flex items-center justify-center shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    aria-label="Customer Prefix"
                    value={customerPrefix}
                    onChange={(e) => setCustomerPrefix(normalizeCustomerPrefix(e.target.value))}
                    className="w-28 shrink-0 px-2 py-2 bg-slate-50 border border-slate-200 rounded-xl font-semibold text-slate-800 outline-none focus:bg-white focus:border-sky-500"
                  >
                    {CUSTOMER_PREFIX_OPTIONS.map((opt) => (
                      <option key={opt.value || 'none'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Full name or apartment / company"
                    className="flex-1 min-w-0 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none focus:bg-white focus:border-sky-500"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Contact Number</label>
                <input
                  type="text"
                  required
                  value={contactNumber}
                  onChange={(e) => setContactNumber(e.target.value)}
                  placeholder="Phone number (min 6 digits)"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none focus:bg-white focus:border-sky-500"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Primary Location</label>
                <input
                  type="text"
                  required
                  value={primaryLocation}
                  onChange={(e) => setPrimaryLocation(e.target.value)}
                  placeholder="Area / city"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none focus:bg-white focus:border-sky-500"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="px-3.5 py-2 text-slate-600 hover:bg-slate-100 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  data-testid="customer-save-btn"
                  aria-label={isSavedUnchanged ? 'Saved' : 'Save Customer Changes'}
                  title={isSavedUnchanged ? 'Saved' : 'Save Customer Changes'}
                  disabled={saving || isSavedUnchanged}
                  className={`p-2.5 text-white font-bold rounded-xl inline-flex items-center justify-center disabled:opacity-60 ${
                    isSavedUnchanged ? 'bg-emerald-600 cursor-not-allowed' : 'bg-sky-600 hover:bg-sky-700'
                  }`}
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : isSavedUnchanged ? (
                    <CheckCircle2 className="w-4 h-4" data-testid="customer-saved-icon" />
                  ) : (
                    <Save className="w-4 h-4" data-testid="customer-save-icon" />
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <RecentCallPickerModal
        isOpen={isCallPickerOpen}
        onClose={() => setIsCallPickerOpen(false)}
        onSelectContact={handlePickedCallOrContact}
      />
    </div>
  );
};
