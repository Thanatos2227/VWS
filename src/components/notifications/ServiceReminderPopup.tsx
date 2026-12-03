import React, { useEffect } from 'react';
import { ServiceReminderItem } from '../../types/database';
import { formatDisplayDate } from '../../utils/reminders';
import {
  BellRing,
  X,
  MapPin,
  Phone,
  Calendar,
  Clock,
  CheckCheck,
  ChevronRight
} from 'lucide-react';

interface ServiceReminderPopupProps {
  reminders: ServiceReminderItem[];
  onDismiss: () => void;
  onMarkAsReadAndDismiss: () => void;
  onViewInBellPanel: () => void;
  onSelectReminder: (item: ServiceReminderItem) => void;
}

export const ServiceReminderPopup: React.FC<ServiceReminderPopupProps> = ({
  reminders,
  onDismiss,
  onMarkAsReadAndDismiss,
  onViewInBellPanel,
  onSelectReminder
}) => {
  useEffect(() => {
    if (reminders.length === 0) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onDismiss();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [reminders.length, onDismiss]);

  if (reminders.length === 0) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Annual Service Due Reminder"
        className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-md max-h-[88dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
      >
        <div className="px-4 py-3.5 bg-gradient-to-r from-sky-700 to-cyan-600 text-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 shrink-0 rounded-xl bg-white/20 flex items-center justify-center">
              <BellRing className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-black leading-tight truncate">
                Annual Service Reminder
              </h2>
              <p className="text-[11px] text-sky-100 truncate">
                {reminders.length === 1
                  ? '1 customer site due for annual service'
                  : `${reminders.length} customer sites due for annual service`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss reminder popup"
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-2.5">
          <p className="text-[11px] text-slate-600 leading-snug">
            Dismissing this popup keeps the reminder(s) available in the notification bell throughout the entire anniversary month.
          </p>

          {reminders.map((item) => (
            <button
              key={item.reminderId}
              type="button"
              onClick={() => onSelectReminder(item)}
              className="w-full text-left p-3 rounded-xl bg-sky-50/70 hover:bg-sky-100/70 border border-sky-200 transition-colors space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-black text-slate-900 text-sm truncate">
                  {item.customerName}
                </span>
                <ChevronRight className="w-4 h-4 text-sky-700 shrink-0" />
              </div>

              <div className="text-[11px] text-slate-600 flex items-start gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span className="break-words">{item.location}</span>
              </div>

              {item.contactNumber && (
                <div className="text-[11px] text-sky-700 font-semibold flex items-center gap-1.5">
                  <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{item.contactNumber}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px]">
                <span className="text-slate-600 inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-slate-400" />
                  <span>Orig: <strong className="text-slate-800">{formatDisplayDate(item.originalServiceDate)}</strong></span>
                </span>
                <span className="text-sky-800 inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-sky-600" />
                  <span>Due: <strong>{formatDisplayDate(item.dueDate)}</strong></span>
                </span>
              </div>
            </button>
          ))}
        </div>

        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onViewInBellPanel}
            className="px-3 py-2 rounded-xl text-xs font-bold text-sky-700 hover:bg-sky-100 transition-colors"
          >
            Open Bell Panel
          </button>

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onDismiss}
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-200/80 hover:bg-slate-300/80 transition-colors"
            >
              Dismiss
            </button>
            <button
              type="button"
              onClick={onMarkAsReadAndDismiss}
              className="px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-sky-600 hover:bg-sky-700 transition-colors inline-flex items-center gap-1"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Mark Read</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
