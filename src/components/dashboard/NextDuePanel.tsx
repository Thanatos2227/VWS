import React, { useMemo, useState } from 'react';
import type { BusinessBrandingConfig, NextDueCycleType, NextDueStatus } from '../../types/database';
import { formatIsoDateToDisplayDDMMYYYY } from '../../utils/kolkataDate';
import {
  groupNextDueEntriesByMonth,
  type NextDueEntry,
  type NextDueTrackingSummary
} from '../../utils/nextDue';
import { ServiceReminderModal } from './ServiceReminderModal';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  MapPin,
  MessageCircle,
  Phone,
  Search,
  UserCheck,
  X
} from 'lucide-react';

export interface NextDuePanelProps {
  summary: NextDueTrackingSummary;
  branding?: BusinessBrandingConfig;
  onOpenSiteRecord?: (siteId: string, siteYear: number) => void;
  onOpenCustomerProfile?: (customerId: string) => void;
  onToggleReminderSent?: (entry: NextDueEntry) => void;
}

type CycleFilter = 'ALL' | NextDueCycleType;
type StatusFilter = 'ALL' | NextDueStatus;

function getStatusBadgeClasses(status: NextDueStatus): string {
  switch (status) {
    case 'OVERDUE':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'DUE_TODAY':
      return 'bg-amber-100 text-amber-900 border-amber-300';
    case 'DUE_SOON':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'REMINDER_SENT':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    default:
      return 'bg-sky-100 text-sky-800 border-sky-200';
  }
}

