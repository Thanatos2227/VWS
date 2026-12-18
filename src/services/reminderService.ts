import { SqliteReminderRepository } from '../repositories';
import type {
  CustomServiceReminderRecord,
  NextDueCycleType,
  NextDueReminderStateRecord,
  ServiceReminderItem,
  ServiceReminderStateRecord
} from '../types/database';

const LOCAL_REMINDER_CACHE_KEY = 'vws_service_reminder_states_v1';
const LOCAL_NEXT_DUE_CACHE_KEY = 'vws_next_due_reminder_states_v1';
const reminderListeners = new Set<() => void>();

export type ReminderStateMap = Record<string, Partial<ServiceReminderStateRecord>>;
export type NextDueReminderStateMap = Record<string, Partial<NextDueReminderStateRecord>>;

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

export function loadLocalNextDueReminderStates(): NextDueReminderStateMap {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_NEXT_DUE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as NextDueReminderStateMap;
  } catch {
    return {};
  }
}

export function saveLocalNextDueReminderStates(stateMap: NextDueReminderStateMap): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(LOCAL_NEXT_DUE_CACHE_KEY, JSON.stringify(stateMap));
  } catch {
    // Ignore storage quota errors
  }
}

export function mergeNextDueReminderStateMaps(
  primary: NextDueReminderStateMap,
  secondary: NextDueReminderStateMap
): NextDueReminderStateMap {
  const merged: NextDueReminderStateMap = { ...primary };
  for (const [key, sec] of Object.entries(secondary)) {
    const existing = merged[key];
    const resolvedStatus =
      sec?.reminderStatus === 'REMINDER_SENT' || existing?.reminderStatus === 'REMINDER_SENT'
        ? sec?.reminderStatus ?? existing?.reminderStatus
        : 'PENDING';
    merged[key] = {
      ...existing,
      ...sec,
      dueEventKey: key,
      reminderStatus: resolvedStatus
    };
  }
  return merged;
}

export function subscribeNextDueReminderStates(
  callback: (stateMap: NextDueReminderStateMap) => void,
  onError?: (err: Error) => void
): () => void {
  const repo = new SqliteReminderRepository();
  let active = true;

  const refresh = () => {
    repo
      .listNextDueReminderStates()
      .then((records) => {
        if (!active) return;
        const nextMap: NextDueReminderStateMap = {};
        for (const rec of records) {
          nextMap[rec.dueEventKey] = rec;
        }
        callback(nextMap);
      })
      .catch((err) => {
        if (active && onError) {
          onError(err instanceof Error ? err : new Error('Failed to load next due reminder states.'));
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

export async function persistNextDueReminderStatus(input: {
  dueEventKey: string;
  customerId?: string | null;
  siteId: string;
  serviceCycle: NextDueCycleType;
  lastServiceDate: string;
  nextDueDate: string;
  reminderStatus: 'PENDING' | 'REMINDER_SENT';
  notes?: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const currentCache = loadLocalNextDueReminderStates();
  const nextCache: NextDueReminderStateMap = {
    ...currentCache,
    [input.dueEventKey]: {
      ...currentCache[input.dueEventKey],
      dueEventKey: input.dueEventKey,
      customerId: input.customerId ?? null,
      siteId: input.siteId,
      serviceCycle: input.serviceCycle,
      lastServiceDate: input.lastServiceDate,
      nextDueDate: input.nextDueDate,
      reminderStatus: input.reminderStatus,
      reminderSentAt: input.reminderStatus === 'REMINDER_SENT' ? nowIso : null
    }
  };
  saveLocalNextDueReminderStates(nextCache);

  const repo = new SqliteReminderRepository();
  await repo.upsertNextDueReminderState({
    ...input,
    reminderSentAt: input.reminderStatus === 'REMINDER_SENT' ? nowIso : null
  });
  notifyReminderListeners();
}
