import React, { useEffect, useMemo, useState } from 'react';
import {
  PhoneIncoming,
  PhoneOutgoing,
  PhoneMissed,
  Phone,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
  X,
  Loader2,
  Contact
} from 'lucide-react';
import type { CustomerDirectoryEntry } from '../../services/customerService';
import {
  checkNativeCallLogPermission,
  fetchNativeRecentCalls,
  isNativeCallLogSupported,
  isWebContactPickerSupported,
  normalizePickedPhoneNumber,
  pickPhoneContactFallback,
  type RecentCallEntry
} from '../../utils/callLogPicker';
import { formatCustomerDisplayName } from '../../utils/customerPrefix';

interface RecentCallPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectContact: (picked: {
    phoneNumber: string;
    displayName: string;
    primaryLocation?: string;
    customerId?: string;
  }) => void;
  customerDirectory?: CustomerDirectoryEntry[];
}

function formatCallTimeLabel(timestampMs: number): string {
  if (!timestampMs || !Number.isFinite(timestampMs)) return '';
  try {
    return new Date(timestampMs).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

export const RecentCallPickerModal: React.FC<RecentCallPickerModalProps> = ({
  isOpen,
  onClose,
  onSelectContact,
  customerDirectory = []
}) => {
  const isNative = isNativeCallLogSupported();
  const canWebContacts = isWebContactPickerSupported();

  const [loading, setLoading] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [status, setStatus] = useState<string>(isNative ? 'checking' : 'unsupported_web');
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [entries, setEntries] = useState<RecentCallEntry[]>([]);
  const [callFilter, setCallFilter] = useState<'ALL' | 'OUTGOING'>('ALL');

  useEffect(() => {
    if (!isOpen) return;
    setSearchText('');
    setStatusMessage('');

    if (!isNative) {
      setStatus('unsupported_web');
      setEntries([]);
      setStatusMessage(
        'Select from Device Contacts or Saved Customers below.'
      );
      return;
    }

    let cancelled = false;
    setLoading(true);
    checkNativeCallLogPermission()
      .then(async (perm) => {
        if (cancelled) return;
        if (!perm.granted) {
          setStatus('permission_required');
          setEntries([]);
          return;
        }
        const res = await fetchNativeRecentCalls({
          limit: 30,
          requestPermission: false,
          callType: callFilter
        });
        if (cancelled) return;
        setStatus(res.status);
        setEntries(res.entries);
        setStatusMessage(res.message || '');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, isNative, callFilter]);

  const handleRequestAndLoadCalls = async () => {
    setLoading(true);
    setStatusMessage('');
    try {
      const res = await fetchNativeRecentCalls({
        limit: 30,
        requestPermission: true,
        callType: callFilter
      });
      setStatus(res.status);
      setEntries(res.entries);
      setStatusMessage(res.message || '');
    } finally {
      setLoading(false);
    }
  };

  const handlePickFromDeviceContacts = async () => {
    setStatusMessage('');
    const picked = await pickPhoneContactFallback();
    if (!picked.cancelled && picked.phoneNumber) {
      onSelectContact({
        phoneNumber: normalizePickedPhoneNumber(picked.phoneNumber),
        displayName: picked.displayName
      });
      onClose();
      return;
    }
    if (picked.message) {
      setStatusMessage(picked.message);
    }
  };

  const filteredCallEntries = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter(
      (e) =>
        e.phoneNumber.toLowerCase().includes(q) ||
        e.displayName.toLowerCase().includes(q)
    );
  }, [entries, searchText]);

  const filteredDirectory = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const list = q
      ? customerDirectory.filter(
          (c) =>
            formatCustomerDisplayName(c.customerName, c.customerPrefix).toLowerCase().includes(q) ||
            c.contactNumber.toLowerCase().includes(q) ||
            c.customerId.toLowerCase().includes(q)
        )
      : customerDirectory;
    return list.slice(0, 8);
  }, [customerDirectory, searchText]);

  if (!isOpen) return null;

  return (
    <div
      data-testid="recent-call-picker-modal"
      className="fixed inset-0 z-[60] bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-3"
    >
      <div className="bg-white rounded-2xl w-full max-w-md max-h-[85dvh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-slate-50">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-sky-100 text-sky-700 flex items-center justify-center shrink-0">
              <UserPlus className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-black text-slate-900 truncate">
              Pick Customer from Recent Calls / Contacts
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close recent call picker"
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-3 text-xs">
          {statusMessage && (
            <div
              role="status"
              data-testid="recent-call-status-notice"
              className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2"
            >
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>{statusMessage}</span>
            </div>
          )}

          {isNative && status === 'permission_required' && (
            <div
              data-testid="call-log-permission-justification"
              className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-950 space-y-2.5"
            >
              <div className="font-bold text-slate-900">
                Allow Recent Call List Access
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="allow-recent-calls-btn"
                  onClick={() => void handleRequestAndLoadCalls()}
                  className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-bold text-[11px] inline-flex items-center gap-1.5"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Load Recent Calls</span>
                </button>
                <button
                  type="button"
                  data-testid="pick-device-contact-btn"
                  onClick={() => void handlePickFromDeviceContacts()}
                  className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 font-bold text-[11px] inline-flex items-center gap-1.5"
                >
                  <Contact className="w-3.5 h-3.5 text-sky-700" />
                  <span>Choose Device Contact</span>
                </button>
              </div>
            </div>
          )}

          {(isNative && (status === 'denied' || status === 'restricted' || status === 'unavailable')) ||
          (!isNative && canWebContacts) ? (
            <button
              type="button"
              data-testid="pick-device-contact-btn"
              onClick={() => void handlePickFromDeviceContacts()}
              className="w-full py-2 px-3 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-800 font-bold inline-flex items-center justify-center gap-2"
            >
              <Contact className="w-4 h-4" />
              <span>Select Contact from Device Contact Picker</span>
            </button>
          ) : null}

          {((isNative && status === 'ok') || filteredDirectory.length > 0) && (
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search phone number or contact name..."
                className="w-full pl-8 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium outline-none focus:bg-white focus:border-sky-500"
              />
            </div>
          )}

          {isNative && (status === 'ok' || status === 'empty') && (
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-700 uppercase tracking-wider text-[10px]">
                Android Recent Calls ({filteredCallEntries.length})
              </span>
              <div className="inline-flex bg-slate-100 p-0.5 rounded-lg">
                {(['ALL', 'OUTGOING'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setCallFilter(f)}
                    className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                      callFilter === f ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    {f === 'ALL' ? 'All Recent' : 'Dialed'}
                  </button>
                ))}
              </div>
            </div>
          )}

          {loading ? (
            <div className="py-8 text-center text-slate-500 inline-flex items-center justify-center gap-2 w-full">
              <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
              <span>Loading recent calls...</span>
            </div>
          ) : (
            <>
              {isNative && status === 'ok' && (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {filteredCallEntries.map((entry, idx) => {
                    const CallIcon =
                      entry.callType === 'OUTGOING'
                        ? PhoneOutgoing
                        : entry.callType === 'INCOMING'
                          ? PhoneIncoming
                          : entry.callType === 'MISSED'
                            ? PhoneMissed
                            : Phone;
                    return (
                      <button
                        key={`${entry.phoneNumber}_${idx}`}
                        type="button"
                        data-testid={`recent-call-item-${idx}`}
                        onClick={() => {
                          onSelectContact({
                            phoneNumber: normalizePickedPhoneNumber(entry.phoneNumber),
                            displayName: entry.displayName
                          });
                          onClose();
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-sky-50 transition-colors flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <CallIcon className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {entry.displayName || entry.phoneNumber}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {entry.phoneNumber}
                              {entry.timestampMs ? ` • ${formatCallTimeLabel(entry.timestampMs)}` : ''}
                            </div>
                          </div>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-bold text-[10px] shrink-0">
                          Use
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {filteredDirectory.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <Users className="w-3 h-3" />
                    <span>Saved VWS Customers ({filteredDirectory.length})</span>
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {filteredDirectory.map((cust) => {
                      const label = formatCustomerDisplayName(cust.customerName, cust.customerPrefix);
                      return (
                        <button
                          key={cust.customerId}
                          type="button"
                          onClick={() => {
                            onSelectContact({
                              phoneNumber: normalizePickedPhoneNumber(cust.contactNumber),
                              displayName: label,
                              primaryLocation: cust.primaryLocation,
                              customerId: cust.customerId
                            });
                            onClose();
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-sky-50 transition-colors flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">{label}</div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {cust.contactNumber} • {cust.primaryLocation}
                            </div>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px] shrink-0">
                            Select
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
