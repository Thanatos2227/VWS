// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import {
  BACKUP_SCHEMA_VERSION,
  buildBackupJsonArtifact,
  buildSelectedYearLocalCacheBackup,
  computeSha256Hex,
  exportCompleteDatabaseJson,
  serializeBackupValue
} from '../../src/services/backupExportService';
import { BackupScreen } from '../../src/components/backup/BackupScreen';
import { NodeSqliteDriver } from '../../src/db/nodeSqliteDriver';
import { applyMigrations } from '../../src/db/sqliteConnection';
import { SqliteAccountsRepository, SqliteBackupRepository, SqliteSiteRepository } from '../../src/repositories';
import * as fileDownloaderModule from '../../src/utils/fileDownloader';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Offline Backup Correctness, Manifest Integrity & Truthful UI', () => {
  it('exports complete offline SQLite JSON snapshot with verified SHA-256 and strips sensitive keys', async () => {
    const driver = new NodeSqliteDriver(':memory:');
    await driver.open();
    await applyMigrations(driver);

    const siteRepo = new SqliteSiteRepository(driver);
    const accRepo = new SqliteAccountsRepository(driver);
    await siteRepo.createSite({
      workDate: '2026-06-15',
      customerName: 'Ramesh',
      location: 'Perundurai',
      contactNumber: '9842100001',
      billNumber: '101',
      paymentMode: 'Cash',
      billValuePaise: 300000,
      discountPaise: 0,
      tanks: [{ tankType: 'OHT', length: 10, breadth: 8, height: 6 }]
    });
    await accRepo.saveDailyAccounts({
      entryDate: '2026-06-15',
      official: {
        refreshmentPaise: 1000,
        transportPaise: 500,
        sparesHOPaise: 0,
        staffAttendanceCount: 1,
        staffAttendanceExpensePaise: 28000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: []
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 0,
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 0,
        otherPaise: 0
      },
      auditReason: 'Initial entry'
    });
    await accRepo.saveDailyAccounts({
      entryDate: '2026-06-15',
      official: {
        refreshmentPaise: 1000,
        transportPaise: 1500,
        sparesHOPaise: 0,
        staffAttendanceCount: 1,
        staffAttendanceExpensePaise: 28000,
        staffSalaryMode: 'COMBINED',
        staffSalaryPaise: 0,
        salaryEntries: []
      },
      personal: {
        transportPaise: 0,
        refreshmentPaise: 0,
        groceriesVegMilkPaise: 0,
        lunchDinnerPaise: 0,
        otherPaise: 0
      },
      auditReason: 'Updated fuel'
    });

    const backupRepo = new SqliteBackupRepository(driver);
    const result = await exportCompleteDatabaseJson(backupRepo);

    expect(result.payload.meta.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(result.payload.meta.scope).toBe('COMPLETE_DATABASE');
    expect(result.payload.meta.calendarYear).toBeNull();
    expect(result.payload.manifest.preservesDocumentIds).toBe(true);
    expect(result.payload.manifest.preservesNestedPaths).toBe(true);
    expect(result.payload.manifest.credentialsExcluded).toBe(true);
    expect(result.payload.collections.sites).toHaveLength(1);
    expect(result.payload.collections.customers).toHaveLength(1);
    expect(result.payload.collections.accounts_daily).toHaveLength(1);
    expect(result.payload.collections.accounts_daily_audit_log).toHaveLength(1);

    const serializedWithSecrets = serializeBackupValue({
      businessName: 'Vetri Water Solutions',
      refreshToken: 'MUST_BE_STRIPPED',
      clientSecret: 'MUST_BE_STRIPPED'
    }) as Record<string, unknown>;
    expect(serializedWithSecrets).not.toHaveProperty('refreshToken');
    expect(serializedWithSecrets).not.toHaveProperty('clientSecret');

    const expectedBytes = new TextEncoder().encode(result.jsonString).byteLength;
    const expectedSha = await computeSha256Hex(result.jsonString);
    expect(result.fileSizeBytes).toBe(expectedBytes);
    expect(result.sha256Hex).toBe(expectedSha);

    await driver.close();
  });

  it('never labels a selected-year cache export as COMPLETE_DATABASE and handles empty collections safely', async () => {
    const emptyComplete = await buildBackupJsonArtifact({
      scope: 'COMPLETE_DATABASE',
      calendarYear: null,
      snapshotStartTimeUTC: '2026-12-02T10:00:00.000Z',
      snapshotEndTimeUTC: '2026-12-02T10:00:01.000Z',
      consistencyModel: 'TEST',
      collections: {
        sites: [],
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
    expect(emptyComplete.payload.manifest.totalDocuments).toBe(0);
    expect(emptyComplete.payload.meta.scope).toBe('COMPLETE_DATABASE');

    const partial = await buildSelectedYearLocalCacheBackup({
      selectedYear: 2026,
      sites: [],
      accounts: []
    });
    expect(partial.payload.meta.scope).toBe('SELECTED_YEAR_LOCAL_CACHE');
    expect(partial.payload.manifest.scope).toBe('SELECTED_YEAR_LOCAL_CACHE');
    expect(partial.payload.manifest.calendarYear).toBe(2026);
    expect(partial.fileName).toContain('VWS_Year_2026_Cache_Export_');
  });

  it('enforces large export document and byte-size safeguards and strips nested secrets', async () => {
    const clean = serializeBackupValue({
      nested: {
        password: 'strip',
        apiKey: 'strip',
        access_token: 'strip',
        customerName: 'Keep Me'
      }
    }) as { nested: Record<string, unknown> };
    expect(clean.nested).toEqual({ customerName: 'Keep Me' });

    await expect(
      buildBackupJsonArtifact(
        {
          scope: 'COMPLETE_DATABASE',
          calendarYear: null,
          snapshotStartTimeUTC: '2026-12-02T10:00:00.000Z',
          snapshotEndTimeUTC: '2026-12-02T10:00:01.000Z',
          consistencyModel: 'TEST',
          collections: {
            sites: [
              { id: '1', path: 'sites/1', data: {} },
              { id: '2', path: 'sites/2', data: {} }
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
        },
        { maxDocuments: 1 }
      )
    ).rejects.toThrow(/exceeds single-dump document safeguard/i);

    await expect(
      buildBackupJsonArtifact(
        {
          scope: 'COMPLETE_DATABASE',
          calendarYear: null,
          snapshotStartTimeUTC: '2026-12-02T10:00:00.000Z',
          snapshotEndTimeUTC: '2026-12-02T10:00:01.000Z',
          consistencyModel: 'TEST',
          collections: {
            sites: [{ id: '1', path: 'sites/1', data: { blob: 'x'.repeat(500) } }],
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
        },
        { maxPayloadBytes: 200 }
      )
    ).rejects.toThrow(/exceeds safe WebView limit/i);
  });

  it('displays offline BackupScreen statuses and surfaces download failures clearly', async () => {
    vi.spyOn(SqliteBackupRepository.prototype, 'exportCompleteDatabaseJson').mockRejectedValue(
      new Error('SQLite not initialized in unit test')
    );
    const saveSpy = vi
      .spyOn(fileDownloaderModule, 'saveFileToDevice')
      .mockResolvedValue({ success: false, error: 'Disk full' });

    render(<BackupScreen selectedYear={2026} sites={[]} accounts={[]} />);

    expect(screen.getByTestId('backup-status-badge')).toHaveTextContent('Offline Local Storage Active');
    expect(screen.getByText(/100% Local Offline SQLite Mode/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Export Complete JSON & SHA-256/i }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Disk full');
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);
  });

  it('displays truthful BackupScreen messages for native save, browser fallback, companion .sha256 failure, and share cancellation', async () => {
    vi.spyOn(SqliteBackupRepository.prototype, 'exportCompleteDatabaseJson').mockResolvedValue({
      jsonString: '{"meta":{"scope":"COMPLETE_DATABASE"},"manifest":{"totalRecords":0},"tables":{}}',
      sha256Hex: 'a'.repeat(64),
      fileName: 'VWS_Complete_Database_Dump.json',
      fileSizeBytes: 82,
      schemaVersion: '2.0.0',
      exportedAt: '2026-12-03T00:00:00.000Z',
      recordCounts: {}
    });

    const saveSpy = vi.spyOn(fileDownloaderModule, 'saveFileToDevice');

    saveSpy
      .mockResolvedValueOnce({
        success: true,
        saveMethod: 'NATIVE_FILESYSTEM',
        fallbackFromNative: false,
        path: 'file:///Documents/VWS_Backups/dump.json',
        shared: false,
        shareCancelled: true
      })
      .mockResolvedValueOnce({
        success: true,
        saveMethod: 'NATIVE_FILESYSTEM',
        fallbackFromNative: false,
        path: 'file:///Documents/VWS_Backups/dump.json.sha256'
      });

    render(<BackupScreen selectedYear={2026} sites={[]} accounts={[]} />);
    fireEvent.click(screen.getByRole('button', { name: /Export Complete JSON & SHA-256/i }));
    await waitFor(() => {
      expect(screen.getByTestId('backup-save-outcome')).toHaveTextContent(/saved natively to Android Documents/i);
    });
    expect(screen.getByTestId('backup-save-outcome')).toHaveTextContent(/share sheet was cancelled/i);
    expect(screen.getByTestId('backup-status-badge')).toHaveTextContent('Local Backup & SHA-256 Verified');

    saveSpy.mockReset();
    saveSpy
      .mockResolvedValueOnce({
        success: true,
        saveMethod: 'BROWSER_DOWNLOAD',
        fallbackFromNative: true,
        nativeError: 'Storage denied'
      })
      .mockResolvedValueOnce({
        success: false,
        saveMethod: 'NONE',
        error: 'Checksum file write failed'
      });

    fireEvent.click(screen.getByRole('button', { name: /Export Complete JSON & SHA-256/i }));
    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/browser download fallback/i);
    });
    expect(screen.getByRole('status')).toHaveTextContent(/companion checksum file/i);
    expect(screen.getByRole('status')).toHaveTextContent(/Checksum file write failed/i);
  });
});
