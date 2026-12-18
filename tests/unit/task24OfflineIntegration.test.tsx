import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { CURRENT_SQLITE_SCHEMA_VERSION } from '../../src/db/migrations';
import {
  initializeStandaloneDatabase,
  resetSqliteConnectionForTesting
} from '../../src/db/sqliteConnection';
import {
  SqliteAccountsRepository,
  SqliteBackupRepository,
  SqliteBrandingRepository,
  SqliteCustomerRepository,
  SqliteInvoiceRepository,
  SqliteReminderRepository,
  SqliteSiteRepository
} from '../../src/repositories';
import { AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION } from '../../src/repositories/sqlite/sqliteBackupRepository';

describe('Task 24 — End-to-End SQLite Persistence, Workflows, Restore & Restart Recovery', () => {
  const tempFiles: string[] = [];

  afterEach(async () => {
    await resetSqliteConnectionForTesting();
    for (const f of tempFiles.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          if (fs.existsSync(f + suffix)) fs.unlinkSync(f + suffix);
        } catch {
          // Ignore file lock cleanup issues
        }
      }
    }
  });

  function createTempDbPath(): string {
    const p = path.join(os.tmpdir(), `vws_task24_${Date.now()}_${Math.random().toString(36).slice(2)}.db`);
    tempFiles.push(p);
    return p;
  }

  it('persists Customer CRUD, Sites v1->v2, Invoices, Accounts, Reminders, Branding across SQLite restart', async () => {
    const dbPath = createTempDbPath();
    const driver1 = new NodeSqliteDriver(dbPath);
    await driver1.open();
    const init1 = await initializeStandaloneDatabase({ driver: driver1 });
    expect(init1.schemaVersion).toBe(CURRENT_SQLITE_SCHEMA_VERSION);

    const custRepo1 = new SqliteCustomerRepository(driver1);
    const siteRepo1 = new SqliteSiteRepository(driver1);
    const invRepo1 = new SqliteInvoiceRepository(driver1);
    const accRepo1 = new SqliteAccountsRepository(driver1);
    const remRepo1 = new SqliteReminderRepository(driver1);
    const brandRepo1 = new SqliteBrandingRepository(driver1);

    // 1. Customer create + duplicate phone prevention + edit preserving FK
    const customer = await custRepo1.createCustomer({
      customerName: 'Aravind Textile Mill',
      primaryLocation: 'Perundurai SIPCOT',
      contactNumber: '9842101122'
    });
    expect(customer.customerId).toBe('VWS-CUS-000001');

    await expect(
      custRepo1.createCustomer({
        customerName: 'Duplicate Attempt',
        primaryLocation: 'Tiruppur',
        contactNumber: '+91 98421 01122'
      })
    ).rejects.toMatchObject({ code: 'SQLITE_CONSTRAINT' });

    const updatedCustomer = await custRepo1.updateCustomer({
      customerId: customer.customerId,
      customerName: 'Aravind Dyeing & Textiles',
      primaryLocation: 'SIPCOT Phase II, Perundurai',
      contactNumber: '9842101122'
    });
    expect(updatedCustomer.customerName).toBe('Aravind Dyeing & Textiles');

    // 2. Site creation linked to customer + v1 -> v2 correction
    const v1 = await siteRepo1.createSite({
      customerId: customer.customerId,
      workDate: '2026-04-10',
      customerName: updatedCustomer.customerName,
      location: updatedCustomer.primaryLocation,
      contactNumber: updatedCustomer.contactNumber,
      billNumber: 'INV-410',
      paymentMode: 'GPay',
      billValuePaise: 600000,
      discountPaise: 50000,
      tanks: [
        { tankType: 'OHT', length: 10, breadth: 8, height: 6 },
        { tankType: 'UG', length: 8, breadth: 6, height: 5 }
      ]
    });
    expect(v1.totalTanks).toBe(2);
    expect(v1.finalValuePaise).toBe(550000);

    const v2 = await siteRepo1.createSiteCorrection({
      previousVersionId: v1.id,
      expectedPreviousVersion: 1,
      workDate: '2026-04-10',
      customerName: updatedCustomer.customerName,
      location: updatedCustomer.primaryLocation,
      contactNumber: updatedCustomer.contactNumber,
      billNumber: 'INV-410',
      paymentMode: 'Cash',
      billValuePaise: 620000,
      discountPaise: 20000,
      tanks: v1.tanks.map((t) => ({
        tankType: t.tankType,
        length: t.length,
        breadth: t.breadth,
        height: t.height
      })),
      correctionReason: 'Adjusted tank discount'
    });
    expect(v2.version).toBe(2);
    expect(v2.finalValuePaise).toBe(600000);
    const history = await siteRepo1.getSiteVersionHistory(v2.id);
    expect(history).toHaveLength(2);
    expect(history[0].status).toBe('SUPERSEDED');
    expect(history[1].status).toBe('ACTIVE');

    // 3. Invoice generation & duplicate protection
    const invoice = await invRepo1.createInvoiceForSite(v2.id);
    expect(invoice.invoiceNumber).toBe('INV-410');
    expect(invoice.totalPaise).toBe(600000);
    await expect(invRepo1.createInvoiceForSite(v2.id)).rejects.toMatchObject({
      code: 'SQLITE_CONSTRAINT'
    });

    // 4. Accounts combined & individual salary duplicate protection + audit log
    await accRepo1.saveDailyAccounts({
      entryDate: '2026-04-10',
      official: {
        refreshmentPaise: 1000,
        transportPaise: 500,
        sparesHOPaise: 5500,
        staffAttendanceCount: 1,
        staffAttendanceExpensePaise: 28000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 12900,
        salaryEntries: []
      },
      personal: {
        transportPaise: 2000,
        refreshmentPaise: 1000,
        groceriesVegMilkPaise: 3000,
        lunchDinnerPaise: 4000,
        otherPaise: 500
      }
    });

    await expect(
      accRepo1.saveDailyAccounts({
        entryDate: '2026-04-10',
        official: {
          refreshmentPaise: 1000,
          transportPaise: 500,
          sparesHOPaise: 5500,
          staffAttendanceCount: 1,
          staffAttendanceExpensePaise: 28000,
          staffSalaryMode: 'INDIVIDUAL',
          staffSalaryPaise: 20000,
          salaryEntries: [
            { id: '1', staffName: 'Kumar', amountPaise: 10000 },
            { id: '2', staffName: ' kumar ', amountPaise: 10000 }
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
    ).rejects.toMatchObject({ code: 'SQLITE_VALIDATION_FAILED' });

    // 5. Custom Reminder & Branding persistence
    const reminder = await remRepo1.createCustomReminder({
      customerId: customer.customerId,
      siteId: v2.id,
      title: 'Six-Month Tank Checkup',
      customerName: updatedCustomer.customerName,
      contactNumber: updatedCustomer.contactNumber,
      location: updatedCustomer.primaryLocation,
      dueDate: '2026-10-10',
      notes: 'Inspect OHT cover'
    });
    await remRepo1.updateCustomReminder({
      reminderId: reminder.reminderId,
      title: reminder.title,
      customerName: reminder.customerName,
      contactNumber: reminder.contactNumber,
      location: reminder.location,
      dueDate: reminder.dueDate,
      notes: 'Completed phone confirmation',
      status: 'COMPLETED'
    });

    await brandRepo1.saveBranding({
      businessName: 'Vetri Water Solutions Custom',
      brandTagline: 'TANKRO Certified',
      franchiseLabel: 'Franchise - Tiruppur',
      serviceAreas: 'Perundurai & Tiruppur',
      phoneNumber: '9994233342',
      servicesList: ['Tank Cleaning'],
      thankYouMessage: 'Thank you!',
      authorizedSignatoryLabel: 'Authorized Signatory',
      logoDataUrl: null,
      signatureDataUrl: null
    });

    // Close DB completely to simulate Android app restart
    await resetSqliteConnectionForTesting();

    const driver2 = new NodeSqliteDriver(dbPath);
    await driver2.open();
    await initializeStandaloneDatabase({ driver: driver2 });

    const custRepo2 = new SqliteCustomerRepository(driver2);
    const siteRepo2 = new SqliteSiteRepository(driver2);
    const invRepo2 = new SqliteInvoiceRepository(driver2);
    const accRepo2 = new SqliteAccountsRepository(driver2);
    const remRepo2 = new SqliteReminderRepository(driver2);
    const brandRepo2 = new SqliteBrandingRepository(driver2);

    const persistedCust = await custRepo2.getCustomerById(customer.customerId);
    expect(persistedCust?.customerName).toBe('Aravind Dyeing & Textiles');

    const persistedSites = await siteRepo2.listActiveSitesByYear(2026);
    expect(persistedSites).toHaveLength(1);
    expect(persistedSites[0].version).toBe(2);
    expect(persistedSites[0].finalValuePaise).toBe(600000);

    const persistedInvoices = await invRepo2.listInvoices();
    expect(persistedInvoices).toHaveLength(1);
    expect(persistedInvoices[0].invoiceNumber).toBe('INV-410');

    const persistedAccount = await accRepo2.getDailyAccountForDate('2026-04-10');
    expect(persistedAccount?.official.totalOfficialPaise).toBe(47900);
    expect(persistedAccount?.personal.totalPersonalPaise).toBe(10500);

    const persistedReminders = await remRepo2.listCustomReminders();
    expect(persistedReminders).toHaveLength(1);
    expect(persistedReminders[0].status).toBe('COMPLETED');

    const persistedBranding = await brandRepo2.getBranding();
    expect(persistedBranding.businessName).toBe('Vetri Water Solutions Custom');
  });

  it('requires explicit confirmation token for SQLite backup restore and restores overwritten state atomically', async () => {
    const dbPath = createTempDbPath();
    const driver = new NodeSqliteDriver(dbPath);
    await driver.open();
    await initializeStandaloneDatabase({ driver });

    const siteRepo = new SqliteSiteRepository(driver);
    const backupRepo = new SqliteBackupRepository(driver);

    const siteA = await siteRepo.createSite({
      workDate: '2026-05-01',
      customerName: 'Original Customer A',
      location: 'Erode',
      contactNumber: '9842100099',
      billNumber: 'B-501',
      paymentMode: 'Cash',
      billValuePaise: 300000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 6, breadth: 4, height: 4 }]
    });

    const snapshotBundle = await backupRepo.exportCompleteDatabaseJson();

    // Mutate local state after backup
    await siteRepo.createSite({
      workDate: '2026-05-02',
      customerName: 'Later Customer B',
      location: 'Salem',
      contactNumber: '9842100088',
      billNumber: 'B-502',
      paymentMode: 'Transfer',
      billValuePaise: 400000,
      discountPaise: 0,
      tanks: [{ tankType: 'UG', length: 5, breadth: 5, height: 4 }]
    });
    expect(await siteRepo.listActiveSitesByYear(2026)).toHaveLength(2);

    // Wrong confirmation token must NOT overwrite data
    await expect(
      backupRepo.executeConfirmedRestore({
        rawJson: snapshotBundle.jsonString,
        expectedSha256Hex: snapshotBundle.sha256Hex,
        confirmationText: 'WRONG'
      })
    ).rejects.toMatchObject({ code: 'SQLITE_VALIDATION_FAILED' });
    expect(await siteRepo.listActiveSitesByYear(2026)).toHaveLength(2);

    // Tampered checksum must NOT overwrite data even with valid confirmation token
    await expect(
      backupRepo.executeConfirmedRestore({
        rawJson: snapshotBundle.jsonString,
        expectedSha256Hex: '0'.repeat(64),
        confirmationText: AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION
      })
    ).rejects.toMatchObject({ code: 'SQLITE_VALIDATION_FAILED' });
    expect(await siteRepo.listActiveSitesByYear(2026)).toHaveLength(2);

    // Valid dry-run + explicit CONFIRM RESTORE rolls state back to snapshot cleanly
    const dryRun = await backupRepo.dryRunValidateBackupJson(
      snapshotBundle.jsonString,
      snapshotBundle.sha256Hex
    );
    expect(dryRun.valid).toBe(true);
    expect(dryRun.checksumVerified).toBe(true);

    const restored = await backupRepo.executeConfirmedRestore({
      rawJson: snapshotBundle.jsonString,
      expectedSha256Hex: snapshotBundle.sha256Hex,
      confirmationText: AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION
    });
    expect(restored.restored).toBe(true);

    const sitesAfterRestore = await siteRepo.listActiveSitesByYear(2026);
    expect(sitesAfterRestore).toHaveLength(1);
    expect(sitesAfterRestore[0].id).toBe(siteA.id);
    expect(sitesAfterRestore[0].customerName).toBe('Original Customer A');
  });
});
