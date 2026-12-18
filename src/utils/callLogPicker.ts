import { Capacitor, registerPlugin } from '@capacitor/core';

export type RecentCallType = 'OUTGOING' | 'INCOMING' | 'MISSED' | 'OTHER';

export interface RecentCallEntry {
  phoneNumber: string;
  displayName: string;
  callType: RecentCallType;
  timestampMs: number;
}

export type CallLogQueryStatus =
  | 'ok'
  | 'empty'
  | 'permission_required'
  | 'denied'
  | 'restricted'
  | 'unavailable'
  | 'unsupported_web';

export interface RecentCallQueryResult {
  status: CallLogQueryStatus;
  permissionGranted: boolean;
  permissionState?: string;
  entries: RecentCallEntry[];
  message?: string;
}

export interface PickedPhoneContactResult {
  cancelled: boolean;
  unavailable?: boolean;
  phoneNumber: string;
  displayName: string;
  message?: string;
}

interface VwsCallLogNativePlugin {
  getCallLogPermissionStatus(): Promise<{
    permissionState: string;
    granted: boolean;
  }>;
  getRecentCalls(options?: {
    limit?: number;
    requestPermission?: boolean;
    callType?: 'ALL' | 'OUTGOING';
  }): Promise<RecentCallQueryResult>;
  pickPhoneContact(): Promise<PickedPhoneContactResult>;
}

let cachedCallLogPlugin: VwsCallLogNativePlugin | null = null;

function getNativeCallLogPlugin(): VwsCallLogNativePlugin | null {
  if (!isNativeCallLogSupported()) {
    return null;
  }
  const capObj = Capacitor as unknown as {
    registerPlugin?: typeof registerPlugin;
  };
  if (typeof capObj.registerPlugin === 'function') {
    return capObj.registerPlugin<VwsCallLogNativePlugin>('VwsCallLog');
  }
  if (!cachedCallLogPlugin && typeof registerPlugin === 'function') {
    cachedCallLogPlugin = registerPlugin<VwsCallLogNativePlugin>('VwsCallLog');
  }
  return cachedCallLogPlugin;
}

/**
 * Normalizes a phone number copied from call log / contacts while keeping Indian local digits easy to edit.
 */
export function normalizePickedPhoneNumber(rawPhone: string): string {
  const trimmed = String(rawPhone || '').trim();
  const digits = trimmed.replace(/\D+/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits || trimmed;
}

export function isNativeCallLogSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('VwsCallLog');
}

export function isWebContactPickerSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    contacts?: {
      select?: (properties: string[], options?: { multiple?: boolean }) => Promise<Array<{
        name?: string[];
        tel?: string[];
      }>>;
    };
  };
  return Boolean(nav.contacts && typeof nav.contacts.select === 'function');
}

export async function checkNativeCallLogPermission(): Promise<{
  supported: boolean;
  granted: boolean;
  permissionState: string;
}> {
  const plugin = getNativeCallLogPlugin();
  if (!plugin) {
    return { supported: false, granted: false, permissionState: 'unsupported_web' };
  }
  try {
    const res = await plugin.getCallLogPermissionStatus();
    return {
      supported: true,
      granted: Boolean(res?.granted),
      permissionState: String(res?.permissionState || 'prompt')
    };
  } catch {
    return { supported: false, granted: false, permissionState: 'unavailable' };
  }
}

export async function fetchNativeRecentCalls(options?: {
  limit?: number;
  requestPermission?: boolean;
  callType?: 'ALL' | 'OUTGOING';
}): Promise<RecentCallQueryResult> {
  const plugin = getNativeCallLogPlugin();
  if (!plugin) {
    return {
      status: 'unsupported_web',
      permissionGranted: false,
      entries: [],
      message:
        'Direct dial/call log access is only supported inside the Android app due to browser privacy rules.'
    };
  }

  try {
    const res = await plugin.getRecentCalls({
      limit: options?.limit ?? 30,
      requestPermission: Boolean(options?.requestPermission),
      callType: options?.callType ?? 'ALL'
    });
    const entries = Array.isArray(res?.entries)
      ? res.entries.map((entry) => ({
          phoneNumber: String(entry.phoneNumber || '').trim(),
          displayName: String(entry.displayName || '').trim(),
          callType: entry.callType || 'OTHER',
          timestampMs: Number(entry.timestampMs) || 0
        }))
      : [];
    return {
      status: res?.status || (entries.length > 0 ? 'ok' : 'empty'),
      permissionGranted: Boolean(res?.permissionGranted),
      permissionState: res?.permissionState,
      entries,
      message: res?.message
    };
  } catch {
    return {
      status: 'unavailable',
      permissionGranted: false,
      entries: [],
      message: 'Could not read recent calls on this device. You can choose from Device Contacts instead.'
    };
  }
}

export async function pickPhoneContactFallback(): Promise<PickedPhoneContactResult> {
  const plugin = getNativeCallLogPlugin();
  if (plugin) {
    try {
      const res = await plugin.pickPhoneContact();
      return {
        cancelled: Boolean(res?.cancelled),
        unavailable: res?.unavailable,
        phoneNumber: String(res?.phoneNumber || '').trim(),
        displayName: String(res?.displayName || '').trim(),
        message: res?.message
      };
    } catch {
      return {
        cancelled: true,
        unavailable: true,
        phoneNumber: '',
        displayName: '',
        message: 'Could not open the Android Contact Picker.'
      };
    }
  }

  if (isWebContactPickerSupported()) {
    try {
      const nav = navigator as Navigator & {
        contacts: {
          select: (properties: string[], options?: { multiple?: boolean }) => Promise<Array<{
            name?: string[];
            tel?: string[];
          }>>;
        };
      };
      const picked = await nav.contacts.select(['name', 'tel'], { multiple: false });
      const first = Array.isArray(picked) ? picked[0] : undefined;
      const phone = first?.tel?.[0] ? String(first.tel[0]).trim() : '';
      const name = first?.name?.[0] ? String(first.name[0]).trim() : '';
      if (!phone && !name) {
        return { cancelled: true, phoneNumber: '', displayName: '' };
      }
      return { cancelled: false, phoneNumber: phone, displayName: name };
    } catch {
      return {
        cancelled: true,
        unavailable: true,
        phoneNumber: '',
        displayName: '',
        message: 'Contact selection was cancelled or unavailable in this browser.'
      };
    }
  }

  return {
    cancelled: true,
    unavailable: true,
    phoneNumber: '',
    displayName: '',
    message: 'Contact Picker is not supported by this desktop browser. Enter details manually or pick a saved customer.'
  };
}
