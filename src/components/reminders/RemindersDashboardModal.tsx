import React, { useState, useMemo } from 'react';
import {
  Bell,
  Settings,
  X,
  Search,
  ArrowUpDown,
  Phone,
  MapPin,
  Calendar,
  Clock,
  CheckCircle2,
  AlertCircle,
  Edit3,
  RotateCcw,
  Plus,
  Loader2,
  Check
} from 'lucide-react';
import {
  CustomerReminderRecord,
  ReminderComputedStatus,
  SiteRecord
} from '../../types/database';
import {
  DEFAULT_REMINDER_INTERVAL_DAYS,
  MIN_REMINDER_INTERVAL_DAYS,
  MAX_REMINDER_INTERVAL_DAYS,
  REMINDER_INTERVAL_PRESETS,
  ReminderFilterCategory,
  ReminderSortOrder,
  buildCustomerIdentityKey,
  computeReminderStatus,
  getLocalDateString,
  getReminderDaysDelta,
  normalizeIntervalDays,
  sortReminders
} from '../../services/reminderService';

interface RemindersDashboardModalProps {
  isOpen: boolean;
  onClose: () => void;
  reminders: CustomerReminderRecord[];
  sites: SiteRecord[];
  defaultIntervalDays: number;
  referenceDate?: string;
  onSaveDefaultInterval: (days: number) => Promise<void>;
  onCompleteReminder: (reminderId: string) => Promise<void>;
  onEditReminder: (reminder: CustomerReminderRecord) => void;
  onStartNewService: (reminder: CustomerReminderRecord) => void;
  onConfigureSiteReminder: (site: SiteRecord) => void;
}

const STATUS_BADGE_CONFIG: Record<
  ReminderComputedStatus,
  { label: string; className: string }
> = {
  OVERDUE: {
    label: 'OVERDUE',
    className: 'bg-rose-100 text-rose-800 border border-rose-200'
  },
  DUE_TODAY: {
    label: 'DUE TODAY',
    className: 'bg-amber-100 text-amber-800 border border-amber-200'
  },
  UPCOMING: {
    label: 'UPCOMING',
    className: 'bg-sky-100 text-sky-800 border border-sky-200'
  },
  COMPLETED: {
    label: 'COMPLETED',
    className: 'bg-emerald-100 text-emerald-800 border border-emerald-200'
  }
};

