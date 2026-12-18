import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Capacitor } from '@capacitor/core';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { CapacitorSqliteDriver } from '../../src/db/capacitorSqliteDriver';
import {
  applyMigrations,
  getActiveSqliteDriver,
  initializeStandaloneDatabase,
  resetSqliteConnectionForTesting
} from '../../src/db/sqliteConnection';
import { CURRENT_SQLITE_SCHEMA_VERSION, SQLITE_MIGRATIONS } from '../../src/db/migrations';
import { SqliteDatabaseError } from '../../src/db/types';
import {
  SqliteAccountsRepository,
  SqliteBackupRepository,
  SqliteBrandingRepository,
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteReminderRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { OfflineSiteService } from '../../src/services/standalone/offlineSiteService';
import { getKolkataDateString } from '../../src/utils/kolkataDate';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false)
  }
}));

describe('Standalone SQLite Foundation, Constraints, Transactions & Repositories', () => {
  const tempFiles: string[] = [];

  afterEach(async () => {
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

  async function openMemoryDb(): Promise<NodeSqliteDriver> {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await initializeStandaloneDatabase({ driver });
    return driver;
  }

  it('initializes all 13 tables, tracks schema version, and rolls back failed migrations cleanly', async () => {
    const driver = await openMemoryDb();
    const tables = await driver.query<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name;`
    );
    const tableNames = tables.map((t) => t.name);

    expect(tableNames).toEqual(
      expect.arrayContaining([
        'schema_migrations',
        'app_settings',
        'app_counters',
        'customers',
        'sites',
        'site_versions',
        'accounts_daily',
        'accounts_audit_log',
        'invoices',
        'invoice_number_locks',
        'service_reminders',
        'custom_reminders',
        'business_branding',
        'deleted_records',
        'backup_metadata'
      ])
    );

    const migRows = await driver.query<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version ASC;');
    expect(migRows.map((m) => m.version)).toEqual(SQLITE_MIGRATIONS.map((m) => m.version));
    expect(migRows.at(-1)?.version).toBe(CURRENT_SQLITE_SCHEMA_VERSION);

    // Failed v3 migration must roll back completely without leaving partial table or version bump
    await expect(
      applyMigrations(driver, [
        ...SQLITE_MIGRATIONS,
        {
          version: CURRENT_SQLITE_SCHEMA_VERSION + 1,
          name: 'broken_migration',
          statements: [
            'CREATE TABLE partial_should_rollback (id TEXT PRIMARY KEY);',
            'INVALID SQL STATEMENT TRIGGERING ROLLBACK;'
          ]
        }
      ])
    ).rejects.toMatchObject({ code: 'SQLITE_MIGRATION_FAILED' });

    const rolledBackTable = await driver.query<{ name: string }>(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'partial_should_rollback';`
    );
    expect(rolledBackTable).toHaveLength(0);
    const migAfter = await driver.query<{ version: number }>('SELECT MAX(version) AS version FROM schema_migrations;');
    expect(migAfter[0].version).toBe(CURRENT_SQLITE_SCHEMA_VERSION);
  });

  it('fails explicitly without fake fallback when SQLite is uninitialized or native platform is unavailable', async () => {
    await resetSqliteConnectionForTesting();
    expect(() => getActiveSqliteDriver()).toThrow(SqliteDatabaseError);

    vi.mocked(Capacitor.isNativePlatform).mockReturnValue(false);
    const capDriver = new CapacitorSqliteDriver();
    await expect(capDriver.open()).rejects.toMatchObject({ code: 'SQLITE_UNAVAILABLE' });
  });

  it('enforces foreign keys, unique constraints, paise CHECK constraints, and atomic transaction rollback', async () => {
    const driver = await openMemoryDb();

    // Foreign key rejection: site_versions referencing non-existent site_id
    await expect(
      driver.run(
        `INSERT INTO site_versions (
          version_id, site_id, version, work_date, calendar_year, customer_name, location,
          contact_number, bill_number, payment_mode, total_tanks, tanks_json,
          bill_value_paise, discount_paise, final_value_paise, status, is_latest_valid_version,
          created_at, updated_at
        ) VALUES ('v1', 'missing_site', 1, '2026-12-03', 2026, 'Test', 'Tiruppur', '999', 'B1', 'Cash', 1, '[]', 1000, 0, 1000, 'ACTIVE', 1, 'now', 'now');`
      )
    ).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT' });

    // SQL CHECK constraint rejection: mismatched final_value_paise
    const siteRepo = new SqliteSiteRepository(driver);
    const validSite = await siteRepo.createSite({
      workDate: '2026-12-03',
      customerName: 'Check Test Client',
      location: 'Erode',
      contactNumber: '9876543210',
      billNumber: 'CHK-1',
      paymentMode: 'Cash',
      billValuePaise: 100000,
      discountPaise: 5000,
      tanks: [{ tankType: 'OHT', length: 5, breadth: 4, height: 3 }]
    });

    await expect(
      driver.run(
        `INSERT INTO site_versions (
          version_id, site_id, version, work_date, calendar_year, customer_name, location,
          contact_number, bill_number, payment_mode, total_tanks, tanks_json,
          bill_value_paise, discount_paise, final_value_paise, status, is_latest_valid_version,
          created_at, updated_at
        ) VALUES ('bad_math', ?, 99, '2026-12-03', 2026, 'Test', 'Erode', '987', 'B9', 'Cash', 1, '[]', 100000, 5000, 100, 'ACTIVE', 0, 'now', 'now');`,
        [validSite.id]
      )
    ).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT' });

    // Transaction rollback: throw after partial insert must revert app_settings write
    await expect(
      driver.transaction(async (tx) => {
        await tx.run(
          `INSERT INTO app_settings (key, value_json, updated_at) VALUES ('temp_key', '"abc"', '2026-12-03T00:00:00Z');`
        );
        throw new Error('Simulated mid-transaction abort');
      })
    ).rejects.toThrow(/Simulated mid-transaction abort/);

    const rolledBack = await driver.query(`SELECT * FROM app_settings WHERE key = 'temp_key';`);
    expect(rolledBack).toHaveLength(0);
  });

  it('executes full Site vertical slice (28.317, paise, concurrent ops, corrections, delete/restore) and survives file reopen', async () => {
    const dbFile = path.join(os.tmpdir(), `vws_sqlite_test_${Date.now()}_${Math.random().toString(36).slice(2)}.sqlite`);
    tempFiles.push(dbFile);

    const driver1 = new NodeSqliteDriver(dbFile);
    await driver1.open();
    await initializeStandaloneDatabase({ driver: driver1 });

    const siteRepo = new SqliteSiteRepository(driver1);
    const service = new OfflineSiteService(siteRepo);

    // Concurrent creates serialize cleanly with unique sequential IDs
    const [s1, s2, s3] = await Promise.all([
      service.createSiteEntry({
        workDate: '2026-12-03',
        customerName: 'Alpha Mills',
        location: 'Tiruppur',
        contactNumber: '9842211111',
        billNumber: 'INV-001',
        paymentMode: 'GPay',
        billValueRupees: 5000,
        discountRupees: 500,
        tanks: [
          { tankType: 'OHT', length: 6, breadth: 4, height: 4 },
          { tankType: 'UG', length: 10, breadth: 8, height: 6 }
        ]
      }),
      service.createSiteEntry({
        workDate: '2026-12-03',
        customerName: 'Beta Textiles',
        location: 'Avinashi',
        contactNumber: '9842222222',
        billNumber: 'INV-002',
        paymentMode: 'Cash',
        billValueRupees: 2000,
        discountRupees: 0,
        tanks: [{ tankType: 'OHT', length: 5, breadth: 4, height: 3 }]
      }),
      service.createSiteEntry({
        workDate: '2026-12-03',
        customerName: 'Gamma Exports',
        location: 'Palladam',
        contactNumber: '9842233333',
        billNumber: 'INV-003',
        paymentMode: 'Cash',
        billValueRupees: 3000,
        discountRupees: 100,
        tanks: [{ tankType: 'UG', length: 8, breadth: 5, height: 4 }]
      })
    ]);

    expect([s1.sequenceNumber, s2.sequenceNumber, s3.sequenceNumber].sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(s1.finalValuePaise).toBe(450000);
    expect(s1.tanks[0].capacityLitres).toBe(Math.round(96 * 28.317));
    expect(s1.tanks[1].capacityLitres).toBe(Math.round(480 * 28.317));

    // Versioned correction supersedes v1
    const v2 = await service.correctSiteEntry(s1, {
      workDate: '2026-12-04',
      customerName: 'Alpha Mills Pvt Ltd',
      location: s1.location,
      contactNumber: s1.contactNumber,
      billNumber: s1.billNumber,
      paymentMode: 'Cash',
      billValueRupees: 5200,
      discountRupees: 200,
      correctionReason: 'Updated final quote',
      tanks: s1.tanks.map((t) => ({ tankType: t.tankType, length: t.length, breadth: t.breadth, height: t.height }))
    });
    expect(v2.version).toBe(2);
    expect(v2.finalValuePaise).toBe(500000);

    // Concurrent correction using stale v1 fails
    await expect(
      service.correctSiteEntry(s1, {
        workDate: '2026-12-04',
        customerName: 'Stale Branch',
        location: s1.location,
        contactNumber: s1.contactNumber,
        billNumber: s1.billNumber,
        paymentMode: 'Cash',
        billValueRupees: 6000,
        discountRupees: 0,
        tanks: [{ tankType: 'OHT', length: 6, breadth: 4, height: 4 }]
      })
    ).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT' });

    const history = await service.getSiteVersionHistory(s1.id);
    expect(history).toHaveLength(2);
    expect(history[0].status).toBe('SUPERSEDED');
    expect(history[1].status).toBe('ACTIVE');

    // Soft delete + restore within 30 days + expired restore rejection
    await service.softDeleteSite(s2.id);
    expect((await service.listRecycleBinSites()).map((s) => s.id)).toContain(s2.id);
    await service.restoreSite(s2.id);
    expect((await service.listRecycleBinSites()).map((s) => s.id)).not.toContain(s2.id);

    await driver1.run(
      `UPDATE sites SET is_deleted = 1, deleted_at = '2025-01-01T00:00:00Z', expires_for_purge_at = '2025-01-31T00:00:00Z' WHERE site_id = ?;`,
      [s3.id]
    );
    await expect(service.restoreSite(s3.id)).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT' });

    // Close and reopen SQLite file to verify persistence across app restart
    await driver1.close();

    const driver2 = new NodeSqliteDriver(dbFile);
    await driver2.open();
    await initializeStandaloneDatabase({ driver: driver2 });
    const reopenedRepo = new SqliteSiteRepository(driver2);
    const activeAfterRestart = await reopenedRepo.listActiveSitesByYear(2026);
    expect(activeAfterRestart.map((s) => s.customerName)).toEqual(
      expect.arrayContaining(['Alpha Mills Pvt Ltd', 'Beta Textiles'])
    );
    await driver2.close();
  });

  it('persists Accounts, Customers, Invoices (with unique bill lock), Reminders, Branding, and verified JSON Backup + Dry-Run', async () => {
    const driver = await openMemoryDb();
    const siteRepo = new SqliteSiteRepository(driver);
    const accountsRepo = new SqliteAccountsRepository(driver);
    const custRepo = new SqliteCustomerRepository(driver);
    const invoiceRepo = new SqliteInvoiceRepository(driver);
    const reminderRepo = new SqliteReminderRepository(driver);
    const brandingRepo = new SqliteBrandingRepository(driver);
    const backupRepo = new SqliteBackupRepository(driver);

    const todayIst = getKolkataDateString();
    expect(todayIst).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Branding
    const savedBranding = await brandingRepo.saveBranding({
      businessName: 'Vetri Water Solutions',
      brandTagline: 'Clean Tanks, Healthy Homes',
      franchiseLabel: 'Tiruppur Branch',
      serviceAreas: 'Tiruppur, Coimbatore',
      phoneNumber: '+91 96779 44112',
      servicesList: ['OHT Cleaning', 'UG Sump Cleaning'],
      thankYouMessage: 'Thank you!',
      authorizedSignatoryLabel: 'Authorized Signatory',
      logoDataUrl: null,
      signatureDataUrl: null
    });
    expect(savedBranding.businessName).toBe('Vetri Water Solutions');

    // Accounts (Official 5 + Personal 5, duplicate staff name rejected, audit log recorded)
    const acc1 = await accountsRepo.saveDailyAccounts({
      entryDate: '2026-12-03',
      official: {
        refreshmentPaise: 25000,
        transportPaise: 30000,
        sparesHOPaise: 45000,
        staffAttendanceCount: 3,
        staffAttendanceExpensePaise: 30000,
        staffSalaryMode: 'INDIVIDUAL',
        staffSalaryPaise: 150000,
        salaryEntries: [
          { id: '1', staffName: 'Karthik', amountPaise: 80000 },
          { id: '2', staffName: 'Mani', amountPaise: 70000 }
        ],
        notes: 'Day 1'
      },
      personal: {
        transportPaise: 5000,
        refreshmentPaise: 3000,
        groceriesVegMilkPaise: 12000,
        lunchDinnerPaise: 15000,
        otherPaise: 2000,
        notes: 'Home'
      }
    });
    expect(acc1.official.totalOfficialPaise).toBe(280000);
    expect(acc1.personal.totalPersonalPaise).toBe(37000);
    expect(acc1.dailyGrandTotalPaise).toBe(317000);

    await expect(
      accountsRepo.saveDailyAccounts({
        entryDate: '2026-12-03',
        official: {
          refreshmentPaise: 0,
          transportPaise: 0,
          sparesHOPaise: 0,
          staffAttendanceCount: 2,
          staffAttendanceExpensePaise: 0,
          staffSalaryMode: 'INDIVIDUAL',
          staffSalaryPaise: 100000,
          salaryEntries: [
            { id: '1', staffName: 'Karthik', amountPaise: 50000 },
            { id: '2', staffName: 'karthik', amountPaise: 50000 }
          ]
        },
        personal: {
          transportPaise: 0,
          refreshmentPaise: 0,
          groceriesVegMilkPaise: 0,
          lunchDinnerPaise: 0,
          otherPaise: 0
        }
      })
    ).rejects.toThrow(/Duplicate salary entry/i);

    await accountsRepo.saveDailyAccounts({
      entryDate: '2026-12-03',
      official: {
        refreshmentPaise: 30000,
        transportPaise: 30000,
        sparesHOPaise: 45000,
        staffAttendanceCount: 3,
        staffAttendanceExpensePaise: 30000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 150000,
        salaryEntries: []
      },
      personal: {
        transportPaise: 5000,
        refreshmentPaise: 3000,
        groceriesVegMilkPaise: 12000,
        lunchDinnerPaise: 15000,
        otherPaise: 2000
      },
      auditReason: 'Updated refreshment'
    });
    const auditLogs = await accountsRepo.getAuditLogForDate('2026-12-03');
    expect(auditLogs).toHaveLength(1);
    expect(auditLogs[0].previousTotals?.grandTotalPaise).toBe(317000);
    expect(auditLogs[0].newTotals?.grandTotalPaise).toBe(322000);

    // Customers & Invoices (one invoice per site & unique bill number lock)
    const manualCustomer = await custRepo.createCustomer({
      customerName: 'Manual Added Co',
      primaryLocation: 'Coimbatore',
      contactNumber: '9894012345'
    });
    expect(manualCustomer.customerId).toMatch(/^VWS-CUS-\d{6}$/);

    const siteA = await siteRepo.createSite({
      workDate: '2026-12-03',
      customerId: manualCustomer.customerId,
      customerName: manualCustomer.customerName,
      location: manualCustomer.primaryLocation,
      contactNumber: manualCustomer.contactNumber,
      billNumber: 'VWS-B100',
      paymentMode: 'Transfer',
      billValuePaise: 400000,
      discountPaise: 25000,
      tanks: [{ tankType: 'OHT', length: 6, breadth: 5, height: 4 }]
    });
    const siteB = await siteRepo.createSite({
      workDate: '2026-12-03',
      customerName: 'Other Customer',
      location: 'Salem',
      contactNumber: '9894099999',
      billNumber: 'VWS-B100',
      paymentMode: 'Cash',
      billValuePaise: 300000,
      discountPaise: 0,
      tanks: [{ tankType: 'UG', length: 5, breadth: 5, height: 4 }]
    });

    const invoice = await invoiceRepo.createInvoiceForSite(siteA.id);
    expect(invoice.totalPaise).toBe(375000);
    expect(invoice.brandingSnapshot.businessName).toBe('Vetri Water Solutions');

    // Duplicate invoice on same site or duplicate bill number across sites rejected by SQLite UNIQUE constraints
    await expect(invoiceRepo.createInvoiceForSite(siteA.id)).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT' });
    await expect(invoiceRepo.createInvoiceForSite(siteB.id)).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT' });

    // Monotonic reminders
    await reminderRepo.upsertReminderStates([
      {
        reminderId: 'rem_1',
        siteId: siteA.id,
        anniversaryYear: 2027,
        anniversaryMonth: 6,
        anniversaryNumber: 1,
        originalServiceDate: '2026-12-03',
        dueDate: '2027-06-03',
        markRead: true
      }
    ]);
    await reminderRepo.upsertReminderStates([
      {
        reminderId: 'rem_1',
        siteId: siteA.id,
        anniversaryYear: 2027,
        anniversaryMonth: 6,
        anniversaryNumber: 1,
        originalServiceDate: '2026-12-03',
        dueDate: '2027-06-03',
        markRead: false,
        dismissPopup: true
      }
    ]);
    const remStates = await reminderRepo.listReminderStates();
    expect(remStates[0].isRead).toBe(true);
    expect(remStates[0].popupDismissed).toBe(true);

    // Offline JSON backup export & read-only dry-run verification
    const exported = await backupRepo.exportCompleteDatabaseJson();
    expect(exported.sha256Hex).toMatch(/^[0-9a-f]{64}$/);
    expect(exported.recordCounts.sites).toBe(2);
    expect(exported.recordCounts.invoices).toBe(1);
    expect(exported.recordCounts.accounts_daily).toBe(1);

    const dryRunOk = await backupRepo.dryRunValidateBackupJson(exported.jsonString, exported.sha256Hex);
    expect(dryRunOk.valid).toBe(true);
    expect(dryRunOk.checksumVerified).toBe(true);

    const dryRunTampered = await backupRepo.dryRunValidateBackupJson(
      exported.jsonString.replace('VWS-B100', 'VWS-HACK'),
      exported.sha256Hex
    );
    expect(dryRunTampered.valid).toBe(false);
    expect(dryRunTampered.checksumVerified).toBe(false);
  });
});
