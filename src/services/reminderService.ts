<<<<<<< HEAD
import { SqliteReminderRepository } from '../repositories';
import {
  CustomServiceReminderRecord,
  ServiceReminderItem,
  ServiceReminderStateRecord
} from '../types/database';

const LOCAL_REMINDER_CACHE_KEY = 'vws_service_reminder_states_v1';
const reminderListeners = new Set<() => void>();

export type ReminderStateMap = Record<string, Partial<ServiceReminderStateRecord>>;

function notifyReminderListeners(): void {
  reminderListeners.forEach((fn) => fn());
}

export function loadLocalReminderStates(): ReminderStateMap {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_REMINDER_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as ReminderStateMap;
  } catch {
    return {};
  }
}

export function saveLocalReminderStates(stateMap: ReminderStateMap): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(LOCAL_REMINDER_CACHE_KEY, JSON.stringify(stateMap));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearLocalReminderStates(): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.removeItem(LOCAL_REMINDER_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function mergeReminderStateMaps(
  primary: ReminderStateMap,
  secondary: ReminderStateMap
): ReminderStateMap {
  const merged: ReminderStateMap = { ...primary };
  for (const [id, sec] of Object.entries(secondary)) {
    const existing = merged[id];
    merged[id] = {
      ...existing,
      ...sec,
      reminderId: id,
      isRead: Boolean(existing?.isRead) || Boolean(sec?.isRead),
      popupDismissed: Boolean(existing?.popupDismissed) || Boolean(sec?.popupDismissed)
    };
  }
  return merged;
}

export function subscribeServiceReminderStates(
  callback: (stateMap: ReminderStateMap) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteReminderRepository();
  let active = true;

  const refresh = () => {
    repo
      .listReminderStates()
      .then((records) => {
        if (!active) return;
        const nextMap: ReminderStateMap = {};
        for (const rec of records) {
          nextMap[rec.reminderId] = rec;
        }
        callback(nextMap);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load reminder states.'));
        }
      });
  };

  refresh();
  reminderListeners.add(refresh);

  return () => {
    active = false;
    reminderListeners.delete(refresh);
  };
}

export async function persistReminderStateUpdates(
  items: ServiceReminderItem[],
  options: { markRead?: boolean; dismissPopup?: boolean }
): Promise<void> {
  if (items.length === 0) return;
  if (!options.markRead && !options.dismissPopup) return;

  const currentCache = loadLocalReminderStates();
  const nextCache: ReminderStateMap = { ...currentCache };

  const repoUpdates = items.map((item) => {
    const prev = nextCache[item.reminderId];
    nextCache[item.reminderId] = {
      ...prev,
      reminderId: item.reminderId,
      stableSiteId: item.stableSiteId,
      anniversaryYear: item.anniversaryYear,
      anniversaryMonth: item.anniversaryMonth,
      anniversaryNumber: item.anniversaryNumber,
      originalServiceDate: item.originalServiceDate,
      dueDate: item.dueDate,
      isRead: Boolean(prev?.isRead) || Boolean(options.markRead),
      popupDismissed: Boolean(prev?.popupDismissed) || Boolean(options.dismissPopup)
    };

    return {
      reminderId: item.reminderId,
      siteId: item.stableSiteId,
      anniversaryYear: item.anniversaryYear,
      anniversaryMonth: item.anniversaryMonth,
      anniversaryNumber: item.anniversaryNumber,
      originalServiceDate: item.originalServiceDate,
      dueDate: item.dueDate,
      markRead: options.markRead,
      dismissPopup: options.dismissPopup
    };
  });

  saveLocalReminderStates(nextCache);

  const repo = new SqliteReminderRepository();
  await repo.upsertReminderStates(repoUpdates);
  notifyReminderListeners();
}

export function subscribeCustomReminders(
  callback: (items: CustomServiceReminderRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteReminderRepository();
  let active = true;

  const refresh = () => {
    repo
      .listCustomReminders()
      .then((records) => {
        if (active) callback(records);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load custom reminders.'));
        }
      });
  };

  refresh();
  reminderListeners.add(refresh);

  return () => {
    active = false;
    reminderListeners.delete(refresh);
  };
}

