import { describe, expect, it } from 'vitest';
import { calculateFinalValue, toPaise, toRupees } from '../../src/utils/money';
import {
  BACKUP_SCHEMA_VERSION,
  buildBackupJsonArtifact,
  serializeBackupValue
} from '../../src/services/backupExportService';
import {
  canonicalizePayload,
  computeCanonicalPayloadHash
} from '../../src/utils/canonicalJson';
import { buildMasterWorkbook } from '../../src/services/excelService';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { applyMigrations } from '../../src/db/sqliteConnection';
import { SqliteBackupRepository } from '../../src/repositories';
import type { SiteRecord, DailyAccountsRecord } from '../../src/types/database';

describe('Task 21 & 23A Audit — Financial Precision, Canonicalization, SHA-256 & Offline Backup Integrity', () => {
  describe('Monetary & Floating-Point Precision Guards', () => {
    it('handles boundary amounts (0, 1 paise, 1.005 rounding, large safe integers) without IEEE-754 drift', () => {
      expect(toPaise(0)).toBe(0);
      expect(toPaise(0.01)).toBe(1);
      expect(toRupees(1)).toBe(0.01);
      expect(toPaise(1.005)).toBe(101);
      expect(toPaise(19.99)).toBe(1999);
      expect(toPaise(10000000)).toBe(1000000000);

      const exactMaxDiscount = calculateFinalValue(2500, 2500);
      expect(exactMaxDiscount.isValid).toBe(true);
      expect(exactMaxDiscount.finalValue).toBe(0);
    });

    it('rejects NaN, Infinity, -Infinity, negative values, and discount > billValue cleanly', () => {
      expect(calculateFinalValue(Number.NaN, 0).isValid).toBe(false);
      expect(calculateFinalValue(100, Number.NaN).isValid).toBe(false);
      expect(calculateFinalValue(Number.POSITIVE_INFINITY, 0).isValid).toBe(false);
      expect(calculateFinalValue(100, Number.NEGATIVE_INFINITY).isValid).toBe(false);
      expect(calculateFinalValue(-1, 0).isValid).toBe(false);
      expect(calculateFinalValue(100, -1).isValid).toBe(false);
      expect(calculateFinalValue(100, 100.01).isValid).toBe(false);
    });

    it('keeps Excel summary totals exact without float summation drift across many small paise records', async () => {
      const sites: SiteRecord[] = Array.from({ length: 10 }, (_, idx) => ({
        id: `site_p_${idx}`,
        sequenceNumber: idx + 1,
        year: 2026,
        calendarYear: 2026,
        workDate: '2026-12-03',
        customerName: `Customer ${idx + 1}`,
        location: 'Tiruppur',
        contactNumber: '9876543210',
        billNumber: `B-${idx + 1}`,
        paymentMode: 'Cash',
        totalTanks: 1,
        tanks: [{ tankIndex: 1, tankType: 'OHT', length: 5, breadth: 4, height: 3, capacityLitres: 1699 }],
        billValuePaise: 1001,
        discountPaise: 0,
        finalValuePaise: 1001,
        version: 1,
        originalRecordId: `site_p_${idx}`,
        previousRecordId: null,
        isLatestValidVersion: true,
        status: 'ACTIVE',
        isDeleted: false,
        createdAt: new Date('2026-12-03T10:00:00.000Z'),
        updatedAt: new Date('2026-12-03T10:00:00.000Z')
      }));

      const accounts: DailyAccountsRecord[] = [];
      const wb = await buildMasterWorkbook({
        calendarYears: [2026],
        sitesByYear: { 2026: sites },
        accountsByYear: { 2026: accounts }
      });
      const sheet = wb.getWorksheet('2026 - Site Details')!;
      const totalRow = sheet.getRow(13);
      const cellM = totalRow.getCell(13).value as { result: number };
      expect(cellM.result).toBe(100.1);
      expect(Object.is(cellM.result, 100.1)).toBe(true);
    });
  });

  describe('Canonicalization v2 & SHA-256 Collision Resistance', () => {
    it('uses SHA-256 hex digest (256-bit) rather than 64-bit FNV-1a', () => {
      const hash = computeCanonicalPayloadHash({ amount: 100, customer: 'Vetri' });
      expect(hash).toMatch(/^sha256_v2_[0-9a-f]{64}$/);
    });

    it('distinguishes null, undefined, absent keys, number vs string, Date vs string, TimestampLike vs plain map, and unicode/long keys', () => {
      const withNull = computeCanonicalPayloadHash({ a: null });
      const withUndefined = computeCanonicalPayloadHash({ a: undefined });
      const withAbsent = computeCanonicalPayloadHash({});
      expect(withNull).not.toBe(withUndefined);
      expect(withNull).not.toBe(withAbsent);
      expect(withUndefined).not.toBe(withAbsent);

      expect(computeCanonicalPayloadHash([null])).not.toBe(computeCanonicalPayloadHash([undefined]));
      expect(computeCanonicalPayloadHash({ v: 100 })).not.toBe(computeCanonicalPayloadHash({ v: '100' }));

      const iso = '2026-12-03T10:00:00.000Z';
      expect(computeCanonicalPayloadHash({ d: new Date(iso) })).not.toBe(
        computeCanonicalPayloadHash({ d: iso })
      );

      const tsLike = { seconds: 1700000000, nanoseconds: 123000000, toDate: () => new Date(1700000000 * 1000) };
      expect(computeCanonicalPayloadHash({ t: tsLike })).not.toBe(
        computeCanonicalPayloadHash({ t: { seconds: 1700000000, nanoseconds: 123000000 } })
      );

      expect(computeCanonicalPayloadHash({ b: 2, a: 1 })).toBe(
        computeCanonicalPayloadHash({ a: 1, b: 2 })
      );
      expect(computeCanonicalPayloadHash([1, 2])).not.toBe(computeCanonicalPayloadHash([2, 1]));

      const unicodeHash = computeCanonicalPayloadHash({
        name: 'வெற்றி வாட்டர் சொல்யூஷன்ஸ் — ₹5,000',
        note: 'x'.repeat(4000)
      });
      expect(unicodeHash).toMatch(/^sha256_v2_[0-9a-f]{64}$/);
    });

    it('rejects cyclic references and non-finite numeric values instead of silent null coercion', () => {
      const cyclic: Record<string, unknown> = { a: 1 };
      cyclic.self = cyclic;
      expect(() => canonicalizePayload(cyclic)).toThrow(/cyclic/i);
      expect(() => computeCanonicalPayloadHash(cyclic)).toThrow(/cyclic/i);

      expect(() => canonicalizePayload({ billValuePaise: Number.NaN })).toThrow(/finite/i);
      expect(() => canonicalizePayload({ billValuePaise: Number.POSITIVE_INFINITY })).toThrow(/finite/i);
    });
  });

  describe('Offline Backup Integrity & Tamper Validation', () => {
    it('creates complete v2.0.0 manifest with SHA-256, strips secrets, preserves timestamps & validates SQLite backups against tampering', async () => {
      const artifact = await buildBackupJsonArtifact({
        scope: 'COMPLETE_DATABASE',
        calendarYear: null,
        snapshotStartTimeUTC: '2026-12-03T00:00:00.000Z',
        snapshotEndTimeUTC: '2026-12-03T00:00:01.000Z',
        consistencyModel: 'SQLITE_TRANSACTION_SNAPSHOT',
        collections: {
          sites: [
            {
              id: 'site_1',
              path: 'sites/site_1',
              data: serializeBackupValue({
                id: 'site_1',
                createdAt: { seconds: 1700000000, nanoseconds: 0, toDate: () => new Date(1700000000 * 1000) },
                refresh_token: 'secret-should-be-stripped',
                apiKey: 'secret-should-be-stripped',
                finalValuePaise: 500000
              }) as Record<string, unknown>
            }
          ],
          customers: [],
          accounts_daily: [],
          accounts_daily_audit_log: [],
          invoices: [],
          system_state: [],
          service_reminders: [],
          system_counters: [],
          system_tasks: [],
          backups_metadata: []
        }
      });

      expect(artifact.payload.manifest.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
      expect(artifact.payload.manifest.credentialsExcluded).toBe(true);
      expect(artifact.payload.collections.sites[0].data.refresh_token).toBeUndefined();
      expect(artifact.payload.collections.sites[0].data.apiKey).toBeUndefined();
      expect(typeof artifact.payload.collections.sites[0].data.createdAt).toBe('string');

      const driver = new NodeSqliteDriver(':memory:');
      await driver.open();
      await applyMigrations(driver);
      const repo = new SqliteBackupRepository(driver);
      const bundle = await repo.exportCompleteDatabaseJson();

      const validCheck = await repo.dryRunValidateBackupJson(bundle.jsonString, bundle.sha256Hex);
      expect(validCheck.valid).toBe(true);
      expect(validCheck.checksumVerified).toBe(true);

      const tampered = bundle.jsonString.replace('Vetri Water Solutions', 'Tampered Name');
      const tamperCheck = await repo.dryRunValidateBackupJson(tampered, bundle.sha256Hex);
      expect(tamperCheck.valid).toBe(false);
      expect(tamperCheck.checksumVerified).toBe(false);

      await driver.close();
    });
  });
});
