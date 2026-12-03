import React, { useEffect } from 'react';
import { ServiceReminderItem } from '../../types/database';
import { formatDisplayDate } from '../../utils/reminders';
import {
  Bell,
  X,
  MapPin,
  Phone,
  Calendar,
  Clock,
  CheckCheck,
  Check,
  AlertTriangle,
  Loader2,
  ChevronRight
} from 'lucide-react';

interface NotificationPanelProps {
  isOpen: boolean;
  onClose: () => void;
  reminders: ServiceReminderItem[];
  loading: boolean;
  error: string | null;
  onSelectReminder: (item: ServiceReminderItem) => void;
  onMarkAsRead: (item: ServiceReminderItem) => void;
  onMarkAllAsRead: () => void;
}

function getOrdinalSuffix(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export const NotificationPanel: React.FC<NotificationPanelProps> = ({
  isOpen,
  onClose,
  reminders,
  loading,
  error,
  onSelectReminder,
  onMarkAsRead,
  onMarkAllAsRead
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const unreadCount = reminders.filter((r) => !r.isRead).length;

  return (
    <div className="fixed inset-0 z-50">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
      />

      <section
        id="vws-notification-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Annual Service Reminders"
        className="fixed inset-x-3 sm:inset-x-auto sm:right-4 lg:right-6 top-[calc(3.75rem+env(safe-area-inset-top))] sm:top-[calc(4.25rem+env(safe-area-inset-top))] sm:w-[410px] max-w-[calc(100vw-1.5rem)] max-h-[min(78dvh,560px)] bg-white rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden z-10"
      >
        <div className="px-4 py-3 border-b border-slate-200 bg-gradient-to-r from-sky-50 to-cyan-50/70 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 shrink-0 rounded-xl bg-sky-600 text-white flex items-center justify-center shadow-sm">
              <Bell className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-xs sm:text-sm font-black text-slate-900 leading-tight">
                Annual Service Reminders
              </h2>
              <p className="text-[11px] text-slate-600 truncate">
                {reminders.length === 0
                  ? 'No reminders this month'
                  : `${reminders.length} Pending • ${unreadCount} Unread`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkAllAsRead}
                className="px-2 py-1 rounded-lg text-[11px] font-bold text-sky-700 hover:bg-sky-100 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark all read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notifications"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-white/80 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="py-10 flex flex-col items-center justify-center text-slate-400 text-xs">
              <Loader2 className="w-5 h-5 text-sky-600 animate-spin mb-2" />
              <span>Checking annual service anniversaries...</span>
            </div>
          ) : reminders.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-2">
              <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-400 flex items-center justify-center mx-auto">
                <Bell className="w-5 h-5" />
              </div>
              <p className="text-xs font-bold text-slate-700">
                No Annual Reminders This Month
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Sites reaching their 1-year or annual cleaning anniversary appear here throughout their anniversary month.
              </p>
            </div>
          ) : (
            reminders.map((item) => (
              <article
                key={item.reminderId}
                className={`w-full text-left p-3 rounded-xl border transition-all space-y-2 ${
                  item.isRead
                    ? 'bg-white border-slate-200'
                    : 'bg-sky-50/70 border-sky-200 shadow-sm'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectReminder(item)}
                  className="w-full text-left space-y-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 rounded-lg"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {!item.isRead && (
                        <span
                          aria-label="Unread indicator"
                          className="w-2 h-2 rounded-full bg-rose-500 shrink-0"
                        />
                      )}
                      <span className="font-bold text-slate-900 text-sm truncate">
                        {item.customerName}
                      </span>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                        item.isRead
                          ? 'bg-slate-100 text-slate-600'
                          : 'bg-rose-100 text-rose-700'
                      }`}
                    >
                      {item.isRead ? 'Read' : 'Unread'}
                    </span>
                  </div>

                  <div className="space-y-1 text-[11px] text-slate-600">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span className="break-words">{item.location}</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div className="bg-white/90 border border-slate-200/80 rounded-lg px-2 py-1.5">
                        <span className="text-[10px] text-slate-400 block font-semibold">
                          Original Service Date
                        </span>
                        <span className="font-bold text-slate-800 inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                          <span>{formatDisplayDate(item.originalServiceDate)}</span>
                        </span>
                      </div>

                      <div className="bg-white/90 border border-sky-200/80 rounded-lg px-2 py-1.5">
                        <span className="text-[10px] text-sky-700 block font-semibold">
                          {getOrdinalSuffix(item.anniversaryNumber)} Annual Due Date
                        </span>
                        <span className="font-bold text-sky-900 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-sky-600 shrink-0" />
                          <span>{formatDisplayDate(item.dueDate)}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                </button>

                {item.contactNumber && (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <a
                      href={`tel:${item.contactNumber}`}
                      className="font-semibold text-sky-700 hover:underline"
                    >
                      {item.contactNumber}
                    </a>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => onSelectReminder(item)}
                    className="text-[11px] font-bold text-sky-700 hover:underline inline-flex items-center gap-0.5"
                  >
                    <span>Open Site Details</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>

                  {!item.isRead && (
                    <button
                      type="button"
                      onClick={() => onMarkAsRead(item)}
                      className="px-2 py-1 rounded-lg bg-white border border-sky-200 hover:bg-sky-100 text-[11px] font-bold text-sky-800 inline-flex items-center gap-1 transition-colors"
                    >
                      <Check className="w-3 h-3" />
                      <span>Mark as Read</span>
                    </button>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
