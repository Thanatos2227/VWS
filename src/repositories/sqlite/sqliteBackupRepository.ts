import { getActiveSqliteDriver } from '../../db/sqliteConnection';
import { CURRENT_SQLITE_SCHEMA_VERSION, getAppliedSchemaVersion } from '../../db/migrations';
import { SqliteDatabaseError, type SqliteDriver, type SqliteParam, type SqliteTransactionContext } from '../../db/types';
import {
  computeCanonicalTablesSha256Sync,
  OFFLINE_BACKUP_SCHEMA_VERSION,
  sanitizeSqliteRowForBackup,
  validateAndMigrateBackupPayload
} from '../../utils/backupValidation';
import { CANONICALIZATION_VERSION } from '../../utils/canonicalJson';
import { computeSha256Hex } from '../../utils/sha256';
import type {
  BackupRepository,
  BackupRestoreExecutionSummary,
  EmergencyPreRestoreBackup,
  LocalBackupBundleResult,
  LocalBackupMetadataSummary,
  RestoreDryRunSummary
} from '../interfaces';

export { OFFLINE_BACKUP_SCHEMA_VERSION };
export const AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION = 'CONFIRM RESTORE' as const;

const REQUIRED_BACKUP_TABLES = [
  'app_settings',
  'app_counters',
  'customers',
  'sites',
  'site_versions',
  'accounts_daily',
  'accounts_audit_log',
  'invoices',
  'invoice_payments',
  'site_pending_payments',
  'invoice_number_locks',
  'service_reminders',
  'business_branding',
  'deleted_records',
  'backup_metadata'
] as const;

const EXPORTED_TABLES = [
  ...REQUIRED_BACKUP_TABLES,
  'site_pending_payments',
  'custom_reminders',
  'next_due_reminder_states',
  'staff_members',
  'staff_daily_attendance'
] as const;

const DELETE_ORDER = [
  'backup_metadata',
  'deleted_records',
  'custom_reminders',
  'next_due_reminder_states',
  'service_reminders',
  'site_pending_payments',
  'invoice_payments',
  'invoice_number_locks',
  'invoices',
  'staff_daily_attendance',
  'staff_members',
  'accounts_audit_log',
  'accounts_daily',
  'site_versions',
  'sites',
  'customers',
  'business_branding',
  'app_counters',
  'app_settings'
] as const;

const INSERT_ORDER = [
  'app_settings',
  'app_counters',
  'business_branding',
  'customers',
  'sites',
  'site_versions',
  'accounts_daily',
  'staff_members',
  'staff_daily_attendance',
  'accounts_audit_log',
  'invoices',
  'invoice_payments',
  'site_pending_payments',
  'invoice_number_locks',
  'service_reminders',
  'next_due_reminder_states',
  'custom_reminders',
  'deleted_records',
  'backup_metadata'
] as const;