export async function createCustomReminder(input: {
  title: string;
  customerName: string;
  contactNumber: string;
  location: string;
  dueDate: string;
  notes?: string;
  customerId?: string | null;
  siteId?: string | null;
}): Promise<CustomServiceReminderRecord> {
  const repo = new SqliteReminderRepository();
  const created = await repo.createCustomReminder(input);
  notifyReminderListeners();
  return created;
}

export async function updateCustomReminder(input: {
  reminderId: string;
  title: string;
  customerName: string;
  contactNumber: string;
  location: string;
  dueDate: string;
  notes?: string;
  status: 'PENDING' | 'COMPLETED';
}): Promise<CustomServiceReminderRecord> {
  const repo = new SqliteReminderRepository();
  const updated = await repo.updateCustomReminder(input);
  notifyReminderListeners();
  return updated;
=======
import {
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  writeBatch,
  Timestamp
} from 'firebase/firestore';
import { db } from '../config/firebase';
import {
  CustomerReminderRecord,
  ReminderComputedStatus,
  ReminderSettingsRecord
} from '../types/database';

const CUSTOMER_REMINDERS_COLLECTION = 'customer_reminders';
const REMINDER_SETTINGS_COLLECTION = 'reminder_settings';
const DEFAULT_SETTINGS_DOC_ID = 'default';

export const DEFAULT_REMINDER_INTERVAL_DAYS = 30;
export const MIN_REMINDER_INTERVAL_DAYS = 1;
export const MAX_REMINDER_INTERVAL_DAYS = 3650;
export const REMINDER_INTERVAL_PRESETS = [15, 30, 45, 60, 90] as const;

export interface SaveCustomerReminderInput {
  reminderId?: string;
  sourceSiteId: string;
  sourceSiteOriginalId: string;
  customerName: string;
  contactNumber: string;
  location: string;
  serviceDate: string;
  intervalDays: number;
  nextReminderDate: string;
  isManualDate?: boolean;
}

export type ReminderFilterCategory = 'all' | 'overdue' | 'due_today' | 'upcoming' | 'completed';
export type ReminderSortOrder = 'earliest' | 'latest' | 'name';

export function getLocalDateString(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (!match) {
    const fallback = getLocalDateString();
    const [y, m, d] = fallback.split('-').map(Number);
    return { year: y, month: m, day: d };
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3])
  };
}

function toUtcDayMillis(dateStr: string): number {
  const { year, month, day } = parseDateParts(dateStr);
  return Date.UTC(year, month - 1, day);
}

export function normalizeIntervalDays(intervalDays: number): number {
  const rounded = Math.round(Number(intervalDays));
  if (!Number.isFinite(rounded) || rounded < MIN_REMINDER_INTERVAL_DAYS) {
    return DEFAULT_REMINDER_INTERVAL_DAYS;
  }
  return Math.min(MAX_REMINDER_INTERVAL_DAYS, rounded);
}

export function calculateNextReminderDate(serviceDate: string, intervalDays: number): string {
  const { year, month, day } = parseDateParts(serviceDate);
  const safeInterval = normalizeIntervalDays(intervalDays);
  const targetUtc = new Date(Date.UTC(year, month - 1, day + safeInterval));
  return targetUtc.toISOString().slice(0, 10);
}

export function getReminderDaysDelta(
  nextReminderDate: string,
  referenceDate: string = getLocalDateString()
): number {
  const diffMs = toUtcDayMillis(nextReminderDate) - toUtcDayMillis(referenceDate);
  return Math.round(diffMs / 86_400_000);
}

export function computeReminderStatus(
  reminder: Pick<CustomerReminderRecord, 'status' | 'nextReminderDate'>,
  referenceDate: string = getLocalDateString()
): ReminderComputedStatus {
  if (reminder.status === 'COMPLETED') {
    return 'COMPLETED';
  }
  const delta = getReminderDaysDelta(reminder.nextReminderDate, referenceDate);
  if (delta < 0) return 'OVERDUE';
  if (delta === 0) return 'DUE_TODAY';
  return 'UPCOMING';
}

