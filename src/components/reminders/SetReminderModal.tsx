import React, { useState, useEffect } from 'react';
import {
  BellRing,
  Calendar,
  Clock,
  MapPin,
  Phone,
  User,
  X,
  CheckCircle2,
  Loader2,
  AlertTriangle,
  Info
} from 'lucide-react';
import {
  REMINDER_INTERVAL_PRESETS,
  DEFAULT_REMINDER_INTERVAL_DAYS,
  MIN_REMINDER_INTERVAL_DAYS,
  MAX_REMINDER_INTERVAL_DAYS,
  calculateNextReminderDate,
  normalizeIntervalDays
} from '../../services/reminderService';
import { CustomerReminderRecord } from '../../types/database';

export interface SetReminderTarget {
  reminderId?: string;
  sourceSiteId: string;
  sourceSiteOriginalId: string;
  customerName: string;
  contactNumber: string;
  location: string;
  serviceDate: string;
  initialIntervalDays?: number;
  initialNextReminderDate?: string;
  initialIsManualDate?: boolean;
}

interface SetReminderModalProps {
  isOpen: boolean;
  target: SetReminderTarget | null;
  defaultIntervalDays?: number;
  existingActiveReminderForCustomer?: CustomerReminderRecord | null;
  onSave: (data: {
    reminderId?: string;
    sourceSiteId: string;
    sourceSiteOriginalId: string;
    customerName: string;
    contactNumber: string;
    location: string;
    serviceDate: string;
    intervalDays: number;
    nextReminderDate: string;
    isManualDate: boolean;
  }) => Promise<void>;
  onSkip: () => void;
}

