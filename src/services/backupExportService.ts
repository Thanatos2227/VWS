import { SqliteBackupRepository } from '../repositories';
import {
  BackupExportScope,
  DailyAccountsRecord,
  SiteRecord
} from '../types/database';
import {
  computeCanonicalTablesSha256Sync,
  sanitizeBackupValue
} from '../utils/backupValidation';
import { computeSha256Hex } from '../utils/sha256';

export { computeSha256Hex, computeCanonicalTablesSha256Sync };

export const BACKUP_SCHEMA_VERSION = '2.0.0';
export const DEFAULT_MAX_EXPORT_DOCS = 25000;
export const DEFAULT_MAX_EXPORT_BYTES = 25 * 1024 * 1024; // 25 MiB WebView safety limit

export interface ExportedDocumentEnvelope {
  id: string;
  path: string;
  parentId?: string;
  data: Record<string, unknown>;
}

export interface DatabaseBackupManifest {
  application: 'Vetri Water Solutions';
  backupType: 'TYPE_2_DATABASE_JSON_DUMP';
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  scope: BackupExportScope;
  calendarYear: number | null;
  exportedAt: string;
  snapshotStartTimeUTC: string;
  snapshotEndTimeUTC: string;
  consistencyModel: string;
  preservesDocumentIds: true;
  preservesNestedPaths: true;
  credentialsExcluded: true;
  excludedCollections: string[];
  exclusionReason: string;
  collectionsIncluded: string[];
  docCounts: {
    sites: number;
    customers: number;
    accounts_daily: number;
    accounts_daily_audit_log: number;
    invoices: number;
    system_state: number;
    service_reminders: number;
    system_counters: number;
    system_tasks: number;
    backups_metadata: number;
  };
  totalDocuments: number;
  collectionsSha256: string;
}

export interface DatabaseJsonBackupPayload {
  meta: {
    application: 'Vetri Water Solutions';
    backupType: 'TYPE_2_DATABASE_JSON_DUMP';
    schemaVersion: typeof BACKUP_SCHEMA_VERSION;
    scope: BackupExportScope;
    calendarYear: number | null;
    exportedAt: string;
    retentionPolicy: string;
  };
  manifest: DatabaseBackupManifest;
  collections: {
    sites: ExportedDocumentEnvelope[];
    customers: ExportedDocumentEnvelope[];
    accounts_daily: ExportedDocumentEnvelope[];
    accounts_daily_audit_log: ExportedDocumentEnvelope[];
    invoices: ExportedDocumentEnvelope[];
    system_state: ExportedDocumentEnvelope[];
    service_reminders: ExportedDocumentEnvelope[];
    system_counters: ExportedDocumentEnvelope[];
    system_tasks: ExportedDocumentEnvelope[];
    backups_metadata: ExportedDocumentEnvelope[];
  };
}

export interface BuiltJsonBackupResult {
  payload: DatabaseJsonBackupPayload;
  jsonString: string;
  fileSizeBytes: number;
  sha256Hex: string;
  fileName: string;
}

/**
 * Recursively serializes record values (timestamp objects, Dates, Maps, arrays)
 * while stripping any accidental secret or credential keys.
 */
export function serializeBackupValue(val: unknown): unknown {
  return sanitizeBackupValue(val);
}

export interface BackupCollectionBundle {
  scope: BackupExportScope;
  calendarYear: number | null;
  snapshotStartTimeUTC: string;
  snapshotEndTimeUTC: string;
  consistencyModel: string;
  collections: DatabaseJsonBackupPayload['collections'];
}