export const NextDuePanel: React.FC<NextDuePanelProps> = ({
  summary,
  branding,
  onOpenSiteRecord,
  onOpenCustomerProfile,
  onToggleReminderSent
}) => {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [cycleFilter, setCycleFilter] = useState<CycleFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [inspectedEntry, setInspectedEntry] = useState<NextDueEntry | null>(null);
  const [reminderModalEntry, setReminderModalEntry] = useState<NextDueEntry | null>(null);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return summary.entries.filter((entry) => {
      if (cycleFilter !== 'ALL' && entry.serviceCycle !== cycleFilter) {
        return false;
      }
      if (statusFilter === 'OVERDUE') {
        if (!entry.isOverdue) return false;
      } else if (statusFilter !== 'ALL' && entry.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = [
          entry.customerDisplayName,
          entry.customerName,
          entry.customerId || '',
          entry.contactNumber,
          entry.siteAddress,
          `site #${entry.siteNumber}`,
          `#${entry.siteNumber}`
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [summary.entries, cycleFilter, statusFilter, searchQuery]);

  const monthGroups = useMemo(
    () => groupNextDueEntriesByMonth(filteredEntries),
    [filteredEntries]
  );

  return (
    <div data-testid="next-due-panel" className="space-y-3.5 sm:space-y-4 min-w-0">
      <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm p-3.5 sm:p-5 space-y-3.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <CalendarClock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black text-slate-900 truncate">
                Next Due Service Tracking
              </h2>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
            <span className="px-2.5 py-1 rounded-full bg-sky-50 text-sky-800 border border-sky-200">
              6-Month: {summary.sixMonthCount}
            </span>
            <span className="px-2.5 py-1 rounded-full bg-teal-50 text-teal-800 border border-teal-200">
              1-Year: {summary.oneYearCount}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3">
          <button
            type="button"
            data-testid="next-due-kpi-upcoming"
            onClick={() => setStatusFilter('ALL')}
            className="text-left p-2.5 sm:p-3 rounded-xl bg-sky-50/70 hover:bg-sky-50 border border-sky-200 transition-colors"
          >
            <div className="text-[10px] font-bold uppercase text-sky-800">Total Upcoming</div>
            <div className="text-lg sm:text-xl font-black text-sky-700 tabular-nums">
              {summary.totalUpcomingCount}
            </div>
          </button>
          <button
            type="button"
            data-testid="next-due-kpi-overdue"
            onClick={() => setStatusFilter((prev) => (prev === 'OVERDUE' ? 'ALL' : 'OVERDUE'))}
            className={`text-left p-2.5 sm:p-3 rounded-xl border transition-colors ${
              statusFilter === 'OVERDUE'
                ? 'bg-red-100 border-red-400 ring-1 ring-red-400'
                : 'bg-red-50/70 hover:bg-red-50 border-red-200'
            }`}
          >
            <div className="text-[10px] font-bold uppercase text-red-800">Overdue</div>
            <div className="text-lg sm:text-xl font-black text-red-700 tabular-nums">
              {summary.overdueCount}
            </div>
          </button>
          <button
            type="button"
            data-testid="next-due-kpi-due-today"
            onClick={() => setStatusFilter((prev) => (prev === 'DUE_TODAY' ? 'ALL' : 'DUE_TODAY'))}
            className="text-left p-2.5 sm:p-3 rounded-xl bg-amber-50/70 hover:bg-amber-50 border border-amber-200 transition-colors"
          >
            <div className="text-[10px] font-bold uppercase text-amber-800">Due Today</div>
            <div className="text-lg sm:text-xl font-black text-amber-700 tabular-nums">
              {summary.dueTodayCount}
            </div>
          </button>
          <button
            type="button"
            data-testid="next-due-kpi-reminder-sent"
            onClick={() => setStatusFilter((prev) => (prev === 'REMINDER_SENT' ? 'ALL' : 'REMINDER_SENT'))}
            className="text-left p-2.5 sm:p-3 rounded-xl bg-emerald-50/70 hover:bg-emerald-50 border border-emerald-200 transition-colors"
          >
            <div className="text-[10px] font-bold uppercase text-emerald-800">Reminder Sent</div>
            <div className="text-lg sm:text-xl font-black text-emerald-700 tabular-nums">
              {summary.reminderSentCount}
            </div>
          </button>
        </div>

        <div className="flex flex-col lg:flex-row gap-2.5 pt-1">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              data-testid="next-due-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search customer, mobile, site #, or address..."
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:bg-white focus:border-sky-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {([
              { id: 'ALL', label: 'All Cycles' },
              { id: '6_MONTH', label: 'Six-Month Service' },
              { id: '1_YEAR', label: 'One-Year Service' }
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                data-testid={`next-due-cycle-${item.id}`}
                onClick={() => setCycleFilter(item.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors ${
                  cycleFilter === item.id
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
          {([
            { id: 'ALL', label: 'All' },
            { id: 'UPCOMING', label: 'Upcoming' },
            { id: 'DUE_SOON', label: 'Due Soon' },
            { id: 'DUE_TODAY', label: 'Due Today' },
            { id: 'OVERDUE', label: `Overdue (${summary.overdueCount})` },
            { id: 'REMINDER_SENT', label: 'Reminder Sent' }
          ] as const).map((st) => (
            <button
              key={st.id}
              type="button"
              data-testid={`next-due-status-filter-${st.id}`}
              onClick={() => setStatusFilter(st.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                statusFilter === st.id
                  ? st.id === 'OVERDUE'
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>
      </div>

      {monthGroups.length === 0 ? (
        <div className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm py-12 px-4 text-center text-slate-400 text-xs sm:text-sm">
          No matching Next Due service entries found.
        </div>
      ) : (
        <div className="space-y-4">
          {monthGroups.map((group) => (
            <section
              key={group.monthKey}
              data-testid={`next-due-month-group-${group.monthKey}`}
              className="bg-white rounded-2xl sm:rounded-3xl border border-slate-200 shadow-sm overflow-hidden"
            >
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-sky-600 shrink-0" />
                  <h3 className="text-xs sm:text-sm font-black text-slate-900">
                    {group.monthLabel}
                  </h3>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] font-bold">
                  <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">
                    {group.entries.length} {group.entries.length === 1 ? 'Service' : 'Services'}
                  </span>
                  {group.overdueCount > 0 && (
                    <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-800 border border-red-200">
                      {group.overdueCount} Overdue
                    </span>
                  )}
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {group.entries.map((entry) => (
                  <div
                    key={entry.dueEventKey}
                    data-testid={`next-due-item-${entry.dueEventKey}`}
                    className="p-3.5 sm:p-4 space-y-2.5 hover:bg-slate-50/50 transition-colors"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-black text-slate-900 text-sm">
                            {entry.customerDisplayName}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              entry.serviceCycle === '6_MONTH'
                                ? 'bg-sky-50 text-sky-800 border-sky-200'
                                : 'bg-teal-50 text-teal-800 border-teal-200'
                            }`}
                          >
                            {entry.serviceCycleLabel}
                          </span>
                          <span
                            data-testid={`next-due-status-badge-${entry.dueEventKey}`}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border inline-flex items-center gap-1 ${getStatusBadgeClasses(
                              entry.status
                            )}`}
                          >
                            {entry.status === 'OVERDUE' && <AlertTriangle className="w-3 h-3" />}
                            {entry.status === 'REMINDER_SENT' && <CheckCircle2 className="w-3 h-3" />}
                            {(entry.status === 'DUE_TODAY' || entry.status === 'DUE_SOON') && (
                              <Clock className="w-3 h-3" />
                            )}
                            <span>{entry.statusLabel}</span>
                          </span>
                          {entry.isReminderSent && entry.isOverdue && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-50 text-red-700 border border-red-200">
                              Past Due Date
                            </span>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
                            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            Site #{entry.siteNumber}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            {entry.contactNumber}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            {entry.siteAddress}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-row sm:flex-col items-center sm:items-end justify-between gap-2 sm:gap-1 shrink-0 bg-slate-50 sm:bg-transparent px-2.5 py-1.5 sm:p-0 rounded-xl">
                        <div className="text-left sm:text-right">
                          <div className="text-[10px] uppercase font-bold text-slate-400">
                            Next Due Date
                          </div>
                          <div
                            data-testid={`next-due-date-${entry.dueEventKey}`}
                            className={`text-xs sm:text-sm font-black tabular-nums ${
                              entry.isOverdue ? 'text-red-700' : 'text-slate-900'
                            }`}
                          >
                            {formatIsoDateToDisplayDDMMYYYY(entry.nextDueDate)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] uppercase font-bold text-slate-400">
                            Last Completed
                          </div>
                          <div
                            data-testid={`next-due-last-service-${entry.dueEventKey}`}
                            className="text-[11px] font-bold text-slate-700 tabular-nums"
                          >
                            {formatIsoDateToDisplayDDMMYYYY(entry.lastCompletedServiceDate)}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setInspectedEntry(entry)}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <History className="w-3 h-3" />
                        <span>Customer &amp; History ({entry.customerServiceHistory.length})</span>
                      </button>

                      {onOpenSiteRecord && (
                        <button
                          type="button"
                          onClick={() => onOpenSiteRecord(entry.siteId, entry.siteYear)}
                          className="px-2.5 py-1 bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>View Site</span>
                        </button>
                      )}

                      {entry.contactNumber && (
                        <a
                          href={`tel:${entry.contactNumber}`}
                          className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                        >
                          <Phone className="w-3 h-3" />
                          <span>Call</span>
                        </a>
                      )}

                      <button
                        type="button"
                        data-testid={`next-due-whatsapp-${entry.dueEventKey}`}
                        onClick={() => setReminderModalEntry(entry)}
                        className="px-2.5 py-1 bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <MessageCircle className="w-3 h-3" />
                        <span>WhatsApp Reminder</span>
                      </button>

                      {onToggleReminderSent && (
                        <button
                          type="button"
                          data-testid={`next-due-mark-sent-${entry.dueEventKey}`}
                          onClick={() => onToggleReminderSent(entry)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 border ${
                            entry.isReminderSent
                              ? 'bg-emerald-600 text-white border-emerald-600'
                              : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          <UserCheck className="w-3 h-3" />
                          <span>{entry.isReminderSent ? 'Reminder Sent' : 'Mark Reminder Sent'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {inspectedEntry && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3">
          <div
            role="dialog"
            aria-label={`Customer Service History — ${inspectedEntry.customerDisplayName}`}
            className="bg-white rounded-2xl w-full max-w-lg max-h-[85dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-black text-slate-900 truncate">
                  {inspectedEntry.customerDisplayName}
                </h3>
                <p className="text-[11px] text-slate-500 truncate">
                  {inspectedEntry.contactNumber} • {inspectedEntry.siteAddress}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close customer details modal"
                onClick={() => setInspectedEntry(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-100 text-xs space-y-1">
                <div className="font-bold text-sky-900">{inspectedEntry.serviceCycleLabel}</div>
                <div className="text-sky-800">
                  Last Completed Service: <strong>{formatIsoDateToDisplayDDMMYYYY(inspectedEntry.lastCompletedServiceDate)}</strong>
                </div>
                <div className="text-sky-800">
                  Calculated Next Due: <strong>{formatIsoDateToDisplayDDMMYYYY(inspectedEntry.nextDueDate)}</strong> ({inspectedEntry.statusLabel})
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-xs font-black uppercase tracking-wide text-slate-500">
                  Completed Service History ({inspectedEntry.customerServiceHistory.length})
                </div>
                {inspectedEntry.customerServiceHistory.map((histSite) => (
                  <div
                    key={histSite.id}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 tabular-nums">
                        {formatIsoDateToDisplayDDMMYYYY(histSite.workDate)} • Site #{histSite.siteNumber ?? histSite.sequenceNumber}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {histSite.location} ({histSite.totalTanks} {histSite.totalTanks === 1 ? 'Tank' : 'Tanks'})
                      </div>
                    </div>
                    {onOpenSiteRecord && (
                      <button
                        type="button"
                        onClick={() => {
                          setInspectedEntry(null);
                          onOpenSiteRecord(histSite.id, histSite.calendarYear || histSite.year);
                        }}
                        className="px-2.5 py-1 bg-white hover:bg-sky-50 border border-slate-200 text-sky-700 font-bold rounded-lg text-[11px] shrink-0"
                      >
                        Open Site
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-end gap-2 bg-slate-50">
              {onOpenCustomerProfile && inspectedEntry.customerId && (
                <button
                  type="button"
                  onClick={() => {
                    const cid = inspectedEntry.customerId!;
                    setInspectedEntry(null);
                    onOpenCustomerProfile(cid);
                  }}
                  className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold"
                >
                  Open Customer Profile
                </button>
              )}
              <button
                type="button"
                onClick={() => setInspectedEntry(null)}
                className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      <ServiceReminderModal
        isOpen={reminderModalEntry !== null}
        entry={
          reminderModalEntry
            ? summary.entries.find((e) => e.dueEventKey === reminderModalEntry.dueEventKey) || reminderModalEntry
            : null
        }
        branding={branding}
        onClose={() => setReminderModalEntry(null)}
        onConfirmReminderSent={onToggleReminderSent}
      />
    </div>
  );
};
