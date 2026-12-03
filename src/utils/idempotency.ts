export const BUSINESS_OP_IDEMP_REGEX = /^OP_IDEMP_[A-Za-z0-9_.-]+$/;

export interface OperationIdempParams {
  deviceId: string;
  targetDocId: string;
  baseServerRevision: number | null;
  revisionNumber: number;
  payloadHash: string;
}

export function generateOperationIdempKey(params: OperationIdempParams): string {
  const baseRevStr = params.baseServerRevision === null ? 'null' : String(params.baseServerRevision);
  return `OP_IDEMP_${params.deviceId}_${params.targetDocId}_${baseRevStr}_${params.revisionNumber}_${params.payloadHash}`;
}

export function validateOperationIdempKeySyntax(key: string): boolean {
  return BUSINESS_OP_IDEMP_REGEX.test(key);
}

export function generateOperationIdempotencyKey(actionPrefix: string, uniqueSeed: string): string {
  const cleanSeed = uniqueSeed.replace(/[^A-Za-z0-9_.-]/g, '_');
  const timestamp = Date.now();
  const rand = Math.random().toString(36).substring(2, 8);
  return `OP_IDEMP_${actionPrefix.toUpperCase()}_${cleanSeed}_${timestamp}_${rand}`;
}

function fnv1aHex(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function generateDeterministicOperationKey(
  actionPrefix: string,
  parts: Array<string | number | undefined | null>,
  payloadSignature?: unknown
): string {
  const prefix = actionPrefix.toUpperCase().replace(/[^A-Za-z0-9_]/g, '_');
  const normalizedParts = parts
    .map((p) => String(p ?? '').replace(/[^A-Za-z0-9_.-]/g, '_'))
    .filter(Boolean)
    .join('_')
    .slice(0, 64);
  const sigSuffix = payloadSignature !== undefined ? `_${fnv1aHex(JSON.stringify(payloadSignature))}` : '';
  return `OP_IDEMP_${prefix}_${normalizedParts || 'op'}${sigSuffix}`;
}

export function getClientDeviceId(): string {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 'node_client_env';
  }
  const key = 'vws_client_device_id';
  let existing = window.localStorage.getItem(key);
  if (!existing) {
    existing = `dev_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    window.localStorage.setItem(key, existing);
  }
  return existing;
}
