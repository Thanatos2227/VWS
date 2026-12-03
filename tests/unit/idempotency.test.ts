import { describe, it, expect } from 'vitest';
import {
  generateOperationIdempKey,
  generateOperationIdempotencyKey,
  generateDeterministicOperationKey,
  validateOperationIdempKeySyntax,
  getClientDeviceId,
  BUSINESS_OP_IDEMP_REGEX
} from '../../src/utils/idempotency';

describe('Offline Operation Idempotency Keys', () => {
  it('generates and validates structured operation idempotency keys cleanly', () => {
    const hash = 'a'.repeat(64);
    const key = generateOperationIdempKey({
      deviceId: 'dev_tablet_1',
      targetDocId: 'site_2026_001',
      baseServerRevision: null,
      revisionNumber: 1,
      payloadHash: hash
    });

    expect(key).toBe(`OP_IDEMP_dev_tablet_1_site_2026_001_null_1_${hash}`);
    expect(BUSINESS_OP_IDEMP_REGEX.test(key)).toBe(true);
    expect(validateOperationIdempKeySyntax(key)).toBe(true);
    expect(validateOperationIdempKeySyntax('INVALID_KEY')).toBe(false);
  });

  it('produces stable deterministic keys and sanitizes seeds', () => {
    const k1 = generateDeterministicOperationKey('site create', ['bill 101', 2026], { a: 1 });
    const k2 = generateDeterministicOperationKey('site create', ['bill 101', 2026], { a: 1 });
    const k3 = generateDeterministicOperationKey('site create', ['bill 101', 2026], { a: 2 });

    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(BUSINESS_OP_IDEMP_REGEX.test(k1)).toBe(true);

    const opKey = generateOperationIdempotencyKey('accounts', '2026-12-02');
    expect(opKey.startsWith('OP_IDEMP_ACCOUNTS_2026-12-02_')).toBe(true);
    expect(typeof getClientDeviceId()).toBe('string');
  });
});