export const SetReminderModal: React.FC<SetReminderModalProps> = ({
  isOpen,
  target,
  defaultIntervalDays = DEFAULT_REMINDER_INTERVAL_DAYS,
  existingActiveReminderForCustomer,
  onSave,
  onSkip
}) => {
  const safeDefault = normalizeIntervalDays(defaultIntervalDays);

  const [intervalDays, setIntervalDays] = useState<number>(safeDefault);
  const [customIntervalInput, setCustomIntervalInput] = useState<string>(String(safeDefault));
  const [isCustomMode, setIsCustomMode] = useState<boolean>(false);
  const [nextReminderDate, setNextReminderDate] = useState<string>('');
  const [isManualDate, setIsManualDate] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen || !target) return;

    const initialInterval = normalizeIntervalDays(
      target.initialIntervalDays ?? safeDefault
    );
    const matchesPreset = (REMINDER_INTERVAL_PRESETS as readonly number[]).includes(initialInterval);

    setIntervalDays(initialInterval);
    setCustomIntervalInput(String(initialInterval));
    setIsCustomMode(!matchesPreset);
    setNextReminderDate(
      target.initialNextReminderDate ||
        calculateNextReminderDate(target.serviceDate, initialInterval)
    );
    setIsManualDate(Boolean(target.initialIsManualDate));
    setErrorMessage(null);
  }, [isOpen, target, safeDefault]);

  if (!isOpen || !target) return null;

  const isEditingExisting = Boolean(target.reminderId);

  const handleSelectPreset = (days: number) => {
    setIsCustomMode(false);
    setIntervalDays(days);
    setCustomIntervalInput(String(days));
    setNextReminderDate(calculateNextReminderDate(target.serviceDate, days));
    setIsManualDate(false);
    setErrorMessage(null);
  };

  const handleEnableCustomMode = () => {
    setIsCustomMode(true);
    setCustomIntervalInput(String(intervalDays));
    setErrorMessage(null);
  };

  const handleCustomIntervalChange = (rawVal: string) => {
    setCustomIntervalInput(rawVal);
    setErrorMessage(null);
    const parsed = Number(rawVal);
    if (
      rawVal.trim() !== '' &&
      Number.isFinite(parsed) &&
      Math.round(parsed) >= MIN_REMINDER_INTERVAL_DAYS &&
      Math.round(parsed) <= MAX_REMINDER_INTERVAL_DAYS
    ) {
      const cleanDays = Math.round(parsed);
      setIntervalDays(cleanDays);
      setNextReminderDate(calculateNextReminderDate(target.serviceDate, cleanDays));
      setIsManualDate(false);
    }
  };

  const handleManualDateChange = (newDate: string) => {
    setNextReminderDate(newDate);
    setIsManualDate(true);
    setErrorMessage(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);

    const parsedInterval = isCustomMode ? Math.round(Number(customIntervalInput)) : intervalDays;
    if (
      !Number.isFinite(parsedInterval) ||
      parsedInterval < MIN_REMINDER_INTERVAL_DAYS ||
      parsedInterval > MAX_REMINDER_INTERVAL_DAYS
    ) {
      setErrorMessage(
        `Please enter a valid reminder interval between ${MIN_REMINDER_INTERVAL_DAYS} and ${MAX_REMINDER_INTERVAL_DAYS} days.`
      );
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextReminderDate)) {
      setErrorMessage('Please select a valid next reminder date.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        reminderId: target.reminderId,
        sourceSiteId: target.sourceSiteId,
        sourceSiteOriginalId: target.sourceSiteOriginalId,
        customerName: target.customerName,
        contactNumber: target.contactNumber,
        location: target.location,
        serviceDate: target.serviceDate,
        intervalDays: parsedInterval,
        nextReminderDate,
        isManualDate
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save customer reminder.';
      setErrorMessage(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="set-reminder-modal-title"
    >
      <div className="bg-white rounded-2xl sm:rounded-3xl w-full max-w-lg max-h-[92vh] flex flex-col shadow-2xl border border-slate-200">
        <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-9 h-9 shrink-0 rounded-xl bg-sky-100 text-sky-700 flex items-center justify-center">
              <BellRing className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="set-reminder-modal-title" className="text-base sm:text-lg font-bold text-slate-900 leading-tight">
                Set Customer Reminder
              </h2>
              <p className="text-xs text-slate-500">
                {isEditingExisting
                  ? 'Update the follow-up interval or reminder date for this customer.'
                  : 'Schedule the next tank cleaning service reminder.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSkip}
            disabled={saving}
            aria-label="Close Set Customer Reminder"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {errorMessage && (
            <div className="p-3 bg-red-50 text-red-700 text-xs rounded-xl border border-red-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {!isEditingExisting && existingActiveReminderForCustomer && (
            <div className="p-3 bg-sky-50 text-sky-900 text-xs rounded-xl border border-sky-200 flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 text-sky-600 mt-0.5" />
              <span>
                Existing active reminder for this customer (due{' '}
                <strong>{existingActiveReminderForCustomer.nextReminderDate}</strong>) will be
                marked <strong>Completed</strong> and replaced by this new reminder cycle.
              </span>
            </div>
          )}

          <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0 flex items-center gap-2 text-sm font-black text-slate-900">
                <User className="w-4 h-4 text-sky-600 shrink-0" />
                <span className="min-w-0 break-words">{target.customerName}</span>
              </div>
              <span className="self-start sm:self-auto px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-100 text-sky-800">
                Service: {target.serviceDate}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600">
              <div className="flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="font-medium">{target.contactNumber}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{target.location}</span>
              </div>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-600" />
                <span>Reminder Interval</span>
              </label>
              <span className="text-[11px] font-semibold text-slate-500">
                Default: {safeDefault} days
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {REMINDER_INTERVAL_PRESETS.map((days) => {
                const isSelected = !isCustomMode && intervalDays === days;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() => handleSelectPreset(days)}
                    className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all ${
                      isSelected
                        ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {days} days
                  </button>
                );
              })}

              <button
                type="button"
                onClick={handleEnableCustomMode}
                className={`py-2 px-3 rounded-xl border text-xs font-bold transition-all ${
                  isCustomMode
                    ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                Custom interval
              </button>
            </div>

            {isCustomMode && (
              <div className="mt-3">
                <label
                  htmlFor="custom-reminder-interval"
                  className="block text-[11px] font-bold text-slate-600 mb-1"
                >
                  Custom Interval (Days)
                </label>
                <input
                  id="custom-reminder-interval"
                  type="number"
                  min={MIN_REMINDER_INTERVAL_DAYS}
                  max={MAX_REMINDER_INTERVAL_DAYS}
                  value={customIntervalInput}
                  onChange={(e) => handleCustomIntervalChange(e.target.value)}
                  placeholder="Enter days (e.g. 21)"
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-800 focus:bg-white focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                />
              </div>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label
                htmlFor="next-reminder-date"
                className="text-xs font-bold text-slate-700 flex items-center gap-1.5"
              >
                <Calendar className="w-3.5 h-3.5 text-sky-600" />
                <span>Next Reminder Date</span>
              </label>
              {isManualDate && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                  Manually Adjusted
                </span>
              )}
            </div>
            <input
              id="next-reminder-date"
              type="date"
              value={nextReminderDate}
              onChange={(e) => handleManualDateChange(e.target.value)}
              required
              className="w-full px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-900 focus:bg-white focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Calculated from service date ({target.serviceDate}) + {intervalDays} days. You can adjust this date manually.
            </p>
          </div>
        </form>

        <div className="px-4 sm:px-6 py-3 sm:py-4 bg-slate-50 border-t border-slate-100 rounded-b-2xl sm:rounded-b-3xl flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onSkip}
            disabled={saving}
            className="px-3 sm:px-4 py-2.5 text-xs font-bold text-slate-600 hover:bg-slate-200/80 rounded-xl transition-colors"
          >
            Skip for Now
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="px-4 sm:px-5 py-2.5 bg-sky-600 hover:bg-sky-700 active:bg-sky-800 disabled:opacity-60 text-white text-xs font-bold rounded-xl shadow-md shadow-sky-600/20 transition-all flex items-center gap-1.5 shrink-0"
          >
            {saving ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Saving Reminder...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4" />
                <span>Save Reminder</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
