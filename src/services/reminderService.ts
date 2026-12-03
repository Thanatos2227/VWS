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
}