export const RemindersDashboardModal: React.FC<RemindersDashboardModalProps> = ({
  isOpen,
  onClose,
  reminders,
  sites,
  defaultIntervalDays,
  referenceDate,
  onSaveDefaultInterval,
  onCompleteReminder,
  onEditReminder,
  onStartNewService,
  onConfigureSiteReminder
}) => {
  const todayStr = referenceDate || getLocalDateString();

  const [activeCategory, setActiveCategory] = useState<ReminderFilterCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortOrder, setSortOrder] = useState<ReminderSortOrder>('earliest');
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [showUnscheduled, setShowUnscheduled] = useState<boolean>(false);

  const safeDefault = normalizeIntervalDays(defaultIntervalDays || DEFAULT_REMINDER_INTERVAL_DAYS);
  const [settingsIntervalInput, setSettingsIntervalInput] = useState<string>(String(safeDefault));
  const [savingSettings, setSavingSettings] = useState<boolean>(false);
  const [settingsFeedback, setSettingsFeedback] = useState<string | null>(null);
  const [completingId, setCompletingId] = useState<string | null>(null);

  const enrichedReminders = useMemo(() => {
    return reminders.map((r) => ({
      record: r,
      computedStatus: computeReminderStatus(r, todayStr),
      daysDelta: getReminderDaysDelta(r.nextReminderDate, todayStr)
    }));
  }, [reminders, todayStr]);

  const counts = useMemo(() => {
    let overdue = 0;
    let dueToday = 0;
    let upcoming = 0;
    let completed = 0;

    for (const item of enrichedReminders) {
      if (item.computedStatus === 'OVERDUE') overdue++;
      else if (item.computedStatus === 'DUE_TODAY') dueToday++;
      else if (item.computedStatus === 'UPCOMING') upcoming++;
      else if (item.computedStatus === 'COMPLETED') completed++;
    }

    return {
      all: enrichedReminders.length,
      overdue,
      dueToday,
      upcoming,
      completed,
      alertTotal: overdue + dueToday
    };
  }, [enrichedReminders]);

  const unscheduledActiveSites = useMemo(() => {
    const activeSites = sites.filter((s) => s.isLatestValidVersion && !s.isDeleted);
    const activeCustomerKeys = new Set(
      reminders
        .filter((r) => !r.isDeleted && r.status === 'ACTIVE')
        .map((r) => r.customerKey)
    );
    const activeSiteOriginalIds = new Set(
      reminders
        .filter((r) => !r.isDeleted && r.status === 'ACTIVE')
        .map((r) => r.sourceSiteOriginalId)
    );

    return activeSites.filter((s) => {
      const origId = s.originalRecordId || s.id;
      const key = buildCustomerIdentityKey(s.customerName, s.contactNumber);
      return !activeSiteOriginalIds.has(origId) && !activeCustomerKeys.has(key);
    });
  }, [sites, reminders]);

  const filteredAndSortedReminders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = enrichedReminders.filter(({ record, computedStatus }) => {
      if (activeCategory === 'overdue' && computedStatus !== 'OVERDUE') return false;
      if (activeCategory === 'due_today' && computedStatus !== 'DUE_TODAY') return false;
      if (activeCategory === 'upcoming' && computedStatus !== 'UPCOMING') return false;
      if (activeCategory === 'completed' && computedStatus !== 'COMPLETED') return false;

      if (q) {
        const matchesName = record.customerName.toLowerCase().includes(q);
        const matchesPhone = record.contactNumber.toLowerCase().includes(q);
        const matchesLocation = record.location.toLowerCase().includes(q);
        if (!matchesName && !matchesPhone && !matchesLocation) return false;
      }

      return true;
    });

    const sortedRecords = sortReminders(
      filtered.map((item) => item.record),
      sortOrder
    );

    const statusMap = new Map(
      filtered.map((item) => [item.record.id, { computedStatus: item.computedStatus, daysDelta: item.daysDelta }])
    );

    return sortedRecords.map((record) => ({
      record,
      ...statusMap.get(record.id)!
    }));
  }, [enrichedReminders, activeCategory, searchQuery, sortOrder]);

  if (!isOpen) return null;

  const handleToggleSettings = () => {
    setShowSettings((prev) => {
      const next = !prev;
      if (next) {
        setSettingsIntervalInput(String(safeDefault));
        setSettingsFeedback(null);
      }
      return next;
    });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsFeedback(null);

    const parsed = Math.round(Number(settingsIntervalInput));
    if (
      !Number.isFinite(parsed) ||
      parsed < MIN_REMINDER_INTERVAL_DAYS ||
      parsed > MAX_REMINDER_INTERVAL_DAYS
    ) {
      setSettingsFeedback(
        `Please enter a valid interval between ${MIN_REMINDER_INTERVAL_DAYS} and ${MAX_REMINDER_INTERVAL_DAYS} days.`
      );
      return;
    }

    setSavingSettings(true);
    try {
      await onSaveDefaultInterval(parsed);
      setSettingsFeedback(`Default interval updated to ${parsed} days for future entries.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save reminder settings.';
      setSettingsFeedback(msg);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleComplete = async (reminderId: string) => {
    setCompletingId(reminderId);
    try {
      await onCompleteReminder(reminderId);
    } finally {
      setCompletingId(null);
    }
  };

  const formatDeltaText = (computedStatus: ReminderComputedStatus, daysDelta: number): string => {
    if (computedStatus === 'COMPLETED') {
      return 'Cycle completed';
    }
    if (daysDelta < 0) {
      const overdueDays = Math.abs(daysDelta);
      return `${overdueDays} ${overdueDays === 1 ? 'day' : 'days'} overdue`;
    }
    if (daysDelta === 0) {
      return 'Due today';
    }
    return `${daysDelta} ${daysDelta === 1 ? 'day' : 'days'} remaining`;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reminders-dashboard-title"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-sky-700 via-sky-600 to-cyan-600 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-3">
            <div className="relative w-10 h-10 rounded-xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <Bell className="w-5 h-5 text-white" />
              {counts.alertTotal > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] font-black flex items-center justify-center shadow">
                  {counts.alertTotal}
                </span>
              )}
            </div>
            <div className="min-w-0">
              <h2 id="reminders-dashboard-title" className="text-base sm:text-lg font-black leading-tight">
                Customer Service Reminders
              </h2>
              <p className="text-[11px] sm:text-xs text-sky-100">
                Follow-up tracker • Default interval: {safeDefault} days
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-1.5 shrink-0">
            {unscheduledActiveSites.length > 0 && (
              <button
                type="button"
                onClick={() => setShowUnscheduled((prev) => !prev)}
                className="px-2.5 py-1.5 bg-white/15 hover:bg-white/25 text-white rounded-xl text-xs font-bold border border-white/20 transition-colors flex items-center gap-1"
                title="Configure reminders for existing customer sites"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Add Reminder</span>
                <span className="text-[10px] bg-white/20 px-1.5 py-0.2 rounded-full">
                  {unscheduledActiveSites.length}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={handleToggleSettings}
              aria-label="Reminder Settings"
              title="Reminder Settings"
              className={`p-2 rounded-xl transition-colors border ${
                showSettings
                  ? 'bg-white text-sky-700 border-white'
                  : 'bg-white/15 hover:bg-white/25 text-white border-white/20'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Reminders"
              className="p-2 bg-white/15 hover:bg-white/25 text-white rounded-xl border border-white/20 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Reminder Settings Drawer */}
        {showSettings && (
          <form
            onSubmit={handleSaveSettings}
            className="px-4 sm:px-6 py-4 bg-sky-50/90 border-b border-sky-200 space-y-3"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-black uppercase tracking-wider text-sky-900">
                  Default Reminder Interval Settings
                </h3>
                <p className="text-[11px] text-sky-800">
                  Applies only to new customer entries and new reminder cycles. Previously saved reminders keep their own dates and intervals.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {REMINDER_INTERVAL_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setSettingsIntervalInput(String(preset));
                      setSettingsFeedback(null);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition-colors ${
                      Number(settingsIntervalInput) === preset
                        ? 'bg-sky-600 text-white border-sky-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {preset}d
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="default-reminder-interval-input"
                className="text-xs font-bold text-slate-700"
              >
                Default Days:
              </label>
              <input
                id="default-reminder-interval-input"
                type="number"
                min={MIN_REMINDER_INTERVAL_DAYS}
                max={MAX_REMINDER_INTERVAL_DAYS}
                value={settingsIntervalInput}
                onChange={(e) => {
                  setSettingsIntervalInput(e.target.value);
                  setSettingsFeedback(null);
                }}
                className="w-24 px-2.5 py-1.5 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:border-sky-500 outline-none"
              />
              <button
                type="submit"
                disabled={savingSettings}
                className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-bold rounded-xl transition-colors flex items-center gap-1"
              >
                {savingSettings ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>Save Default Interval</span>
                  </>
                )}
              </button>
              {settingsFeedback && (
                <span className="text-xs font-semibold text-sky-900">{settingsFeedback}</span>
              )}
            </div>
          </form>
        )}

        {/* Unscheduled Existing Sites Picker */}
        {showUnscheduled && unscheduledActiveSites.length > 0 && (
          <div className="px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200 space-y-2 max-h-44 overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">
                Customer sites without an active reminder ({unscheduledActiveSites.length})
              </span>
              <button
                type="button"
                onClick={() => setShowUnscheduled(false)}
                className="text-[11px] font-bold text-slate-500 hover:text-slate-800"
              >
                Hide
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {unscheduledActiveSites.map((site) => (
                <div
                  key={site.id}
                  className="bg-white p-2.5 rounded-xl border border-slate-200 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {site.customerName}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {site.workDate} • {site.contactNumber} • {site.location}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setShowUnscheduled(false);
                      onConfigureSiteReminder(site);
                    }}
                    className="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white text-[11px] font-bold rounded-lg shrink-0"
                  >
                    Set Reminder
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Summary Cards */}
        <div className="px-4 sm:px-6 pt-4 pb-2 bg-slate-50/70 border-b border-slate-100 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <button
              type="button"
              onClick={() => setActiveCategory('all')}
              className={`p-2.5 rounded-2xl border text-left transition-all ${
                activeCategory === 'all'
                  ? 'bg-slate-900 text-white border-slate-900 shadow-sm'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-80">
                All Reminders
              </div>
              <div className="text-lg font-black mt-0.5">{counts.all}</div>
            </button>

            <button
              type="button"
              onClick={() => setActiveCategory('overdue')}
              className={`p-2.5 rounded-2xl border text-left transition-all ${
                activeCategory === 'overdue'
                  ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                  : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50/60'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                Overdue
              </div>
              <div className="text-lg font-black mt-0.5">{counts.overdue}</div>
            </button>

            <button
              type="button"
              onClick={() => setActiveCategory('due_today')}
              className={`p-2.5 rounded-2xl border text-left transition-all ${
                activeCategory === 'due_today'
                  ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                  : 'bg-white text-amber-700 border-amber-200 hover:bg-amber-50/60'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                Due Today
              </div>
              <div className="text-lg font-black mt-0.5">{counts.dueToday}</div>
            </button>

            <button
              type="button"
              onClick={() => setActiveCategory('upcoming')}
              className={`p-2.5 rounded-2xl border text-left transition-all ${
                activeCategory === 'upcoming'
                  ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                  : 'bg-white text-sky-700 border-sky-200 hover:bg-sky-50/60'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                Upcoming
              </div>
              <div className="text-lg font-black mt-0.5">{counts.upcoming}</div>
            </button>

            <button
              type="button"
              onClick={() => setActiveCategory('completed')}
              className={`col-span-2 sm:col-span-1 p-2.5 rounded-2xl border text-left transition-all ${
                activeCategory === 'completed'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
                  : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50/60'
              }`}
            >
              <div className="text-[10px] font-bold uppercase tracking-wider opacity-85">
                Completed
              </div>
              <div className="text-lg font-black mt-0.5">{counts.completed}</div>
            </button>
          </div>

          {/* Search & Sort */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pb-1">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                placeholder="Search by customer name, mobile number, or location..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium focus:border-sky-500 outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 shrink-0">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
              <label htmlFor="reminder-sort-select" className="text-[11px] font-bold text-slate-600">
                Sort:
              </label>
              <select
                id="reminder-sort-select"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as ReminderSortOrder)}
                className="bg-transparent text-xs font-bold text-slate-800 outline-none cursor-pointer"
              >
                <option value="earliest">Earliest Reminder Date</option>
                <option value="latest">Latest Reminder Date</option>
                <option value="name">Customer Name (A–Z)</option>
              </select>
            </div>
          </div>
        </div>

        {/* Scrollable Reminder List */}
        <div
          className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3 bg-slate-50/40"
          data-testid="reminders-scroll-list"
        >
          {reminders.length === 0 ? (
            <div className="py-14 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center">
                <Bell className="w-7 h-7" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-800">No customer reminders yet</h3>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Reminders are automatically offered whenever you add a new customer site entry, or you can attach a reminder to an existing customer record.
                </p>
              </div>
              {unscheduledActiveSites.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowUnscheduled(true)}
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold rounded-xl shadow-sm inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Configure Reminder for Existing Customer</span>
                </button>
              )}
            </div>
          ) : filteredAndSortedReminders.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No reminders match your current category or search query.
            </div>
          ) : (
            filteredAndSortedReminders.map(({ record, computedStatus, daysDelta }) => {
              const badge = STATUS_BADGE_CONFIG[computedStatus];
              const deltaText = formatDeltaText(computedStatus, daysDelta);
              const isActive = computedStatus !== 'COMPLETED';

              return (
                <div
                  key={record.id}
                  data-testid="reminder-card"
                  className={`bg-white rounded-2xl border p-4 shadow-2xs transition-all ${
                    computedStatus === 'OVERDUE'
                      ? 'border-rose-200'
                      : computedStatus === 'DUE_TODAY'
                        ? 'border-amber-200'
                        : 'border-slate-200'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-black text-slate-900">
                          {record.customerName}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-black tracking-wide ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">
                          Cycle #{record.cycleNumber || 1}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <a
                          href={`tel:${record.contactNumber}`}
                          className="flex items-center gap-1 hover:text-sky-700 font-medium"
                        >
                          <Phone className="w-3.5 h-3.5 text-slate-400" />
                          <span>{record.contactNumber}</span>
                        </a>
                        <div className="flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{record.location}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-bold flex items-center gap-1 ${
                          computedStatus === 'OVERDUE'
                            ? 'bg-rose-50 text-rose-700'
                            : computedStatus === 'DUE_TODAY'
                              ? 'bg-amber-50 text-amber-800'
                              : computedStatus === 'UPCOMING'
                                ? 'bg-sky-50 text-sky-700'
                                : 'bg-emerald-50 text-emerald-700'
                        }`}
                      >
                        {computedStatus === 'OVERDUE' ? (
                          <AlertCircle className="w-3.5 h-3.5" />
                        ) : computedStatus === 'COMPLETED' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <Clock className="w-3.5 h-3.5" />
                        )}
                        <span>{deltaText}</span>
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                      <div className="bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100">
                        <span className="block text-[10px] font-semibold text-slate-400 uppercase">
                          Service Date
                        </span>
                        <span className="font-bold text-slate-800 flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-slate-400" />
                          {record.serviceDate}
                        </span>
                      </div>
                      <div className="bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100">
                        <span className="block text-[10px] font-semibold text-slate-400 uppercase">
                          Next Reminder
                        </span>
                        <span className="font-bold text-slate-900">{record.nextReminderDate}</span>
                      </div>
                      <div className="bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100">
                        <span className="block text-[10px] font-semibold text-slate-400 uppercase">
                          Interval
                        </span>
                        <span className="font-bold text-slate-800">{record.intervalDays} days</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {isActive && (
                        <>
                          <button
                            type="button"
                            onClick={() => onEditReminder(record)}
                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-[11px] font-bold transition-colors flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleComplete(record.id)}
                            disabled={completingId === record.id}
                            className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-[11px] font-bold transition-colors flex items-center gap-1 disabled:opacity-50"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Mark Completed</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => onStartNewService(record)}
                        className="px-2.5 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-[11px] font-bold transition-colors flex items-center gap-1"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>New Service</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