const TABLE_COLUMNS: Record<(typeof INSERT_ORDER)[number], readonly string[]> = {
  app_settings: ['key', 'value_json', 'updated_at'],
  app_counters: ['counter_name', 'current_value', 'updated_at'],
  business_branding: [
    'id',
    'business_name',
    'brand_tagline',
    'franchise_label',
    'service_areas',
    'phone_number',
    'services_list_json',
    'thank_you_message',
    'authorized_signatory_label',
    'logo_data_url',
    'signature_data_url',
    'updated_at'
  ],
  customers: [
    'customer_id',
    'sequence_number',
    'customer_prefix',
    'customer_name',
    'primary_location',
    'contact_number',
    'normalized_phone',
    'normalized_name',
    'is_deleted',
    'created_at',
    'updated_at'
  ],
  sites: [
    'site_id',
    'sequence_number',
    'customer_id',
    'original_service_date',
    'latest_version_id',
    'latest_version_number',
    'is_deleted',
    'deleted_at',
    'expires_for_purge_at',
    'created_at',
    'updated_at'
  ],
  site_versions: [
    'version_id',
    'site_id',
    'version',
    'previous_version_id',
    'work_date',
    'calendar_year',
    'customer_prefix',
    'customer_name',
    'location',
    'contact_number',
    'google_location',
    'bill_number',
    'payment_mode',
    'total_tanks',
    'tanks_json',
    'bill_value_paise',
    'discount_paise',
    'extra_charges_json',
    'extra_charges_paise',
    'final_value_paise',
    'initial_paid_paise',
    'next_due_cycle',
    'status',
    'is_latest_valid_version',
    'correction_reason',
    'created_at',
    'updated_at'
  ],
  accounts_daily: [
    'entry_date',
    'calendar_year',
    'official_refreshment_paise',
    'official_transport_paise',
    'official_spares_ho_paise',
    'official_custom_entries_json',
    'official_custom_total_paise',
    'staff_attendance_count',
    'staff_attendance_expense_paise',
    'staff_salary_mode',
    'staff_salary_paise',
    'salary_entries_json',
    'official_notes',
    'total_official_paise',
    'personal_transport_paise',
    'personal_refreshment_paise',
    'personal_groceries_veg_milk_paise',
    'personal_lunch_dinner_paise',
    'personal_other_paise',
    'personal_custom_entries_json',
    'personal_custom_total_paise',
    'personal_notes',
    'total_personal_paise',
    'daily_grand_total_paise',
    'revisions_count',
    'is_deleted',
    'created_at',
    'updated_at'
  ],
  staff_members: [
    'staff_id',
    'staff_name',
    'normalized_name',
    'staff_type',
    'is_active',
    'created_at',
    'updated_at'
  ],
  staff_daily_attendance: [
    'attendance_id',
    'entry_date',
    'staff_id',
    'staff_name_snapshot',
    'staff_type',
    'attendance_status',
    'normalized_name',
    'created_at',
    'updated_at'
  ],
  accounts_audit_log: [
    'revision_id',
    'entry_date',
    'revision_number',
    'previous_totals_json',
    'new_totals_json',
    'reason',
    'created_at'
  ],
  invoices: [
    'invoice_id',
    'invoice_number',
    'site_id',
    'site_version_id',
    'customer_id',
    'site_year',
    'invoice_date',
    'invoice_date_time_iso',
    'customer_prefix',
    'customer_name',
    'customer_location',
    'customer_contact',
    'payment_mode',
    'items_json',
    'subtotal_paise',
    'discount_paise',
    'extra_charges_json',
    'extra_charges_paise',
    'total_paise',
    'paid_paise',
    'due_paise',
    'branding_snapshot_json',
    'is_deleted',
    'created_at',
    'updated_at'
  ],
  invoice_payments: [
    'payment_id',
    'invoice_id',
    'site_id',
    'customer_id',
    'payment_date',
    'payment_mode',
    'amount_paise',
    'notes',
    'idempotency_key',
    'is_deleted',
    'created_at',
    'updated_at'
  ],
  site_pending_payments: [
    'payment_id',
    'site_id',
    'customer_id',
    'payment_date',
    'payment_mode',
    'amount_paise',
    'notes',
    'idempotency_key',
    'is_deleted',
    'created_at',
    'updated_at'
  ],
  invoice_number_locks: [
    'lock_id',
    'invoice_number_normalized',
    'invoice_number',
    'invoice_id',
    'site_id',
    'created_at'
  ],
  service_reminders: [
    'reminder_id',
    'site_id',
    'anniversary_year',
    'anniversary_month',
    'anniversary_number',
    'original_service_date',
    'due_date',
    'is_read',
    'read_at',
    'popup_dismissed',
    'popup_dismissed_at',
    'updated_at'
  ],
  custom_reminders: [
    'reminder_id',
    'customer_id',
    'site_id',
    'title',
    'customer_name',
    'contact_number',
    'location',
    'due_date',
    'notes',
    'status',
    'completed_at',
    'created_at',
    'updated_at'
  ],
  next_due_reminder_states: [
    'due_event_key',
    'customer_id',
    'site_id',
    'service_cycle',
    'last_service_date',
    'next_due_date',
    'reminder_status',
    'reminder_sent_at',
    'notes',
    'updated_at'
  ],
  deleted_records: [
    'delete_id',
    'entity_type',
    'entity_id',
    'deleted_at',
    'expires_for_purge_at',
    'restored_at',
    'purged_at',
    'snapshot_json'
  ],
  backup_metadata: [
    'backup_id',
    'backup_type',
    'schema_version',
    'scope',
    'sha256_checksum',
    'file_name',
    'file_size_bytes',
    'record_counts_json',
    'status',
    'created_at'
  ]
};