export function buildCustomerIdentityKey(customerName: string, contactNumber: string): string {
  const normName = (customerName || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const digits = (contactNumber || '').replace(/\D/g, '');
  const normPhone = digits.length >= 10 ? digits.slice(-10) : digits;
  return `${normName || 'unknown'}::${normPhone || 'no_phone'}`;
}

export function sortReminders(
  reminders: CustomerReminderRecord[],
  sortOrder: ReminderSortOrder = 'earliest'
): CustomerReminderRecord[] {
  return [...reminders].sort((a, b) => {
    if (sortOrder === 'name') {
      const nameCmp = a.customerName.localeCompare(b.customerName);
      if (nameCmp !== 0) return nameCmp;
      return a.nextReminderDate.localeCompare(b.nextReminderDate);
    }

    const dateCmp =
      sortOrder === 'latest'
        ? b.nextReminderDate.localeCompare(a.nextReminderDate)
        : a.nextReminderDate.localeCompare(b.nextReminderDate);

    if (dateCmp !== 0) return dateCmp;

    const serviceCmp = a.serviceDate.localeCompare(b.serviceDate);
    if (serviceCmp !== 0) return serviceCmp;

    return a.customerName.localeCompare(b.customerName);
  });
}

function generateReminderId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `rem_${crypto.randomUUID()}`;
  }
  return `rem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function subscribeCustomerReminders(
  callback: (reminders: CustomerReminderRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const q = collection(db, CUSTOMER_REMINDERS_COLLECTION);
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs
        .map((d) => d.data() as CustomerReminderRecord)
        .filter((item) => !item.isDeleted);
      callback(items);
    },
    (err) => {
      console.error('[ReminderService] Subscription error:', err);
      if (onError) onError(err);
    }
  );
}

export function subscribeReminderSettings(
  callback: (settings: ReminderSettingsRecord) => void,
  onError?: (err: Error) => void
): () => void {
  const settingsRef = doc(db, REMINDER_SETTINGS_COLLECTION, DEFAULT_SETTINGS_DOC_ID);
  return onSnapshot(
    settingsRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        callback({
          id: 'default',
          defaultIntervalDays: DEFAULT_REMINDER_INTERVAL_DAYS,
          updatedAt: new Date(0).toISOString()
        });
        return;
      }
      const data = snapshot.data() as Partial<ReminderSettingsRecord>;
      callback({
        id: 'default',
        defaultIntervalDays: normalizeIntervalDays(
          data.defaultIntervalDays ?? DEFAULT_REMINDER_INTERVAL_DAYS
        ),
        updatedAt: data.updatedAt || new Date().toISOString(),
        updatedBy: data.updatedBy
      });
    },
    (err) => {
      console.error('[ReminderService] Settings subscription error:', err);
      if (onError) onError(err);
    }
  );
}

export async function saveReminderSettings(
  defaultIntervalDays: number,
  updatedBy?: string
): Promise<ReminderSettingsRecord> {
  const rounded = Math.round(Number(defaultIntervalDays));
  if (
    !Number.isFinite(rounded) ||
    rounded < MIN_REMINDER_INTERVAL_DAYS ||
    rounded > MAX_REMINDER_INTERVAL_DAYS
  ) {
    throw new Error(
      `Default reminder interval must be between ${MIN_REMINDER_INTERVAL_DAYS} and ${MAX_REMINDER_INTERVAL_DAYS} days.`
    );
  }

  const now = Timestamp.now();
  const payload: ReminderSettingsRecord = {
    id: 'default',
    defaultIntervalDays: rounded,
    updatedAt: now,
    updatedBy: updatedBy || 'Owner'
  };

  await setDoc(doc(db, REMINDER_SETTINGS_COLLECTION, DEFAULT_SETTINGS_DOC_ID), payload, {
    merge: true
  });

  return payload;
}

export async function saveCustomerReminder(
  input: SaveCustomerReminderInput,
  existingReminders: CustomerReminderRecord[],
  userEmail?: string
): Promise<CustomerReminderRecord> {
  const customerName = input.customerName.trim();
  const contactNumber = input.contactNumber.trim();
  const location = input.location.trim();
  const serviceDate = input.serviceDate.trim();
  const nextReminderDate = input.nextReminderDate.trim();
  const intervalDays = Math.round(Number(input.intervalDays));

  if (!customerName) throw new Error('Customer name is required for reminder.');
  if (!contactNumber) throw new Error('Customer mobile number is required for reminder.');
  if (!location) throw new Error('Customer location is required for reminder.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
    throw new Error('Valid service date (YYYY-MM-DD) is required.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nextReminderDate)) {
    throw new Error('Valid next reminder date (YYYY-MM-DD) is required.');
  }
  if (
    !Number.isFinite(intervalDays) ||
    intervalDays < MIN_REMINDER_INTERVAL_DAYS ||
    intervalDays > MAX_REMINDER_INTERVAL_DAYS
  ) {
    throw new Error(
      `Reminder interval must be between ${MIN_REMINDER_INTERVAL_DAYS} and ${MAX_REMINDER_INTERVAL_DAYS} days.`
    );
  }

  const customerKey = buildCustomerIdentityKey(customerName, contactNumber);
  const now = Timestamp.now();

  if (input.reminderId) {
    const existing = existingReminders.find((r) => r.id === input.reminderId);
    const targetRef = doc(db, CUSTOMER_REMINDERS_COLLECTION, input.reminderId);
    const updatePayload = {
      customerKey,
      customerName,
      contactNumber,
      location,
      serviceDate,
      intervalDays,
      nextReminderDate,
      isManualDate: Boolean(input.isManualDate),
      updatedAt: now
    };
    await updateDoc(targetRef, updatePayload);
    return {
      ...(existing || {
        id: input.reminderId,
        sourceSiteId: input.sourceSiteId,
        sourceSiteOriginalId: input.sourceSiteOriginalId,
        status: 'ACTIVE' as const,
        cycleNumber: 1,
        createdAt: now,
        createdBy: userEmail || 'Owner'
      }),
      ...updatePayload
    };
  }

  const duplicateForSameSite = input.sourceSiteOriginalId
    ? existingReminders.find(
        (r) =>
          !r.isDeleted &&
          r.status === 'ACTIVE' &&
          r.sourceSiteOriginalId === input.sourceSiteOriginalId
      )
    : undefined;

  if (duplicateForSameSite) {
    const dupRef = doc(db, CUSTOMER_REMINDERS_COLLECTION, duplicateForSameSite.id);
    const updatePayload = {
      customerKey,
      customerName,
      contactNumber,
      location,
      serviceDate,
      intervalDays,
      nextReminderDate,
      isManualDate: Boolean(input.isManualDate),
      updatedAt: now
    };
    await updateDoc(dupRef, updatePayload);
    return {
      ...duplicateForSameSite,
      ...updatePayload
    };
  }

  const customerHistory = existingReminders.filter(
    (r) => !r.isDeleted && r.customerKey === customerKey
  );
  const previousActiveReminders = customerHistory.filter((r) => r.status === 'ACTIVE');
  const maxCycle = customerHistory.reduce(
    (max, r) => Math.max(max, r.cycleNumber || 1),
    0
  );

  const newReminderId = generateReminderId();
  const newRecord: CustomerReminderRecord = {
    id: newReminderId,
    customerKey,
    sourceSiteId: input.sourceSiteId,
    sourceSiteOriginalId: input.sourceSiteOriginalId || input.sourceSiteId,
    customerName,
    contactNumber,
    location,
    serviceDate,
    intervalDays,
    nextReminderDate,
    isManualDate: Boolean(input.isManualDate),
    status: 'ACTIVE',
    cycleNumber: maxCycle + 1,
    completedAt: null,
    completionReason: null,
    supersededByReminderId: null,
    isDeleted: false,
    createdAt: now,
    updatedAt: now,
    createdBy: userEmail || 'Owner'
  };

  if (previousActiveReminders.length > 0) {
    const batch = writeBatch(db);
    batch.set(doc(db, CUSTOMER_REMINDERS_COLLECTION, newReminderId), newRecord);
    for (const prev of previousActiveReminders) {
      batch.update(doc(db, CUSTOMER_REMINDERS_COLLECTION, prev.id), {
        status: 'COMPLETED',
        completedAt: now,
        completionReason: 'NEW_SERVICE_RECORDED',
        supersededByReminderId: newReminderId,
        updatedAt: now
      });
    }
    await batch.commit();
  } else {
    await setDoc(doc(db, CUSTOMER_REMINDERS_COLLECTION, newReminderId), newRecord);
  }

  return newRecord;
}

export async function completeCustomerReminder(reminderId: string): Promise<void> {
  if (!reminderId) {
    throw new Error('Reminder ID is required.');
  }
  const now = Timestamp.now();
  await updateDoc(doc(db, CUSTOMER_REMINDERS_COLLECTION, reminderId), {
    status: 'COMPLETED',
    completedAt: now,
    completionReason: 'MANUAL_COMPLETE',
    updatedAt: now
  });
>>>>>>> origin/master
}
