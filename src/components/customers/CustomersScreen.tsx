import React, { useMemo, useState } from 'react';
import type { CustomerRecord, InvoiceRecord, SiteRecord } from '../../types/database';
import { createCustomerProfile, updateCustomerProfile } from '../../services/customerService';
import { formatIndianRupees, toRupees } from '../../utils/money';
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
  Loader2
} from 'lucide-react';

interface CustomersScreenProps {
  customers: CustomerRecord[];
  sites: SiteRecord[];
  invoices: InvoiceRecord[];
  onOpenSiteRecord: (siteId: string, siteYear: number) => void;
  onOpenBillingForCustomer?: (customerId: string) => void;
}

export const CustomersScreen: React.FC<CustomersScreenProps> = ({
  customers,
  sites,
  invoices,
  onOpenSiteRecord,
  onOpenBillingForCustomer
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerRecord | null>(null);

  const [customerName, setCustomerName] = useState('');
  const [primaryLocation, setPrimaryLocation] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const openNewForm = () => {
    setEditingCustomer(null);
    setCustomerName('');
    setPrimaryLocation('');
    setContactNumber('');
    setErrorMsg(null);
    setIsFormOpen(true);
  };

  const openEditForm = (cust: CustomerRecord) => {
    setEditingCustomer(cust);
    setCustomerName(cust.customerName);
    setPrimaryLocation(cust.primaryLocation);
    setContactNumber(cust.contactNumber);
    setErrorMsg(null);
    setIsFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);

    const digits = contactNumber.replace(/\D+/g, '');
    if (customerName.trim().length < 2) {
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
      if (editingCustomer) {
        const updated = await updateCustomerProfile({
          customerId: editingCustomer.customerId,
          customerName: customerName.trim(),
          primaryLocation: primaryLocation.trim(),
          contactNumber: contactNumber.trim()
        });
        setSuccessMsg(`Updated customer ${updated.customerId} (${updated.customerName}).`);
        setSelectedCustomerId(updated.customerId);
      } else {
        const created = await createCustomerProfile({
          customerName: customerName.trim(),
          primaryLocation: primaryLocation.trim(),
          contactNumber: contactNumber.trim()
        });
        setSuccessMsg(`Added customer ${created.customerId} (${created.customerName}).`);
        setSelectedCustomerId(created.customerId);
      }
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
        c.customerId.toLowerCase().includes(q) ||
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

  return (
    <div className="space-y-3.5 sm:space-y-5 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900">
              Customer Directory &amp; History
            </h1>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1">
            {filteredCustomers.length} Registered Customers • Duplicate Phone Protection Active
          </p>
        </div>

        <button
          type="button"
          onClick={openNewForm}
          className="w-full md:w-auto px-4 py-2 sm:py-2.5 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl text-xs sm:text-sm inline-flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>Add Customer</span>
        </button>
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
            placeholder="Search by Customer ID (VWS-CUS-...), name, phone, or location..."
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
              No customers matched. Add a customer profile or create a site entry.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {filteredCustomers.map((cust) => {
                const custSites = sitesByCustomer.get(cust.customerId) || [];
                const custInvoices = invoicesByCustomer.get(cust.customerId) || [];
                const isSelected = cust.customerId === selectedCustomerId;
                return (
                  <div
                    key={cust.customerId}
                    className={`p-3.5 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 ${
                      isSelected ? 'bg-sky-50/70' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedCustomerId(cust.customerId)}
                      className="text-left min-w-0 flex-1 space-y-1"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-sky-100 text-sky-800">
                          {cust.customerId}
                        </span>
                        <span className="font-bold text-slate-900 text-sm truncate">
                          {cust.customerName}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {cust.contactNumber}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-slate-400" />
                          {cust.primaryLocation}
                        </span>
                      </div>
                      <div className="text-[10px] font-semibold text-slate-500">
                        {custSites.length} Sites • {custInvoices.length} Invoices
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedCustomerId(cust.customerId)}
                        className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-lg text-xs"
                      >
                        View History
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditForm(cust)}
                        aria-label={`Edit ${cust.customerName}`}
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
              Select a customer from the directory to view site visits and invoice history.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="min-w-0">
                  <div className="font-mono text-[11px] font-bold text-sky-700">
                    {selectedCustomer.customerId}
                  </div>
                  <h2 className="text-base font-black text-slate-900 truncate">
                    {selectedCustomer.customerName}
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
                  <p className="text-xs text-slate-400">No active site records linked yet.</p>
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
                          <span>{s.workDate} • Bill #{s.billNumber}</span>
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
                  <p className="text-xs text-slate-400">No invoices generated yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {selectedInvoices.map((inv) => (
                      <div
                        key={inv.invoiceId}
                        className="p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-100 text-xs flex items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold text-slate-900">Invoice #{inv.invoiceNumber}</div>
                          <div className="text-[11px] text-slate-500">{inv.invoiceDate} • {inv.paymentMode}</div>
                        </div>
                        <div className="font-black text-emerald-800">
                          {formatIndianRupees(toRupees(inv.totalPaise))}
                        </div>
                      </div>
                    ))}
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
                {editingCustomer ? `Edit Customer (${editingCustomer.customerId})` : 'Add New Customer'}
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
                <label className="block font-bold text-slate-700 mb-1">Customer Name</label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Full name or apartment / company"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium outline-none focus:bg-white focus:border-sky-500"
                />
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
                  disabled={saving}
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingCustomer ? 'Save Customer Changes' : 'Create Customer'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
