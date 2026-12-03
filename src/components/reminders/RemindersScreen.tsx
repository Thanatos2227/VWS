import React, { useState } from 'react';
import type {
  CustomerRecord,
  CustomServiceReminderRecord,
  ServiceReminderItem
} from '../../types/database';
import {
  createCustomReminder,
  updateCustomReminder
} from '../../services/reminderService';
import { formatDisplayDate } from '../../utils/reminders';
import { getKolkataDateString } from '../../utils/kolkataDate';
import {
  BellRing,
  Plus,
  CheckCircle2,
  Calendar,
  MapPin,
  Phone,
  Edit3,
  AlertTriangle,
  Check,
  Loader2,
  X
} from 'lucide-react';

interface RemindersScreenProps {
  annualReminders: ServiceReminderItem[];
  customReminders: CustomServiceReminderRecord[];
  customers: CustomerRecord[];
  onSelectAnnualReminder: (item: ServiceReminderItem) => void;
  onMarkAnnualRead: (item: ServiceReminderItem) => void;
}

export const RemindersScreen: React.FC<RemindersScreenProps> = ({
  annualReminders,
  customReminders,
  customers,
  onSelectAnnualReminder,
  onMarkAnnualRead
}) => {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingReminder, setEditingReminder] = useState<CustomServiceReminderRecord | null>(null);

  const [title, setTitle] = useState('Annual Tank Service Follow-up');
  const [customerId, setCustomerId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [contactNumber, setContactNumber] = useState('');
  const [location, setLocation] = useState('');
  const [dueDate, setDueDate] = useState(getKolkataDateString());
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const openCreateModal = () => {
    setEditingReminder(null);
    setTitle('Service Follow-up');
    setCustomerId('');
    setCustomerName('');
    setContactNumber('');
    setLocation('');
    setDueDate(getKolkataDateString());
    setNotes('');
    setErrorMsg(null);
    setIsModalOpen(true);
  };

  const openEditModal = (rem: CustomServiceReminderRecord) => {
    setEditingReminder(rem);
    setTitle(rem.title);
    setCustomerId(rem.customerId || '');
    setCustomerName(rem.customerName);
    setContactNumber(rem.contactNumber);
    setLocation(rem.location);
    setDueDate(rem.dueDate);
    setNotes(rem.notes || '');
    setErrorMsg(null);
    setIsModalOpen(true);
  };

  const handleSaveReminder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    setSaving(true);
    try {
      if (editingReminder) {
        await updateCustomReminder({
          reminderId: editingReminder.reminderId,
          title,
          customerName,
          contactNumber,
          location,
          dueDate,
          notes,
          status: editingReminder.status
        });
        setSuccessMsg(`Updated reminder "${title.trim()}".`);
      } else {
        await createCustomReminder({
          title,
          customerName,
          contactNumber,
          location,
          dueDate,
          notes,
          customerId: customerId || null
        });
        setSuccessMsg(`Created local reminder "${title.trim()}" for ${dueDate}.`);
      }
      setIsModalOpen(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save reminder.');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (rem: CustomServiceReminderRecord) => {
    setErrorMsg(null);
    try {
      await updateCustomReminder({
        reminderId: rem.reminderId,
        title: rem.title,
        customerName: rem.customerName,
        contactNumber: rem.contactNumber,
        location: rem.location,
        dueDate: rem.dueDate,
        notes: rem.notes,
        status: rem.status === 'PENDING' ? 'COMPLETED' : 'PENDING'
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update reminder status.');
    }
  };

  return (
    <div className="space-y-4 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl p-3.5 sm:p-5 border border-slate-200 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <BellRing className="w-4 h-4" />
            </div>
            <h1 className="text-base sm:text-xl font-black text-slate-900">
              Service Reminders Center
            </h1>
          </div>
          <p className="text-[11px] sm:text-xs text-slate-500 mt-1">
            Automatic annual tank cleaning anniversaries + custom offline follow-up reminders.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white font-bold rounded-xl text-xs sm:text-sm inline-flex items-center gap-1.5"
        >
          <Plus className="w-4 h-4" />
          <span>New Local Reminder</span>
        </button>
      </div>

      {successMsg && (
        <div role="status" className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-semibold">
          {successMsg}
        </div>
      )}
      {errorMsg && !isModalOpen && (
        <div role="alert" className="p-3 bg-red-50 border border-red-200 text-red-800 rounded-2xl text-xs font-medium">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              Due Annual Anniversaries ({annualReminders.length})
            </h2>
            <span className="text-[11px] text-slate-500 font-semibold">
              {annualReminders.filter((r) => !r.isRead).length} Unread
            </span>
          </div>

          {annualReminders.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs">
              No annual tank cleaning anniversaries due in the current calendar month.
            </div>
          ) : (
            <div className="space-y-2.5">
              {annualReminders.map((item) => (
                <div
                  key={item.reminderId}
                  className={`p-3 rounded-2xl border text-xs space-y-1.5 ${
                    item.isRead ? 'bg-slate-50 border-slate-200' : 'bg-sky-50/70 border-sky-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectAnnualReminder(item)}
                      className="font-bold text-slate-900 hover:text-sky-700 text-sm text-left truncate"
                    >
                      {item.customerName}
                    </button>
                    {!item.isRead ? (
                      <button
                        type="button"
                        onClick={() => onMarkAnnualRead(item)}
                        className="px-2 py-1 bg-white border border-sky-200 text-sky-700 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 shrink-0"
                      >
                        <Check className="w-3 h-3" />
                        Mark Read
                      </button>
                    ) : (
                      <span className="text-[10px] font-bold text-emerald-700">Read</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3 gap-y-0.5">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-slate-400" />
                      Due {formatDisplayDate(item.dueDate)} (#{item.anniversaryNumber} yr)
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3 h-3 text-slate-400" />
                      {item.contactNumber}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-slate-400" />
                      {item.location}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              Custom Scheduled Reminders ({customReminders.length})
            </h2>
            <span className="text-[11px] text-slate-500 font-semibold">
              {customReminders.filter((r) => r.status === 'PENDING').length} Pending
            </span>
          </div>

          {customReminders.length === 0 ? (
            <div className="py-10 text-center text-slate-400 text-xs">
              No custom reminders yet. Click &quot;New Local Reminder&quot; to schedule a service follow-up.
            </div>
          ) : (
            <div className="space-y-2.5">
              {customReminders.map((rem) => (
                <div
                  key={rem.reminderId}
                  className={`p-3 rounded-2xl border text-xs space-y-1.5 ${
                    rem.status === 'COMPLETED' ? 'bg-slate-50 border-slate-200 opacity-80' : 'bg-amber-50/50 border-amber-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 text-sm truncate">{rem.title}</div>
                      <div className="text-[11px] font-semibold text-slate-700">{rem.customerName}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(rem)}
                        className="p-1.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg text-slate-600"
                        aria-label={`Edit reminder ${rem.title}`}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleStatus(rem)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 ${
                          rem.status === 'COMPLETED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-sky-600 hover:bg-sky-700 text-white'
                        }`}
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{rem.status === 'COMPLETED' ? 'Completed' : 'Mark Done'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-3">
                    <span>Due: {rem.dueDate}</span>
                    {rem.contactNumber && <span>{rem.contactNumber}</span>}
                    {rem.location && <span>{rem.location}</span>}
                  </div>
                  {rem.notes && <p className="text-[11px] text-slate-500">{rem.notes}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {isModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-sm sm:text-base font-bold text-slate-900">
                {editingReminder ? 'Edit Local Reminder' : 'Create Local Reminder'}
              </h2>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="Close reminder form"
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveReminder} className="p-4 space-y-3 text-xs">
              {errorMsg && (
                <div role="alert" className="p-2.5 bg-red-50 border border-red-200 text-red-800 rounded-xl font-medium flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {!editingReminder && customers.length > 0 && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Link Customer (Optional)</label>
                  <select
                    value={customerId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomerId(val);
                      const found = customers.find((c) => c.customerId === val);
                      if (found) {
                        setCustomerName(found.customerName);
                        setContactNumber(found.contactNumber);
                        setLocation(found.primaryLocation);
                      }
                    }}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                  >
                    <option value="">-- Enter customer details manually --</option>
                    {customers.map((c) => (
                      <option key={c.customerId} value={c.customerId}>
                        {c.customerId} — {c.customerName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">Reminder Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Customer Name</label>
                <input
                  type="text"
                  required
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Customer name"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Due Date</label>
                  <input
                    type="date"
                    required
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Contact</label>
                  <input
                    type="text"
                    value={contactNumber}
                    onChange={(e) => setContactNumber(e.target.value)}
                    placeholder="Phone"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Location</label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Area / address"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl font-medium"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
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
                  <span>{editingReminder ? 'Save Changes' : 'Save Reminder'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