interface BackupMetaRow {
  backup_id: string;
  backup_type: string;
  schema_version: string;
  scope: 'COMPLETE_DATABASE' | 'SELECTED_YEAR_LOCAL_CACHE';
  sha256_checksum: string;
  file_name: string;
  file_size_bytes: number;
  record_counts_json: string;
  status: string;
  created_at: string;
}

function toSqliteParam(val: unknown): SqliteParam {
  if (val === undefined || val === null) return null;
  if (typeof val === 'string' || typeof val === 'number') return val;
  if (typeof val === 'boolean') return val ? 1 : 0;
  return JSON.stringify(val);
}

export class SqliteBackupRepository implements BackupRepository {
  private readonly getDriverFn: () => SqliteDriver;

  constructor(driverOverride?: SqliteDriver) {
    this.getDriverFn = driverOverride ? () => driverOverride : getActiveSqliteDriver;
  }

  private async readSnapshotBundle(tx: SqliteTransactionContext): Promise<{
    tablesSnapshot: Record<string, Record<string, unknown>[]>;
    recordCounts: Record<string, number>;
    sqliteSchemaVersion: number;
  }> {
    const tablesSnapshot: Record<string, Record<string, unknown>[]> = {};
    const recordCounts: Record<string, number> = {};
    const sqliteSchemaVersion = await getAppliedSchemaVersion(tx);

    const orderClauses: Partial<Record<(typeof EXPORTED_TABLES)[number], string>> = {
      app_settings: 'ORDER BY key ASC',
      app_counters: 'ORDER BY counter_name ASC',
      business_branding: 'ORDER BY id ASC',
      customers: 'ORDER BY customer_id ASC',
      sites: 'ORDER BY site_id ASC',
      site_versions: 'ORDER BY site_id ASC, version ASC',
      accounts_daily: 'ORDER BY entry_date ASC',
      staff_members: 'ORDER BY staff_id ASC',
      staff_daily_attendance: 'ORDER BY entry_date ASC, attendance_id ASC',
      accounts_audit_log: 'ORDER BY entry_date ASC, revision_number ASC',
      invoices: 'ORDER BY invoice_id ASC',
      invoice_number_locks: 'ORDER BY lock_id ASC',
      service_reminders: 'ORDER BY reminder_id ASC',
      custom_reminders: 'ORDER BY reminder_id ASC',
      deleted_records: 'ORDER BY delete_id ASC',
      backup_metadata: 'ORDER BY created_at ASC, backup_id ASC'
    };

    for (const tableName of EXPORTED_TABLES) {
      const orderSql = orderClauses[tableName] ? ` ${orderClauses[tableName]}` : '';
      const rawRows = await tx.query<Record<string, unknown>>(`SELECT * FROM ${tableName}${orderSql};`);
      const sanitizedRows = rawRows
        .map((row) => sanitizeSqliteRowForBackup(tableName, row))
        .filter((row): row is Record<string, unknown> => row !== null);
      tablesSnapshot[tableName] = sanitizedRows;
      recordCounts[tableName] = sanitizedRows.length;
    }

    return { tablesSnapshot, recordCounts, sqliteSchemaVersion };
  }