export async function buildBackupJsonArtifact(
  bundle: BackupCollectionBundle,
  options?: { maxDocuments?: number; maxPayloadBytes?: number }
): Promise<BuiltJsonBackupResult> {
  const maxDocs = options?.maxDocuments ?? DEFAULT_MAX_EXPORT_DOCS;
  const maxBytes = options?.maxPayloadBytes ?? DEFAULT_MAX_EXPORT_BYTES;

  const docCounts = {
    sites: bundle.collections.sites.length,
    customers: bundle.collections.customers.length,
    accounts_daily: bundle.collections.accounts_daily.length,
    accounts_daily_audit_log: bundle.collections.accounts_daily_audit_log.length,
    invoices: bundle.collections.invoices.length,
    system_state: bundle.collections.system_state.length,
    service_reminders: bundle.collections.service_reminders.length,
    system_counters: bundle.collections.system_counters.length,
    system_tasks: bundle.collections.system_tasks.length,
    backups_metadata: bundle.collections.backups_metadata.length
  };

  const totalDocuments = Object.values(docCounts).reduce((sum, count) => sum + count, 0);
  if (totalDocuments > maxDocs) {
    throw new Error(
      `Export exceeds single-dump document safeguard (${totalDocuments} > ${maxDocs} documents). Split export before saving.`
    );
  }

  const collectionsSha256 = await computeSha256Hex(JSON.stringify(bundle.collections));
  const exportedAt = bundle.snapshotEndTimeUTC;

  const payload: DatabaseJsonBackupPayload = {
    meta: {
      application: 'Vetri Water Solutions',
      backupType: 'TYPE_2_DATABASE_JSON_DUMP',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      scope: bundle.scope,
      calendarYear: bundle.calendarYear,
      exportedAt,
      retentionPolicy: 'LOCAL_FILE_RETENTION_OWNER_MANAGED'
    },
    manifest: {
      application: 'Vetri Water Solutions',
      backupType: 'TYPE_2_DATABASE_JSON_DUMP',
      schemaVersion: BACKUP_SCHEMA_VERSION,
      scope: bundle.scope,
      calendarYear: bundle.calendarYear,
      exportedAt,
      snapshotStartTimeUTC: bundle.snapshotStartTimeUTC,
      snapshotEndTimeUTC: bundle.snapshotEndTimeUTC,
      consistencyModel: bundle.consistencyModel,
      preservesDocumentIds: true,
      preservesNestedPaths: true,
      credentialsExcluded: true,
      excludedCollections: ['committed_operations', 'system_locks'],
      exclusionReason:
        'Transient operational lock tables are excluded to preserve portable clean database snapshots.',
      collectionsIncluded: Object.keys(bundle.collections),
      docCounts,
      totalDocuments,
      collectionsSha256
    },
    collections: bundle.collections
  };

  const jsonString = JSON.stringify(payload, null, 2);
  const fileSizeBytes = new TextEncoder().encode(jsonString).byteLength;
  if (fileSizeBytes > maxBytes) {
    throw new Error(
      `Export size (${(fileSizeBytes / (1024 * 1024)).toFixed(2)} MB) exceeds safe WebView limit (${(
        maxBytes /
        (1024 * 1024)
      ).toFixed(0)} MB).`
    );
  }

  const sha256Hex = await computeSha256Hex(jsonString);
  const timestampSlug = exportedAt.replace(/[:.]/g, '-').slice(0, 19);
  const fileName =
    bundle.scope === 'COMPLETE_DATABASE'
      ? `VWS_Complete_Database_Dump_${timestampSlug}.json`
      : `VWS_Year_${bundle.calendarYear}_Cache_Export_${timestampSlug}.json`;

  return {
    payload,
    jsonString,
    fileSizeBytes,
    sha256Hex,
    fileName
  };
}

/**
 * Exports a complete offline SQLite JSON database snapshot and adapts its metadata
 * into a BuiltJsonBackupResult with verified SHA-256 checksum.
 */
