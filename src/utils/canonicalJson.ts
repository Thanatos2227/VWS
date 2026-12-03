import { sha256SyncHex } from './sha256';

export const CANONICALIZATION_VERSION = '2.0.0' as const;

function isTimestampLike(value: Record<string, unknown>): boolean {
  const keys = Object.keys(value);
  if (typeof value.toDate === 'function' && typeof value.seconds === 'number' && typeof value.nanoseconds === 'number') {
    return true;
  }
  if (
    keys.length === 2 &&
    ((typeof value.seconds === 'number' && typeof value.nanoseconds === 'number') ||
      (typeof value._seconds === 'number' && typeof value._nanoseconds === 'number')) &&
    value.constructor?.name === 'Timestamp'
  ) {
    return true;
  }
  return false;
}

/**
 * Canonical JSON representation (v2.0.0):
 * - Lexicographically sorts object keys while distinguishing `null`, `undefined`, and absent keys.
 * - Preserves array order cleanly (`undefined` items tagged distinctly from `null`).
 * - Distinguishes Date and Timestamp-like instances from plain strings or maps.
 * - Rejects non-finite numbers (NaN, Infinity) and cyclic object graphs explicitly.
 */
export function canonicalizePayload(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === undefined) return { $vwsType: 'undefined' };
  if (value === null) return null;

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('CANONICAL_NON_FINITE_NUMBER: Non-finite numeric value cannot be hashed safely.');
    }
    return Object.is(value, -0) ? 0 : value;
  }

  if (typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }

  if (typeof value === 'bigint') {
    return { $vwsType: 'bigint', value: value.toString() };
  }

  if (value instanceof Date) {
    const time = value.getTime();
    if (!Number.isFinite(time)) {
      throw new Error('CANONICAL_INVALID_DATE: Invalid Date cannot be hashed safely.');
    }
    return { $vwsType: 'Date', iso: value.toISOString() };
  }

  if (typeof value === 'object') {
    if (seen.has(value)) {
      throw new Error('CANONICAL_CYCLE_ERROR: Cyclic reference detected while canonicalizing payload.');
    }
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        return value.map((item) => canonicalizePayload(item, seen));
      }

      const obj = value as Record<string, unknown>;
      if (isTimestampLike(obj)) {
        const seconds = typeof obj.seconds === 'number' ? obj.seconds : Number(obj._seconds);
        const nanoseconds = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : Number(obj._nanoseconds);
        if (!Number.isFinite(seconds) || !Number.isFinite(nanoseconds)) {
          throw new Error('CANONICAL_INVALID_TIMESTAMP: Non-finite timestamp fields.');
        }
        return { $vwsType: 'Timestamp', seconds, nanoseconds };
      }

      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(obj).sort()) {
        sorted[key] = canonicalizePayload(obj[key], seen);
      }
      return sorted;
    } finally {
      seen.delete(value);
    }
  }

  throw new Error(`CANONICAL_UNSUPPORTED_TYPE: Unsupported payload value type "${typeof value}".`);
}

function buildCanonicalEnvelopeString(payload: unknown): string {
  return JSON.stringify({
    v: CANONICALIZATION_VERSION,
    p: canonicalizePayload(payload)
  });
}

/**
 * Computes a deterministic 256-bit SHA-256 fingerprint synchronously using RFC 6234 SHA-256.
 */
export function computeCanonicalPayloadHash(payload: unknown): string {
  return `sha256_v2_${sha256SyncHex(buildCanonicalEnvelopeString(payload))}`;
}