  private async queryExistingTableCounts(): Promise<Record<string, number>> {
    const driver = this.getDriverFn();
    const counts: Record<string, number> = {};
    for (const tableName of EXPORTED_TABLES) {
      const rows = await driver.query<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${tableName};`);
      counts[tableName] = Number(rows[0]?.cnt ?? 0);
    }
    return counts;
  }

  async exportCompleteDatabaseJson(): Promise<LocalBackupBundleResult> {
    const driver = this.getDriverFn();
    const exportedAt = new Date().toISOString();

    let snapshot!: {
      tablesSnapshot: Record<string, Record<string, unknown>[]>;
      recordCounts: Record<string, number>;
      sqliteSchemaVersion: number;
    };

    await driver.transaction(async (tx) => {
      snapshot = await this.readSnapshotBundle(tx);
    });

    const { tablesSnapshot, recordCounts, sqliteSchemaVersion } = snapshot;
    const tablesSha256 = await computeSha256Hex(JSON.stringify(tablesSnapshot));
    const canonicalTablesSha256 = computeCanonicalTablesSha256Sync(tablesSnapshot);

    const payload = {
      meta: {
        application: 'Vetri Water Solutions',
        engine: 'SQLITE_OFFLINE',
        backupType: 'COMPLETE_SQLITE_JSON_DUMP',
        schemaVersion: OFFLINE_BACKUP_SCHEMA_VERSION,
        sqliteSchemaVersion,
        scope: 'COMPLETE_DATABASE' as const,
        credentialsExcluded: true,
        exportedAt,
        requiredMigrationMetadata: {
          sqliteSchemaVersion,
          minimumSupportedBackupVersion: '1.0.0',
          canonicalizationVersion: CANONICALIZATION_VERSION
        }
      },
      manifest: {
        schemaVersion: OFFLINE_BACKUP_SCHEMA_VERSION,
        sqliteSchemaVersion,
        scope: 'COMPLETE_DATABASE' as const,
        exportedAt,
        recordCounts,
        totalRecords: Object.values(recordCounts).reduce((a, b) => a + b, 0),
        tablesSha256,
        canonicalTablesSha256,
        canonicalizationVersion: CANONICALIZATION_VERSION
      },
      tables: tablesSnapshot
    };

    const jsonString = JSON.stringify(payload, null, 2);
    const sha256Hex = await computeSha256Hex(jsonString);
    const fileSizeBytes = new TextEncoder().encode(jsonString).byteLength;
    const timestampSlug = exportedAt.replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `VWS_Offline_Backup_${timestampSlug}.json`;
    const backupId = `bkp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    await driver.run(
      `INSERT INTO backup_metadata (
        backup_id, backup_type, schema_version, scope, sha256_checksum,
        file_name, file_size_bytes, record_counts_json, status, created_at
      ) VALUES (?, ?, ?, 'COMPLETE_DATABASE', ?, ?, ?, ?, 'LOCAL_EXPORT', ?);`,
      [
        backupId,
        'COMPLETE_SQLITE_JSON_DUMP',
        OFFLINE_BACKUP_SCHEMA_VERSION,
        sha256Hex,
        fileName,
        fileSizeBytes,
        JSON.stringify(recordCounts),
        exportedAt
      ]
    );

    return {
      jsonString,
      sha256Hex,
      canonicalTablesSha256,
      fileName,
      fileSizeBytes,
      schemaVersion: OFFLINE_BACKUP_SCHEMA_VERSION,
      sqliteSchemaVersion,
      exportedAt,
      recordCounts
    };
  }

  async listRecentBackups(limitCount: number = 10): Promise<LocalBackupMetadataSummary[]> {
    const driver = this.getDriverFn();
    const safeLimit = Math.max(1, Math.min(50, Math.floor(limitCount)));
    const rows = await driver.query<BackupMetaRow>(
      'SELECT * FROM backup_metadata ORDER BY created_at DESC LIMIT ?;',
      [safeLimit]
    );
    return rows.map((r) => ({
      backupId: r.backup_id,
      backupType: r.backup_type,
      schemaVersion: r.schema_version,
      scope: r.scope,
      sha256Checksum: r.sha256_checksum,
      fileName: r.file_name,
      fileSizeBytes: r.file_size_bytes,
      recordCounts: JSON.parse(r.record_counts_json) as Record<string, number>,
      status: r.status,
      createdAt: r.created_at
    }));
  }

  /**
   * Read-only integrity verification and restore dry-run validation (never mutates SQLite).
   */
  async dryRunValidateBackupJson(rawJson: string, expectedSha256Hex?: string): Promise<RestoreDryRunSummary> {
    const validated = await validateAndMigrateBackupPayload(rawJson, expectedSha256Hex);
    let existingRecordCounts: Record<string, number> | undefined;
    try {
      existingRecordCounts = await this.queryExistingTableCounts();
    } catch {
      // Driver may not be queried if uninitialized; keep undefined safely
    }

    return {
      valid: validated.valid,
      schemaVersion: validated.schemaVersion,
      scope: validated.scope,
      checksumVerified: validated.checksumVerified,
      canonicalChecksumVerified: validated.canonicalChecksumVerified,
      actualFileSha256: validated.actualFileSha256,
      sqliteSchemaVersion: validated.sqliteSchemaVersion,
      migratedFromVersion: validated.migratedFromVersion,
      recordCounts: validated.recordCounts,
      existingRecordCounts,
      recordsToReplace: existingRecordCounts,
      unsupportedData: validated.unsupportedData,
      validationErrors: validated.validationErrors,
      warnings: validated.warnings
    };
  }

  private async buildEmergencySnapshot(): Promise<EmergencyPreRestoreBackup | undefined> {
    try {
      const driver = this.getDriverFn();
      const exportedAt = new Date().toISOString();
      let snapshot!: {
        tablesSnapshot: Record<string, Record<string, unknown>[]>;
        recordCounts: Record<string, number>;
        sqliteSchemaVersion: number;
      };
      await driver.transaction(async (tx) => {
        snapshot = await this.readSnapshotBundle(tx);
      });
      const totalRecords = Object.values(snapshot.recordCounts).reduce((a, b) => a + b, 0);
      const tablesSha256 = await computeSha256Hex(JSON.stringify(snapshot.tablesSnapshot));
      const canonicalTablesSha256 = computeCanonicalTablesSha256Sync(snapshot.tablesSnapshot);
      const payload = {
        meta: {
          application: 'Vetri Water Solutions',
          engine: 'SQLITE_OFFLINE',
          backupType: 'EMERGENCY_PRE_RESTORE_SNAPSHOT',
          schemaVersion: OFFLINE_BACKUP_SCHEMA_VERSION,
          sqliteSchemaVersion: snapshot.sqliteSchemaVersion,
          scope: 'COMPLETE_DATABASE' as const,
          credentialsExcluded: true,
          exportedAt
        },
        manifest: {
          schemaVersion: OFFLINE_BACKUP_SCHEMA_VERSION,
          sqliteSchemaVersion: snapshot.sqliteSchemaVersion,
          scope: 'COMPLETE_DATABASE' as const,
          exportedAt,
          recordCounts: snapshot.recordCounts,
          totalRecords,
          tablesSha256,
          canonicalTablesSha256
        },
        tables: snapshot.tablesSnapshot
      };
      const jsonString = JSON.stringify(payload, null, 2);
      const sha256Hex = await computeSha256Hex(jsonString);
      const fileSizeBytes = new TextEncoder().encode(jsonString).byteLength;
      const slug = exportedAt.replace(/[:.]/g, '-').slice(0, 19);
      return {
        fileName: `VWS_PreRestore_Emergency_${slug}.json`,
        jsonString,
        sha256Hex,
        fileSizeBytes,
        totalRecords
      };
    } catch {
      return undefined;
    }
  }

  /**
   * Executes an explicit confirmed restore inside an atomic SQLite transaction.
   * Never silently overwrites data: rejects unless `confirmationText === "CONFIRM RESTORE"`
   * and full validation succeeds. Captures a pre-restore emergency snapshot and verifies
   * SQLite foreign keys and row counts before committing.
   */
  async executeConfirmedRestore(options: {
    rawJson: string;
    expectedSha256Hex?: string;
    confirmationText: string;
  }): Promise<BackupRestoreExecutionSummary> {
    if (String(options.confirmationText || '').trim() !== AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Restore cancelled: type "${AUTHORIZED_OFFLINE_RESTORE_CONFIRMATION}" explicitly to overwrite local records.`
      );
    }

    const validated = await validateAndMigrateBackupPayload(options.rawJson, options.expectedSha256Hex);
    if (!validated.valid || !validated.normalizedTables) {
      const reasons = validated.validationErrors.join(' ');
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        `Backup validation failed; no local records were altered. ${reasons}`.trim()
      );
    }
    if (options.expectedSha256Hex?.trim() && !validated.checksumVerified) {
      throw new SqliteDatabaseError(
        'SQLITE_VALIDATION_FAILED',
        'Backup SHA-256 checksum verification failed; restore aborted.'
      );
    }

    const emergencyBackup = await this.buildEmergencySnapshot();
    const tablesToRestore = validated.normalizedTables;
    const sqliteSchemaVersion = Math.min(
      CURRENT_SQLITE_SCHEMA_VERSION,
      Math.max(1, validated.sqliteSchemaVersion || CURRENT_SQLITE_SCHEMA_VERSION)
    );

    const driver = this.getDriverFn();
    const restoredAt = new Date().toISOString();
    const restoredSha = validated.actualFileSha256 || (await computeSha256Hex(options.rawJson));
    const fileSizeBytes = new TextEncoder().encode(options.rawJson).byteLength;
    const restoredCounts: Record<string, number> = {};

    await driver.transaction(async (tx) => {
      await tx.execute('PRAGMA defer_foreign_keys = ON;');

      for (const tableName of DELETE_ORDER) {
        await tx.run(`DELETE FROM ${tableName};`);
      }

      for (const tableName of INSERT_ORDER) {
        const rows = Array.isArray(tablesToRestore[tableName]) ? tablesToRestore[tableName] : [];
        const allowedCols = TABLE_COLUMNS[tableName];
        const colList = allowedCols.join(', ');
        const placeholders = allowedCols.map(() => '?').join(', ');
        const sql = `INSERT INTO ${tableName} (${colList}) VALUES (${placeholders});`;

        const sortedRows =
          tableName === 'site_versions'
            ? [...rows].sort((a, b) => Number(a.version || 0) - Number(b.version || 0))
            : rows;

        for (const row of sortedRows) {
          if (!row || typeof row !== 'object') {
            throw new SqliteDatabaseError(
              'SQLITE_VALIDATION_FAILED',
              `Malformed row object inside table "${tableName}".`
            );
          }
          const values = allowedCols.map((col) => {
            if (col === 'customer_prefix' && row[col] === undefined) {
              return '';
            }
            if (col === 'next_due_cycle' && (row[col] === undefined || row[col] === '')) {
              return null;
            }
            if (col === 'extra_charges_json' && row[col] === undefined) {
              return '[]';
            }
            if (col === 'extra_charges_paise' && row[col] === undefined) {
              return 0;
            }
            if (col === 'initial_paid_paise' && row[col] === undefined) {
              return null;
            }
            if (tableName === 'accounts_daily' && row[col] === undefined) {
              if (col === 'official_custom_entries_json' || col === 'personal_custom_entries_json') {
                return '[]';
              }
              if (col === 'official_custom_total_paise' || col === 'personal_custom_total_paise') {
                return 0;
              }
            }
            return toSqliteParam(row[col]);
          });
          await tx.run(sql, values);
        }
        restoredCounts[tableName] = sortedRows.length;
      }

      // Post-restore structural & foreign-key integrity check before committing
      const fkViolations = await tx.query<Record<string, unknown>>('PRAGMA foreign_key_check;');
      if (fkViolations.length > 0) {
        throw new SqliteDatabaseError(
          'SQLITE_CONSTRAINT',
          `Post-restore foreign-key integrity check failed with ${fkViolations.length} violation(s); transaction rolled back.`
        );
      }

      for (const tableName of INSERT_ORDER) {
        const countRows = await tx.query<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${tableName};`);
        const actualCount = Number(countRows[0]?.cnt ?? 0);
        if (actualCount !== restoredCounts[tableName]) {
          throw new SqliteDatabaseError(
            'SQLITE_CONSTRAINT',
            `Post-restore verification mismatch on "${tableName}" (expected ${restoredCounts[tableName]}, got ${actualCount}).`
          );
        }
      }

      const auditId = `rst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      await tx.run(
        `INSERT INTO backup_metadata (
          backup_id, backup_type, schema_version, scope, sha256_checksum,
          file_name, file_size_bytes, record_counts_json, status, created_at
        ) VALUES (?, 'RESTORE_COMPLETED', ?, 'COMPLETE_DATABASE', ?, 'local-restore.json', ?, ?, 'RESTORED', ?);`,
        [
          auditId,
          OFFLINE_BACKUP_SCHEMA_VERSION,
          restoredSha,
          fileSizeBytes,
          JSON.stringify(restoredCounts),
          restoredAt
        ]
      );
    });

    return {
      restored: true,
      schemaVersion: validated.schemaVersion,
      sqliteSchemaVersion,
      migratedFromVersion: validated.migratedFromVersion,
      checksumVerified: validated.checksumVerified,
      restoredCounts,
      restoredAt,
      emergencyBackup
    };
  }
}