export async function exportCompleteDatabaseJson(
  backupRepo: SqliteBackupRepository = new SqliteBackupRepository()
): Promise<BuiltJsonBackupResult> {
  const sqliteBundle = await backupRepo.exportCompleteDatabaseJson();
  const parsed = JSON.parse(sqliteBundle.jsonString) as {
    tables?: Record<string, Record<string, unknown>[]>;
    manifest?: { totalRecords?: number };
  };
  const tables = parsed.tables || {};

  const toEnvelopes = (
    tableName: string,
    idField: string,
    parentIdField?: string
  ): ExportedDocumentEnvelope[] =>
    (tables[tableName] || []).map((row, idx) => {
      const id = String(row[idField] ?? `${tableName}_${idx + 1}`);
      return {
        id,
        path: `${tableName}/${id}`,
        ...(parentIdField && row[parentIdField] ? { parentId: String(row[parentIdField]) } : {}),
        data: serializeBackupValue(row) as Record<string, unknown>
      };
    });

  const siteEnvelopes = toEnvelopes('sites', 'site_id');
  const customerEnvelopes = toEnvelopes('customers', 'customer_id');
  const accountsEnvelopes = toEnvelopes('accounts_daily', 'entry_date');
  const auditEnvelopes = toEnvelopes('accounts_audit_log', 'revision_id', 'entry_date');
  const invoiceEnvelopes = toEnvelopes('invoices', 'invoice_id');
  const stateEnvelopes = toEnvelopes('business_branding', 'id');
  const reminderEnvelopes = toEnvelopes('service_reminders', 'reminder_id');
  const counterEnvelopes = toEnvelopes('app_counters', 'counter_name');
  const metaEnvelopes = toEnvelopes('backup_metadata', 'backup_id');

  const collections: DatabaseJsonBackupPayload['collections'] = {
    sites: siteEnvelopes,
    customers: customerEnvelopes,
    accounts_daily: accountsEnvelopes,
    accounts_daily_audit_log: auditEnvelopes,
    invoices: invoiceEnvelopes,
    system_state: stateEnvelopes,
    service_reminders: reminderEnvelopes,
    system_counters: counterEnvelopes,
    system_tasks: [],
    backups_metadata: metaEnvelopes
  };

  const docCounts = {
    sites: siteEnvelopes.length,
    customers: customerEnvelopes.length,
    accounts_daily: accountsEnvelopes.length,
    accounts_daily_audit_log: auditEnvelopes.length,
    invoices: invoiceEnvelopes.length,
    system_state: stateEnvelopes.length,
    service_reminders: reminderEnvelopes.length,
    system_counters: counterEnvelopes.length,
    system_tasks: 0,
    backups_metadata: metaEnvelopes.length
  };
  const totalDocuments =
    parsed.manifest?.totalRecords ?? Object.values(sqliteBundle.recordCounts).reduce((a, b) => a + b, 0);

  return {
    payload: {
      meta: {
        application: 'Vetri Water Solutions',
        backupType: 'TYPE_2_DATABASE_JSON_DUMP',
        schemaVersion: BACKUP_SCHEMA_VERSION,
        scope: 'COMPLETE_DATABASE',
        calendarYear: null,
        exportedAt: sqliteBundle.exportedAt,
        retentionPolicy: 'LOCAL_FILE_RETENTION_OWNER_MANAGED'
      },
      manifest: {
        application: 'Vetri Water Solutions',
        backupType: 'TYPE_2_DATABASE_JSON_DUMP',
        schemaVersion: BACKUP_SCHEMA_VERSION,
        scope: 'COMPLETE_DATABASE',
        calendarYear: null,
        exportedAt: sqliteBundle.exportedAt,
        snapshotStartTimeUTC: sqliteBundle.exportedAt,
        snapshotEndTimeUTC: sqliteBundle.exportedAt,
        consistencyModel: 'SQLITE_TRANSACTION_SNAPSHOT',
        preservesDocumentIds: true,
        preservesNestedPaths: true,
        credentialsExcluded: true,
        excludedCollections: [],
        exclusionReason: 'All local SQLite tables exported directly without credentials.',
        collectionsIncluded: Object.keys(tables),
        docCounts,
        totalDocuments,
        collectionsSha256: sqliteBundle.sha256Hex
      },
      collections
    },
    jsonString: sqliteBundle.jsonString,
    fileSizeBytes: sqliteBundle.fileSizeBytes,
    sha256Hex: sqliteBundle.sha256Hex,
    fileName: sqliteBundle.fileName
  };
}

export async function listRecentBackupHistory(limitCount: number = 10) {
  const repo = new SqliteBackupRepository();
  return repo.listRecentBackups(limitCount);
}

export async function dryRunValidateLocalBackup(rawJson: string, expectedSha256Hex?: string) {
  const repo = new SqliteBackupRepository();
  return repo.dryRunValidateBackupJson(rawJson, expectedSha256Hex);
}

export async function executeConfirmedLocalRestore(options: {
  rawJson: string;
  expectedSha256Hex?: string;
  confirmationText: string;
}) {
  const repo = new SqliteBackupRepository();
  return repo.executeConfirmedRestore(options);
}

/**
 * Fallback export when full SQLite repository access is unavailable (e.g. partial in-memory view).
 * Explicitly scopes the manifest as `SELECTED_YEAR_LOCAL_CACHE` — never labeled COMPLETE_DATABASE.
 */
export async function buildSelectedYearLocalCacheBackup(params: {
  selectedYear: number;
  sites: SiteRecord[];
  accounts: DailyAccountsRecord[];
}): Promise<BuiltJsonBackupResult> {
  const nowIso = new Date().toISOString();
  return buildBackupJsonArtifact({
    scope: 'SELECTED_YEAR_LOCAL_CACHE',
    calendarYear: params.selectedYear,
    snapshotStartTimeUTC: nowIso,
    snapshotEndTimeUTC: nowIso,
    consistencyModel: 'CLIENT_SELECTED_YEAR_CACHE_ONLY',
    collections: {
      sites: params.sites.map((s) => ({
        id: s.id,
        path: `sites/${s.id}`,
        data: serializeBackupValue(s) as Record<string, unknown>
      })),
      customers: [],
      accounts_daily: params.accounts.map((a) => ({
        id: a.entryDate,
        path: `accounts_daily/${a.entryDate}`,
        data: serializeBackupValue(a) as Record<string, unknown>
      })),
      accounts_daily_audit_log: [],
      invoices: [],
      system_state: [],
      service_reminders: [],
      system_counters: [],
      system_tasks: [],
      backups_metadata: []
    }
  });
}
