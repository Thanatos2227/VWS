import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Capacitor } from '@capacitor/core';
import { Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import {
  initializeStandaloneDatabase,
  resetSqliteConnectionForTesting
} from '../../src/db/sqliteConnection';
import {
  SqliteBackupRepository,
  SqliteBrandingRepository,
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION } from '../../src/repositories/sqlite/sqliteBackupRepository';
import {
  buildMasterWorkbook,
  downloadExcelWorkbook
} from '../../src/services/excelService';
import { computeCanonicalPayloadHash } from '../../src/utils/canonicalJson';
import { computeSha256Hex, sha256SyncHex } from '../../src/utils/sha256';
import { computeCanonicalTablesSha256Sync } from '../../src/utils/backupValidation';
import { BackupScreen } from '../../src/components/backup/BackupScreen';
import type { DailyAccountsRecord, SiteRecord } from '../../src/types/database';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    isPluginAvailable: vi.fn(() => false)
  }
}));

vi.mock('@capacitor/filesystem', () => ({
  Filesystem: {
    writeFile: vi.fn(),
    stat: vi.fn()
  },
  Directory: {
    Documents: 'DOCUMENTS',
    Cache: 'CACHE'
  }
}));

vi.mock('@capacitor/share', () => ({
  Share: {
    share: vi.fn()
  }
}));

function makeSite(id: string, overrides: Partial<SiteRecord> = {}): SiteRecord {
  return {
    id,
    originalRecordId: id,
    previousRecordId: null,
    sequenceNumber: 1,
    siteNumber: 1,
    year: 2026,
    calendarYear: 2026,
    workDate: '2026-04-10',
    customerName: 'Alpha Water Works',
    location: 'Perundurai',
    contactNumber: '9842100001',
    billNumber: `B-${id}`,
    paymentMode: 'Cash',
    totalTanks: 1,
    tanks: [{ tankIndex: 1, tankType: 'OHT', length: 10, breadth: 8, height: 6, capacityLitres: 13592 }],
    billValuePaise: 300000,
    discountPaise: 25000,
    finalValuePaise: 275000,
    version: 1,
    status: 'ACTIVE',
    isLatestValidVersion: true,
    isDeleted: false,
    createdAt: new Date('2026-04-10T09:00:00Z'),
    updatedAt: new Date('2026-04-10T09:00:00Z'),
    ...overrides
  };
}

function makeAccount(entryDate: string, overrides: Partial<DailyAccountsRecord> = {}): DailyAccountsRecord {
  return {
    entryDate,
    calendarYear: Number(entryDate.slice(0, 4)),
    official: {
      refreshmentPaise: 10000,
      transportPaise: 20000,
      sparesHOPaise: 30000,
      staffAttendanceCount: 3,
      staffAttendanceExpensePaise: 150000,
      staffSalaryMode: 'INDIVIDUAL',
      staffSalaryPaise: 100000,
      salaryEntries: [
        { type: 'INDIVIDUAL', staffName: 'Mani', amountPaise: 60000 },
        { type: 'INDIVIDUAL', staffName: 'Kumar', amountPaise: 40000 }
      ],
      notes: 'Pump service',
      totalOfficialPaise: 310000
    } as DailyAccountsRecord['official'],
    personal: {
      transportPaise: 5000,
      refreshmentPaise: 2500,
      groceriesVegMilkPaise: 15000,
      lunchDinnerPaise: 10000,
      otherPaise: 7500,
      notes: 'Evening',
      totalPersonalPaise: 40000
    },
    dailyGrandTotalPaise: 350000,
    revisionsCount: 0,
    isDeleted: false,
    ...overrides
  };
}

describe('Task 26 — Annual Excel Export, SHA-256, JSON Backup & Atomic Restore Reliability', () => {
  const tempFiles: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    globalThis.URL.createObjectURL = vi.fn().mockReturnValue('blob:task26-url');
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  afterEach(async () => {
    cleanup();
    await resetSqliteConnectionForTesting();
    for (const f of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          if (fs.existsSync(f + suffix)) fs.unlinkSync(f + suffix);
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  });

  function createTempPath(ext: string): string {
    const p = path.join(os.tmpdir(), `vws_task26_${Date.now()}_${Math.random().toString(36).slice(2)}.${ext}`);
    tempFiles.push(p);
    return p;
  }

  it('1. Builds annual Excel workbook with exact sheets, Jan-Dec filtering, dedup, entered order, salary details, and accurate computed total results', async () => {
    // Include wrong-year site, duplicate same-version site, same-date order, special characters, missing optional fields
    const siteOrder2 = makeSite('s2', {
      workDate: '2026-04-10',
      sequenceNumber: 2,
      siteNumber: 2,
      customerName: 'Sri & Sons <Co.>',
      googleLocation: undefined,
      customerId: undefined,
      billValuePaise: 500005,
      discountPaise: 5,
      finalValuePaise: 500000
    });
    const siteOrder1 = makeSite('s1', {
      workDate: '2026-04-10',
      sequenceNumber: 1,
      siteNumber: 1,
      customerName: 'First Entered Site'
    });
    const wrongYearSite = makeSite('s_2025', { workDate: '2025-12-31', calendarYear: 2025 });
    const dupSite1 = { ...siteOrder1 };

    const acc1 = makeAccount('2026-04-10');
    const acc2 = makeAccount('2026-04-11', {
      official: {
        refreshmentPaise: 5000,
        transportPaise: 10000,
        sparesHOPaise: 0,
        staffAttendanceCount: 2,
        staffAttendanceExpensePaise: 80000,
        staffSalaryPaise: 50000,
        totalOfficialPaise: 145000
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 5000,
        groceriesVegMilkPaise: 10000,
        lunchDinnerPaise: 5000,
        otherPaise: 0,
        totalPersonalPaise: 20000
      },
      dailyGrandTotalPaise: 165000
    });
    const accDeleted = makeAccount('2026-04-12', { isDeleted: true });
    const accWrongYear = makeAccount('2025-12-31');

    const wb = await buildMasterWorkbook({
      calendarYears: [2026, 2024],
      sitesByYear: {
        2026: [siteOrder2, siteOrder1, wrongYearSite, dupSite1],
        2024: []
      },
      accountsByYear: {
        2026: [acc2, acc1, accDeleted, accWrongYear],
        2024: []
      }
    });

    expect(wb.worksheets.map((w) => w.name)).toEqual([
      '2026 - Site Details',
      '2026 - Accounts',
      '2024 - Site Details',
      '2024 - Accounts'
    ]);

    const xlsxPath = createTempPath('xlsx');
    await wb.xlsx.writeFile(xlsxPath);
    const reloaded = new ExcelJS.Workbook();
    await reloaded.xlsx.readFile(xlsxPath);

    const sites2026 = reloaded.getWorksheet('2026 - Site Details')!;
    // Entered order preserved (seq 1 before seq 2 on 2026-04-10), duplicate & 2025 excluded
    expect(sites2026.getRow(3).getCell(3).value).toBe('First Entered Site');
    expect(sites2026.getRow(4).getCell(3).value).toBe('Sri & Sons <Co.>');
    const siteTotalRow = sites2026.getRow(5);
    expect((siteTotalRow.getCell(11).value as { result: number }).result).toBe(8000.05);
    expect((siteTotalRow.getCell(12).value as { result: number }).result).toBe(250.05);
    expect((siteTotalRow.getCell(13).value as { result: number }).result).toBe(7750);

    const acc2026 = reloaded.getWorksheet('2026 - Accounts')!;
    expect(acc2026.getRow(3).getCell(1).value).toBe('2026-04-10');
    expect(String(acc2026.getRow(3).getCell(17).value)).toContain('Mani');
    expect(String(acc2026.getRow(3).getCell(17).value)).toContain('Kumar');
    expect(acc2026.getRow(4).getCell(1).value).toBe('2026-04-11');
    // Row 5 is TOTAL row (deleted 2026-04-12 and 2025-12-31 excluded)
    const accTotal = acc2026.getRow(5);
    expect(accTotal.getCell(1).value).toBe('TOTAL');
    // Verify EVERY category formula result matches integer-paise arithmetic (no hardcoded 0!)
    expect((accTotal.getCell(2).value as { result: number }).result).toBe(150); // Refreshment 100+50
    expect((accTotal.getCell(3).value as { result: number }).result).toBe(300); // Transport 200+100
    expect((accTotal.getCell(4).value as { result: number }).result).toBe(300); // Spares 300+0
    expect((accTotal.getCell(5).value as { result: number }).result).toBe(5); // Staff count 3+2
    expect((accTotal.getCell(6).value as { result: number }).result).toBe(2300); // Attendance 1500+800
    expect((accTotal.getCell(7).value as { result: number }).result).toBe(1500); // Salary 1000+500
    expect((accTotal.getCell(8).value as { result: number }).result).toBe(4550); // Total official
    expect((accTotal.getCell(15).value as { result: number }).result).toBe(600); // Total personal
    expect((accTotal.getCell(16).value as { result: number }).result).toBe(5150); // Grand total

    // Empty year 2024 creates header rows without errors
    const emptySites = reloaded.getWorksheet('2024 - Site Details')!;
    expect(emptySites.actualRowCount).toBe(2);
    const emptyAccounts = reloaded.getWorksheet('2024 - Accounts')!;
    expect(emptyAccounts.actualRowCount).toBe(2);
  });

  it('2. Scales to large annual datasets (250 sites & accounts) cleanly with no duplicate overwrite on Android Excel export', async () => {
    const bigSites: SiteRecord[] = Array.from({ length: 250 }, (_, idx) =>
      makeSite(`big_${idx + 1}`, {
        sequenceNumber: idx + 1,
        siteNumber: idx + 1,
        workDate: `2026-${String((idx % 12) + 1).padStart(2, '0')}-${String((idx % 28) + 1).padStart(2, '0')}`,
        billValuePaise: 200000,
        discountPaise: 0,
        finalValuePaise: 200000
      })
    );
    const bigAccounts: DailyAccountsRecord[] = Array.from({ length: 120 }, (_, idx) =>
      makeAccount(`2026-${String((idx % 12) + 1).padStart(2, '0')}-${String((idx % 28) + 1).padStart(2, '0')}`)
    );

    const wb = await buildMasterWorkbook({
      calendarYears: [2026],
      sitesByYear: { 2026: bigSites },
      accountsByYear: { 2026: bigAccounts }
    });
    const sheet = wb.getWorksheet('2026 - Site Details')!;
    const sumRow = sheet.getRow(253);
    expect((sumRow.getCell(13).value as { result: number }).result).toBe(250 * 2000);

    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(true);
    vi.mocked(Filesystem.stat)
      .mockResolvedValueOnce({ type: 'file', size: 100, ctime: 1, mtime: 1, uri: 'file:///existing.xlsx' })
      .mockRejectedValueOnce(new Error('not found'));
    vi.mocked(Filesystem.writeFile).mockResolvedValue({
      uri: 'file:///storage/emulated/0/Documents/VWS_Backups/Vetri_Water_Solutions_(1).xlsx'
    });
    vi.mocked(Share.share).mockResolvedValue({ activityType: 'com.microsoft.office.excel' });

    const res = await downloadExcelWorkbook(
      { calendarYears: [2026], sitesByYear: { 2026: bigSites }, accountsByYear: { 2026: bigAccounts } },
      { shareAfterSave: true }
    );
    expect(res.success).toBe(true);
    expect(res.saveMethod).toBe('NATIVE_FILESYSTEM');
    expect(res.fileName).toBe('Vetri_Water_Solutions_(1).xlsx');
    expect(res.shared).toBe(true);
  });

  it('3. Verifies NIST SHA-256 vectors, canonical payload checksums, and secret stripping in SQLite JSON export', async () => {
    // Known NIST SHA-256 vectors
    expect(sha256SyncHex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256SyncHex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await computeSha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
    );

    // Canonical key-order invariance
    const hashA = computeCanonicalPayloadHash({ b: 2, a: 1, nested: { z: 'Z', y: 10 } });
    const hashB = computeCanonicalPayloadHash({ nested: { y: 10, z: 'Z' }, a: 1, b: 2 });
    expect(hashA).toBe(hashB);

    const dbPath = createTempPath('db');
    const driver = new NodeSqliteDriver(dbPath);
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    // Inject transient credential-shaped key into app_settings to prove SQLite export strips it
    await driver.run(
      'INSERT INTO app_settings (key, value_json, updated_at) VALUES (?, ?, ?);',
      ['app_cfg', JSON.stringify({ theme: 'light', access_token: 'SECRET_TOKEN_SHOULD_NOT_EXPORT' }), '2026-08-01T00:00:00Z']
    );

    const backupRepo = new SqliteBackupRepository(driver);
    const bundle = await backupRepo.exportCompleteDatabaseJson();
    expect(bundle.canonicalTablesSha256).toMatch(/^[a-f0-9]{64}$/);

    const parsed = JSON.parse(bundle.jsonString);
    expect(parsed.meta.credentialsExcluded).toBe(true);
    expect(parsed.manifest.canonicalTablesSha256).toBe(computeCanonicalTablesSha256Sync(parsed.tables));
    expect(bundle.jsonString).not.toContain('SECRET_TOKEN_SHOULD_NOT_EXPORT');

    await driver.close();
  });

  it('4. Rejects corrupted, truncated, mismatched checksum, wrong version, duplicate PK, FK violation, and unknown table backups during dry-run without mutating DB', async () => {
    const dbPath = createTempPath('db');
    const driver = new NodeSqliteDriver(dbPath);
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const custRepo = new SqliteCustomerRepository(driver);
    const siteRepo = new SqliteSiteRepository(driver);
    const invRepo = new SqliteInvoiceRepository(driver);
    const backupRepo = new SqliteBackupRepository(driver);

    const c1 = await custRepo.createCustomer({
      customerName: 'Baseline Customer',
      primaryLocation: 'Erode',
      contactNumber: '9842150001'
    });
    const s1 = await siteRepo.createSite({
      customerId: c1.customerId,
      workDate: '2026-05-01',
      customerName: c1.customerName,
      location: c1.primaryLocation,
      contactNumber: c1.contactNumber,
      billNumber: 'T26-01',
      paymentMode: 'Online',
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6 }],
      billValuePaise: 400000,
      discountPaise: 0
    });
    await invRepo.createInvoiceForSite(s1.id);

    const validBundle = await backupRepo.exportCompleteDatabaseJson();

    // 4a. Truncated JSON
    const truncDryRun = await backupRepo.dryRunValidateBackupJson(validBundle.jsonString.slice(0, 120));
    expect(truncDryRun.valid).toBe(false);
    expect(truncDryRun.validationErrors?.join(' ')).toMatch(/Invalid or truncated JSON/i);

    // 4b. Incorrect expected SHA-256
    const badShaRun = await backupRepo.dryRunValidateBackupJson(validBundle.jsonString, 'f'.repeat(64));
    expect(badShaRun.valid).toBe(false);
    expect(badShaRun.checksumVerified).toBe(false);

    // 4c. Corrupted tables payload without updating hashes
    const tampered = JSON.parse(validBundle.jsonString);
    tampered.tables.customers[0].customer_name = 'Tampered!';
    const tamperedRun = await backupRepo.dryRunValidateBackupJson(JSON.stringify(tampered));
    expect(tamperedRun.valid).toBe(false);
    expect(tamperedRun.validationErrors?.join(' ')).toMatch(/tablesSha256 mismatch/i);

    // 4d. Unsupported future schema version
    const futureVer = JSON.parse(validBundle.jsonString);
    futureVer.meta.schemaVersion = '9.0.0';
    futureVer.manifest.schemaVersion = '9.0.0';
    const futureRun = await backupRepo.dryRunValidateBackupJson(JSON.stringify(futureVer));
    expect(futureRun.valid).toBe(false);
    expect(futureRun.validationErrors?.join(' ')).toMatch(/Unsupported backup schema version/i);

    // 4e. Foreign-key orphan in restored payload (invoice pointing to non-existent site)
    const fkBroken = JSON.parse(validBundle.jsonString);
    fkBroken.tables.invoices[0].site_id = 'nonexistent_site';
    fkBroken.manifest.tablesSha256 = await computeSha256Hex(JSON.stringify(fkBroken.tables));
    fkBroken.manifest.canonicalTablesSha256 = computeCanonicalTablesSha256Sync(fkBroken.tables);
    const fkRun = await backupRepo.dryRunValidateBackupJson(JSON.stringify(fkBroken));
    expect(fkRun.valid).toBe(false);
    expect(fkRun.validationErrors?.join(' ')).toMatch(/Foreign-key violation/i);

    // 4f. Unknown business table present -> NEVER silently discarded
    const extraTbl = JSON.parse(validBundle.jsonString);
    extraTbl.tables.legacy_unknown_ledger = [{ id: 'x1' }];
    extraTbl.manifest.tablesSha256 = await computeSha256Hex(JSON.stringify(extraTbl.tables));
    extraTbl.manifest.canonicalTablesSha256 = computeCanonicalTablesSha256Sync(extraTbl.tables);
    const extraRun = await backupRepo.dryRunValidateBackupJson(JSON.stringify(extraTbl));
    expect(extraRun.valid).toBe(false);
    expect(extraRun.unsupportedData?.join(' ')).toContain('legacy_unknown_ledger');

    // 4g. Duplicate PK detection
    const dupPk = JSON.parse(validBundle.jsonString);
    dupPk.tables.customers.push({ ...dupPk.tables.customers[0] });
    dupPk.manifest.recordCounts.customers = 2;
    dupPk.manifest.totalRecords += 1;
    dupPk.manifest.tablesSha256 = await computeSha256Hex(JSON.stringify(dupPk.tables));
    dupPk.manifest.canonicalTablesSha256 = computeCanonicalTablesSha256Sync(dupPk.tables);
    const dupRun = await backupRepo.dryRunValidateBackupJson(JSON.stringify(dupPk));
    expect(dupRun.valid).toBe(false);
    expect(dupRun.validationErrors?.join(' ')).toMatch(/Duplicate unique key/i);

    // Verify zero writes happened during dry-run checks
    expect(await custRepo.listCustomers()).toHaveLength(1);
    await driver.close();
  });

  it('5. Supports explicit v1.0.0 backup migration, atomic confirmed restore with emergency backup, failed restore rollback, and close/reopen persistence', async () => {
    const dbPath = createTempPath('db');
    const driver1 = new NodeSqliteDriver(dbPath);
    await driver1.open();
    await initializeStandaloneDatabase({ driver: driver1 });

    const custRepo1 = new SqliteCustomerRepository(driver1);
    const siteRepo1 = new SqliteSiteRepository(driver1);
    const backupRepo1 = new SqliteBackupRepository(driver1);

    const originalCust = await custRepo1.createCustomer({
      customerName: 'Original V1 Customer',
      primaryLocation: 'Avinashi',
      contactNumber: '9842160001'
    });
    await siteRepo1.createSite({
      customerId: originalCust.customerId,
      workDate: '2026-06-01',
      customerName: originalCust.customerName,
      location: originalCust.primaryLocation,
      contactNumber: originalCust.contactNumber,
      billNumber: 'ORIG-1',
      paymentMode: 'Cash',
      tanks: [{ tankType: 'UG', length: 10, breadth: 8, height: 6 }],
      billValuePaise: 500000,
      discountPaise: 0
    });

    // Craft a genuine legacy v1.0.0 offline SQLite backup (lacking custom_reminders & canonicalTablesSha256)
    const v2Bundle = await backupRepo1.exportCompleteDatabaseJson();
    const legacyV1Obj = JSON.parse(v2Bundle.jsonString);
    legacyV1Obj.meta.schemaVersion = '1.0.0';
    legacyV1Obj.meta.sqliteSchemaVersion = 1;
    legacyV1Obj.manifest.schemaVersion = '1.0.0';
    legacyV1Obj.manifest.sqliteSchemaVersion = 1;
    delete legacyV1Obj.manifest.canonicalTablesSha256;
    delete legacyV1Obj.tables.custom_reminders;
    delete legacyV1Obj.manifest.recordCounts.custom_reminders;
    legacyV1Obj.manifest.totalRecords = Object.values(legacyV1Obj.tables).reduce(
      (s: number, arr: unknown) => s + (Array.isArray(arr) ? arr.length : 0),
      0
    );
    legacyV1Obj.manifest.tablesSha256 = await computeSha256Hex(JSON.stringify(legacyV1Obj.tables));
    const legacyJson = JSON.stringify(legacyV1Obj, null, 2);
    const legacySha = await computeSha256Hex(legacyJson);

    // Add newer data that would be overwritten on restore
    const secondCust = await custRepo1.createCustomer({
      customerName: 'Post-Backup Customer To Be Replaced',
      primaryLocation: 'Tiruppur',
      contactNumber: '9842160002'
    });
    expect(await custRepo1.listCustomers()).toHaveLength(2);

    // Dry-run recognizes legacy v1.0.0 migration cleanly and shows existing vs backup counts
    const dryRun = await backupRepo1.dryRunValidateBackupJson(legacyJson, legacySha);
    expect(dryRun.valid).toBe(true);
    expect(dryRun.checksumVerified).toBe(true);
    expect(dryRun.migratedFromVersion).toBe('1.0.0');
    expect(dryRun.existingRecordCounts?.customers).toBe(2);
    expect(dryRun.recordCounts.customers).toBe(1);

    // Reject restore without exact confirmation phrase
    await expect(
      backupRepo1.executeConfirmedRestore({
        rawJson: legacyJson,
        expectedSha256Hex: legacySha,
        confirmationText: 'confirm'
      })
    ).rejects.toThrow(/CONFIRM RESTORE/);
    expect(await custRepo1.listCustomers()).toHaveLength(2);

    // Simulate failed DB constraint inside restore -> existing 2 customers stay intact
    const badCheckObj = JSON.parse(legacyJson);
    badCheckObj.tables.customers[0].customer_name = null; // NOT NULL violation in SQLite
    badCheckObj.manifest.tablesSha256 = await computeSha256Hex(JSON.stringify(badCheckObj.tables));
    const badCheckJson = JSON.stringify(badCheckObj);
    await expect(
      backupRepo1.executeConfirmedRestore({
        rawJson: badCheckJson,
        confirmationText: AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION
      })
    ).rejects.toThrow();
    expect(await custRepo1.listCustomers()).toHaveLength(2);

    // Execute confirmed restore of v1.0.0 snapshot
    const restoreRes = await backupRepo1.executeConfirmedRestore({
      rawJson: legacyJson,
      expectedSha256Hex: legacySha,
      confirmationText: AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION
    });
    expect(restoreRes.restored).toBe(true);
    expect(restoreRes.migratedFromVersion).toBe('1.0.0');
    expect(restoreRes.emergencyBackup?.totalRecords).toBeGreaterThanOrEqual(2);
    expect(JSON.parse(restoreRes.emergencyBackup!.jsonString).tables.customers).toHaveLength(2);
    expect(secondCust.customerId).not.toBe(originalCust.customerId);

    // Verify restored state persists across SQLite close & reopen
    await driver1.close();
    const driver2 = new NodeSqliteDriver(dbPath);
    await driver2.open();
    await initializeStandaloneDatabase({ driver: driver2 });
    const custRepo2 = new SqliteCustomerRepository(driver2);
    const restoredCustomers = await custRepo2.listCustomers();
    expect(restoredCustomers).toHaveLength(1);
    expect(restoredCustomers[0].customerName).toBe('Original V1 Customer');

    const brandingRepo2 = new SqliteBrandingRepository(driver2);
    expect((await brandingRepo2.getBranding()).businessName).toBe('VETRI WATER SOLUTIONS');
    await driver2.close();
  });

  it('6. Renders full dry-run preview & restores through BackupScreen UI triggering onRestoreComplete screen refresh', async () => {
    const dbPath = createTempPath('db');
    await resetSqliteConnectionForTesting();
    const driver = new NodeSqliteDriver(dbPath);
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const custRepo = new SqliteCustomerRepository(driver);
    const backupRepo = new SqliteBackupRepository(driver);
    await custRepo.createCustomer({
      customerName: 'UI Restore Customer',
      primaryLocation: 'Erode',
      contactNumber: '9842199999'
    });
    const bkp = await backupRepo.exportCompleteDatabaseJson();

    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const onRestoreComplete = vi.fn().mockResolvedValue(undefined);

    render(
      <BackupScreen
        selectedYear={2026}
        sites={[makeSite('ui_1')]}
        accounts={[makeAccount('2026-04-10')]}
        onRestoreComplete={onRestoreComplete}
      />
    );

    const textarea = screen.getByPlaceholderText(/Loaded or pasted VWS offline JSON backup payload/i);
    const shaInput = screen.getByPlaceholderText(/Paste 64-character SHA-256 hex/i);
    fireEvent.change(textarea, { target: { value: bkp.jsonString } });
    fireEvent.change(shaInput, { target: { value: bkp.sha256Hex } });

    fireEvent.click(screen.getByRole('button', { name: /Run Dry-Run Validation/i }));
    await waitFor(() => {
      expect(screen.getByTestId('backup-dry-run-summary')).toHaveTextContent('VALID FOR RESTORE');
    });
    expect(screen.getByTestId('backup-dry-run-summary')).toHaveTextContent('File SHA-256: VERIFIED');
    expect(screen.getByTestId('backup-dry-run-summary')).toHaveTextContent('Canonical Payload Hash: VERIFIED');

    const confirmInput = screen.getByPlaceholderText(/Type "CONFIRM RESTORE" to confirm/i);
    fireEvent.change(confirmInput, { target: { value: 'CONFIRM RESTORE' } });
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Restore Database/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Database restored cleanly/i);
    });
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(onRestoreComplete).toHaveBeenCalledTimes(1);

    confirmSpy.mockRestore();
    await driver.close();
  });
});
