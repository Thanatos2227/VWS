import { CURRENT_SQLITE_SCHEMA_VERSION } from '../db/migrations';
import { CANONICALIZATION_VERSION, canonicalizePayload } from './canonicalJson';
import { computeSha256Hex, sha256SyncHex } from './sha256';

export const OFFLINE_BACKUP_SCHEMA_VERSION = '2.0.0' as const;
export const SUPPORTED_LEGACY_SQLITE_VERSIONS = ['1.0.0', '1.1.0'] as const;

export const SENSITIVE_KEY_PATTERN =
  /^(refresh_?token|access_?token|id_?token|client_?secret|private_?key|secret|password|authorization|api_key|apikey|oauth.*token|worker_?token|firebase.*key)$/i;

export const REQUIRED_BACKUP_TABLES = [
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
  'business_branding',
  'deleted_records',
  'backup_metadata'
] as const;

export const OPTIONAL_V2_BACKUP_TABLES = [
  'invoice_payments',
  'site_pending_payments',
  'custom_reminders',
  'next_due_reminder_states',
  'staff_members',
  'staff_daily_attendance'
] as const;

export const KNOWN_EXPORTED_TABLES = new Set<string>([
  ...REQUIRED_BACKUP_TABLES,
  ...OPTIONAL_V2_BACKUP_TABLES
]);

/**
 * Recursively sanitizes backup values while converting Dates/Timestamps cleanly
 * and stripping accidental secrets or transient tokens.
 */
export function sanitizeBackupValue(val: unknown): unknown {
  if (val === null || val === undefined) return val;
  if (val instanceof Date) return val.toISOString();

  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.toDate === 'function') {
      try {
        return (obj as { toDate: () => Date }).toDate().toISOString();
      } catch {
        return null;
      }
    }
    const tsSec =
      typeof obj._seconds === 'number'
        ? obj._seconds
        : typeof obj.seconds === 'number'
          ? obj.seconds
          : null;
    const tsNano =
      typeof obj._nanoseconds === 'number'
        ? obj._nanoseconds
        : typeof obj.nanoseconds === 'number'
          ? obj.nanoseconds
          : 0;
    const objKeys = Object.keys(obj);
    if (
      tsSec !== null &&
      Number.isFinite(tsSec) &&
      Number.isFinite(tsNano) &&
      objKeys.every((k) => /^_?(seconds|nanoseconds)$/.test(k))
    ) {
      return new Date(tsSec * 1000 + Math.floor(tsNano / 1_000_000)).toISOString();
    }
    if (Array.isArray(val)) {
      return val.map((item) => sanitizeBackupValue(item));
    }
    const cleanObj: Record<string, unknown> = {};
    for (const [key, rawChild] of Object.entries(obj)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        continue;
      }
      cleanObj[key] = sanitizeBackupValue(rawChild);
    }
    return cleanObj;
  }

  return val;
}

/**
 * Sanitizes a raw SQLite row before JSON serialization:
 * - Omits credential-named `app_settings` entries (`SENSITIVE_KEY_PATTERN`).
 * - Strips nested secret keys inside JSON-encoded `app_settings.value_json` payloads.
 */
export function sanitizeSqliteRowForBackup(
  tableName: string,
  row: Record<string, unknown>
): Record<string, unknown> | null {
  if (tableName === 'app_settings' && SENSITIVE_KEY_PATTERN.test(String(row.key || '').trim())) {
    return null;
  }

  const sanitized = sanitizeBackupValue(row) as Record<string, unknown>;
  if (tableName === 'app_settings' && typeof sanitized.value_json === 'string') {
    try {
      const parsedVal = JSON.parse(sanitized.value_json);
      sanitized.value_json = JSON.stringify(sanitizeBackupValue(parsedVal));
    } catch {
      // Keep raw string if not JSON
    }
  }
  return sanitized;
}

/**
 * Computes a deterministic RFC 6234 SHA-256 hex digest over the sorted canonical table snapshot.
 */
export function computeCanonicalTablesSha256Sync(tablesSnapshot: Record<string, unknown>): string {
  const canonicalJson = JSON.stringify({
    v: CANONICALIZATION_VERSION,
    tables: canonicalizePayload(tablesSnapshot)
  });
  return sha256SyncHex(canonicalJson);
}

export interface MigratedBackupTablesResult {
  normalizedTables: Record<string, Array<Record<string, unknown>>>;
  effectiveSchemaVersion: string;
  migratedFromVersion?: string;
  sqliteSchemaVersion: number;
  unsupportedData: string[];
  validationErrors: string[];
  warnings: string[];
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function assertNonEmptyString(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed ? trimmed : null;
}

function assertSafeIntegerField(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isSafeInteger(val)) return null;
  return val;
}

/**
 * Validates envelope, applies explicit migrations for recognized historical backup schemas
 * without inventing data or discarding unknown business tables, and verifies relational integrity.
 */
export async function validateAndMigrateBackupPayload(
  rawJson: string,
  expectedSha256Hex?: string
): Promise<{
  valid: boolean;
  schemaVersion: string;
  scope: string;
  actualFileSha256: string;
  checksumVerified: boolean;
  canonicalChecksumVerified: boolean;
  sqliteSchemaVersion: number;
  migratedFromVersion?: string;
  recordCounts: Record<string, number>;
  unsupportedData: string[];
  validationErrors: string[];
  warnings: string[];
  normalizedTables?: Record<string, Array<Record<string, unknown>>>;
}> {
  const warnings: string[] = [];
  const validationErrors: string[] = [];
  const unsupportedData: string[] = [];

  if (!rawJson || !rawJson.trim()) {
    return {
      valid: false,
      schemaVersion: 'unknown',
      scope: 'unknown',
      actualFileSha256: '',
      checksumVerified: false,
      canonicalChecksumVerified: false,
      sqliteSchemaVersion: 0,
      recordCounts: {},
      unsupportedData: [],
      validationErrors: ['Backup JSON content is empty.'],
      warnings: ['Backup JSON content is empty.']
    };
  }

  const actualFileSha256 = await computeSha256Hex(rawJson);

  let checksumVerified = false;
  if (expectedSha256Hex && expectedSha256Hex.trim()) {
    const cleanExpected = expectedSha256Hex.trim().split(/\s+/)[0].toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(cleanExpected)) {
      validationErrors.push('Provided expected SHA-256 checksum is not a valid 64-character hex string.');
    } else if (actualFileSha256.toLowerCase() === cleanExpected) {
      checksumVerified = true;
    } else {
      validationErrors.push('File SHA-256 checksum mismatch: backup file may be corrupted or modified.');
    }
  } else {
    warnings.push('No expected SHA-256 checksum provided; external file checksum was not verified.');
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(rawJson);
  } catch {
    const msg = 'Invalid or truncated JSON syntax in backup file.';
    validationErrors.push(msg);
    return {
      valid: false,
      schemaVersion: 'unknown',
      scope: 'unknown',
      actualFileSha256,
      checksumVerified: false,
      canonicalChecksumVerified: false,
      sqliteSchemaVersion: 0,
      recordCounts: {},
      unsupportedData,
      validationErrors,
      warnings: [...validationErrors, ...warnings]
    };
  }

  if (!isPlainObject(parsedUnknown)) {
    validationErrors.push('Backup JSON root must be an object envelope.');
    return {
      valid: false,
      schemaVersion: 'unknown',
      scope: 'unknown',
      actualFileSha256,
      checksumVerified: false,
      canonicalChecksumVerified: false,
      sqliteSchemaVersion: 0,
      recordCounts: {},
      unsupportedData,
      validationErrors,
      warnings: [...validationErrors, ...warnings]
    };
  }

  const parsed = parsedUnknown;
  if (!isPlainObject(parsed.manifest) || !isPlainObject(parsed.meta)) {
    validationErrors.push('Missing required "meta" or "manifest" envelope in backup file.');
  }

  const meta = isPlainObject(parsed.meta) ? parsed.meta : {};
  const manifest = isPlainObject(parsed.manifest) ? parsed.manifest : {};

  if (typeof meta.application === 'string' && meta.application !== 'Vetri Water Solutions') {
    validationErrors.push(`Unsupported application identity "${meta.application}". Expected "Vetri Water Solutions".`);
  }

  const rawSchemaVersion = String(manifest.schemaVersion || meta.schemaVersion || '').trim();
  const scope = String(manifest.scope || meta.scope || '').trim();
  const rawSqliteVer = manifest.sqliteSchemaVersion ?? meta.sqliteSchemaVersion ?? 1;
  const sqliteSchemaVersion = Number(rawSqliteVer);

  if (scope !== 'COMPLETE_DATABASE') {
    validationErrors.push(
      `Backup scope "${scope || 'missing'}" is not COMPLETE_DATABASE and cannot perform a full database restore.`
    );
  }

  if (!Number.isFinite(sqliteSchemaVersion) || sqliteSchemaVersion < 1) {
    validationErrors.push(`Invalid SQLite schema version "${String(rawSqliteVer)}".`);
  } else if (sqliteSchemaVersion > CURRENT_SQLITE_SCHEMA_VERSION) {
    validationErrors.push(
      `Backup SQLite schema v${sqliteSchemaVersion} is newer than this app supports (v${CURRENT_SQLITE_SCHEMA_VERSION}).`
    );
  }

  // Legacy collection-only envelopes without SQLite tables cannot invent missing relational history safely
  if (!isPlainObject(parsed.tables)) {
    if (isPlainObject(parsed.collections)) {
      unsupportedData.push('Legacy "collections" envelope without SQLite relational "tables" map');
      validationErrors.push(
        'Legacy Type-2 "collections" backup lacks relational SQLite tables (site_versions, invoice_number_locks) and cannot be safely restored without inventing relational history.'
      );
    } else {
      validationErrors.push('Missing required "tables" object in backup payload.');
    }
  }

  const isCurrentV2 = rawSchemaVersion === OFFLINE_BACKUP_SCHEMA_VERSION;
  const isLegacyV1 = (SUPPORTED_LEGACY_SQLITE_VERSIONS as readonly string[]).includes(rawSchemaVersion);
  let migratedFromVersion: string | undefined;

  if (!isCurrentV2 && !isLegacyV1) {
    validationErrors.push(`Unsupported backup schema version "${rawSchemaVersion || 'missing'}".`);
  } else if (isLegacyV1) {
    migratedFromVersion = rawSchemaVersion;
    warnings.push(`Migrating legacy backup schema v${rawSchemaVersion} to v${OFFLINE_BACKUP_SCHEMA_VERSION} explicitly.`);
  }

  const tablesRaw = isPlainObject(parsed.tables) ? parsed.tables : {};

  // Never silently discard unknown business tables
  for (const key of Object.keys(tablesRaw)) {
    if (!KNOWN_EXPORTED_TABLES.has(key)) {
      const rowCount = Array.isArray(tablesRaw[key]) ? tablesRaw[key].length : 1;
      unsupportedData.push(`Unknown table "${key}" (${rowCount} entry/entries)`);
      validationErrors.push(
        `Backup contains unknown business table "${key}"; restore aborted rather than silently discarding data.`
      );
    }
  }

  // Internal payload SHA-256 & canonical SHA-256 verification
  const computedTablesSha = await computeSha256Hex(JSON.stringify(tablesRaw));
  const computedCanonicalSha = computeCanonicalTablesSha256Sync(tablesRaw);
  let canonicalChecksumVerified = false;

  if (typeof manifest.tablesSha256 === 'string') {
    if (manifest.tablesSha256.toLowerCase() !== computedTablesSha.toLowerCase()) {
      validationErrors.push('Manifest tablesSha256 mismatch: table payload has been altered.');
    }
  } else {
    warnings.push('Manifest tablesSha256 missing; legacy table hash could not be verified.');
  }

  if (typeof manifest.canonicalTablesSha256 === 'string') {
    if (manifest.canonicalTablesSha256.toLowerCase() !== computedCanonicalSha.toLowerCase()) {
      validationErrors.push('Manifest canonicalTablesSha256 mismatch: canonical table checksum failed.');
    } else {
      canonicalChecksumVerified = true;
    }
  }

  // Build migrated & validated table arrays
  const normalizedTables: Record<string, Array<Record<string, unknown>>> = {};
  const recordCounts: Record<string, number> = {};

  for (const tableName of REQUIRED_BACKUP_TABLES) {
    const tableRows = tablesRaw[tableName];
    if (!Array.isArray(tableRows)) {
      validationErrors.push(`Missing required table array "${tableName}" in backup payload.`);
      normalizedTables[tableName] = [];
      recordCounts[tableName] = 0;
    } else {
      normalizedTables[tableName] = tableRows.filter(isPlainObject);
      if (normalizedTables[tableName].length !== tableRows.length) {
        validationErrors.push(`Table "${tableName}" contains non-object row entries.`);
      }
      recordCounts[tableName] = normalizedTables[tableName].length;
    }
  }

  // Handle optional v2+ / v5+ tables (default to empty when restoring earlier backup payloads)
  for (const optionalTable of OPTIONAL_V2_BACKUP_TABLES) {
    const rawTable = tablesRaw[optionalTable];
    if (rawTable === undefined) {
      normalizedTables[optionalTable] = [];
      recordCounts[optionalTable] = 0;
    } else if (!Array.isArray(rawTable)) {
      validationErrors.push(`Invalid table array "${optionalTable}" in backup payload.`);
      normalizedTables[optionalTable] = [];
      recordCounts[optionalTable] = 0;
    } else {
      const cleanRows = rawTable.filter(isPlainObject);
      if (cleanRows.length !== rawTable.length) {
        validationErrors.push(`Table "${optionalTable}" contains non-object row entries.`);
      }
      normalizedTables[optionalTable] = cleanRows;
      recordCounts[optionalTable] = cleanRows.length;
    }
  }

  // Verify manifest recordCounts consistency when present
  if (isPlainObject(manifest.recordCounts)) {
    for (const [tbl, expectedCountRaw] of Object.entries(manifest.recordCounts)) {
      if (typeof expectedCountRaw === 'number' && KNOWN_EXPORTED_TABLES.has(tbl)) {
        if ((recordCounts[tbl] ?? 0) !== expectedCountRaw) {
          validationErrors.push(
            `Manifest count mismatch for "${tbl}": expected ${expectedCountRaw}, found ${recordCounts[tbl] ?? 0}.`
          );
        }
      }
    }
  }
  if (typeof manifest.totalRecords === 'number') {
    const actualTotal = Object.values(recordCounts).reduce((a, b) => a + b, 0);
    if (actualTotal !== manifest.totalRecords) {
      validationErrors.push(
        `Manifest totalRecords mismatch: expected ${manifest.totalRecords}, found ${actualTotal}.`
      );
    }
  }

  // Row-level PK, unique key, type, and relational FK integrity checks
  if (validationErrors.length === 0) {
    validateRelationalIntegrity(normalizedTables, validationErrors);
  }

  const allWarnings = [...validationErrors, ...warnings];
  const valid = validationErrors.length === 0;

  return {
    valid,
    schemaVersion: rawSchemaVersion || 'unknown',
    scope: scope || 'unknown',
    actualFileSha256,
    checksumVerified,
    canonicalChecksumVerified,
    sqliteSchemaVersion: Number.isFinite(sqliteSchemaVersion) ? sqliteSchemaVersion : 0,
    migratedFromVersion,
    recordCounts,
    unsupportedData,
    validationErrors,
    warnings: allWarnings,
    normalizedTables: valid ? normalizedTables : undefined
  };
}

function checkUniqueKey(
  rows: Array<Record<string, unknown>>,
  tableName: string,
  field: string,
  errors: string[],
  options?: { allowNull?: boolean; normalize?: (v: string) => string }
): Set<string> {
  const seen = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    const raw = rows[i][field];
    if (raw === null || raw === undefined) {
      if (!options?.allowNull) {
        errors.push(`Table "${tableName}" row ${i + 1} missing required key "${field}".`);
      }
      continue;
    }
    const str = String(raw).trim();
    if (!str) {
      if (!options?.allowNull) {
        errors.push(`Table "${tableName}" row ${i + 1} has empty key "${field}".`);
      }
      continue;
    }
    const key = options?.normalize ? options.normalize(str) : str;
    if (seen.has(key)) {
      errors.push(`Duplicate unique key "${key}" for column "${tableName}.${field}".`);
    } else {
      seen.add(key);
    }
  }
  return seen;
}

function validateRelationalIntegrity(
  tables: Record<string, Array<Record<string, unknown>>>,
  errors: string[]
): void {
  const customerIds = checkUniqueKey(tables.customers, 'customers', 'customer_id', errors);
  checkUniqueKey(tables.customers, 'customers', 'normalized_phone', errors, {
    allowNull: true,
    normalize: (v) => v.trim().toLowerCase()
  });

  const siteIds = checkUniqueKey(tables.sites, 'sites', 'site_id', errors);
  const versionIds = checkUniqueKey(tables.site_versions, 'site_versions', 'version_id', errors);
  const entryDates = checkUniqueKey(tables.accounts_daily, 'accounts_daily', 'entry_date', errors);
  checkUniqueKey(tables.accounts_audit_log, 'accounts_audit_log', 'revision_id', errors);
  const invoiceIds = checkUniqueKey(tables.invoices, 'invoices', 'invoice_id', errors);
  checkUniqueKey(tables.invoice_payments, 'invoice_payments', 'payment_id', errors);
  checkUniqueKey(tables.invoices, 'invoices', 'invoice_number', errors, {
    normalize: (v) => v.trim().replace(/\s+/g, ' ').toLowerCase()
  });
  checkUniqueKey(tables.invoices, 'invoices', 'site_id', errors);
  checkUniqueKey(tables.invoice_number_locks, 'invoice_number_locks', 'lock_id', errors);
  checkUniqueKey(tables.invoice_number_locks, 'invoice_number_locks', 'invoice_number_normalized', errors, {
    normalize: (v) => v.trim().toLowerCase()
  });
  checkUniqueKey(tables.service_reminders, 'service_reminders', 'reminder_id', errors);
  checkUniqueKey(tables.custom_reminders, 'custom_reminders', 'reminder_id', errors);
  checkUniqueKey(tables.next_due_reminder_states, 'next_due_reminder_states', 'due_event_key', errors);
  const staffIds = checkUniqueKey(tables.staff_members, 'staff_members', 'staff_id', errors);
  checkUniqueKey(tables.staff_daily_attendance, 'staff_daily_attendance', 'attendance_id', errors);
  checkUniqueKey(tables.business_branding, 'business_branding', 'id', errors);
  checkUniqueKey(tables.app_settings, 'app_settings', 'key', errors);
  checkUniqueKey(tables.app_counters, 'app_counters', 'counter_name', errors);
  checkUniqueKey(tables.deleted_records, 'deleted_records', 'delete_id', errors);
  checkUniqueKey(tables.backup_metadata, 'backup_metadata', 'backup_id', errors);

  // FK & type checks for sites
  for (const site of tables.sites) {
    if (site.customer_id !== null && site.customer_id !== undefined && String(site.customer_id).trim() !== '') {
      if (!customerIds.has(String(site.customer_id))) {
        errors.push(
          `Foreign-key violation in "sites": site "${String(site.site_id)}" references missing customer "${String(site.customer_id)}".`
        );
      }
    }
    const latestVer = assertNonEmptyString(site.latest_version_id);
    if (!latestVer) {
      errors.push(`Site "${String(site.site_id)}" missing latest_version_id.`);
    } else if (!versionIds.has(latestVer)) {
      errors.push(
        `Foreign-key violation in "sites": site "${String(site.site_id)}" references missing latest_version_id "${latestVer}".`
      );
    }
  }

  // FK & financial integer-paise checks for site_versions
  const siteVersionPairSet = new Set<string>();
  for (const sv of tables.site_versions) {
    const sid = String(sv.site_id ?? '');
    if (!siteIds.has(sid)) {
      errors.push(
        `Foreign-key violation in "site_versions": version "${String(sv.version_id)}" references missing site "${sid}".`
      );
    }
    const pairKey = `${sid}::v${String(sv.version)}`;
    if (siteVersionPairSet.has(pairKey)) {
      errors.push(`Duplicate site version number (${pairKey}) in "site_versions".`);
    }
    siteVersionPairSet.add(pairKey);

    const billP = assertSafeIntegerField(sv.bill_value_paise);
    const discP = assertSafeIntegerField(sv.discount_paise);
    const finP = assertSafeIntegerField(sv.final_value_paise);
    if (billP === null || discP === null || finP === null || billP < 0 || discP < 0 || finP !== billP - discP) {
      errors.push(`Invalid monetary paise fields in "site_versions" version "${String(sv.version_id)}".`);
    }
    const rawCycle = sv.next_due_cycle;
    if (
      rawCycle !== undefined &&
      rawCycle !== null &&
      String(rawCycle).trim() !== '' &&
      rawCycle !== '6_MONTH' &&
      rawCycle !== '1_YEAR'
    ) {
      errors.push(`Invalid next_due_cycle "${String(rawCycle)}" in "site_versions" version "${String(sv.version_id)}".`);
    }
  }

  // Type checks for accounts_daily
  for (const acc of tables.accounts_daily) {
    const offTotal = assertSafeIntegerField(acc.total_official_paise);
    const persTotal = assertSafeIntegerField(acc.total_personal_paise);
    const grandTotal = assertSafeIntegerField(acc.daily_grand_total_paise);
    if (
      offTotal === null ||
      persTotal === null ||
      grandTotal === null ||
      grandTotal !== offTotal + persTotal
    ) {
      errors.push(`Invalid daily totals in "accounts_daily" for date "${String(acc.entry_date)}".`);
    }
  }

  // FK checks for accounts_audit_log
  for (const log of tables.accounts_audit_log) {
    const dt = String(log.entry_date ?? '');
    if (!entryDates.has(dt)) {
      errors.push(
        `Foreign-key violation in "accounts_audit_log": revision "${String(log.revision_id)}" references missing entry_date "${dt}".`
      );
    }
  }

  // FK & uniqueness checks for staff_daily_attendance
  const attNameKeys = new Set<string>();
  for (const att of tables.staff_daily_attendance) {
    const dt = String(att.entry_date ?? '');
    const sid = String(att.staff_id ?? '');
    if (!entryDates.has(dt)) {
      errors.push(
        `Foreign-key violation in "staff_daily_attendance": record "${String(att.attendance_id)}" references missing entry_date "${dt}".`
      );
    }
    if (!staffIds.has(sid)) {
      errors.push(
        `Foreign-key violation in "staff_daily_attendance": record "${String(att.attendance_id)}" references missing staff_id "${sid}".`
      );
    }
    const norm = String(att.normalized_name ?? att.staff_name_snapshot ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
    const pairKey = `${dt}::${norm}`;
    if (attNameKeys.has(pairKey)) {
      errors.push(`Duplicate staff_daily_attendance entry for "${norm}" on "${dt}".`);
    }
    attNameKeys.add(pairKey);
  }

  // FK & financial checks for invoices
  for (const inv of tables.invoices) {
    const sid = String(inv.site_id ?? '');
    const svid = String(inv.site_version_id ?? '');
    if (!siteIds.has(sid)) {
      errors.push(`Foreign-key violation in "invoices": invoice "${String(inv.invoice_id)}" references missing site "${sid}".`);
    }
    if (!versionIds.has(svid)) {
      errors.push(
        `Foreign-key violation in "invoices": invoice "${String(inv.invoice_id)}" references missing site_version "${svid}".`
      );
    }
    if (inv.customer_id !== null && inv.customer_id !== undefined && String(inv.customer_id).trim() !== '') {
      if (!customerIds.has(String(inv.customer_id))) {
        errors.push(
          `Foreign-key violation in "invoices": invoice "${String(inv.invoice_id)}" references missing customer "${String(inv.customer_id)}".`
        );
      }
    }
    const subP = assertSafeIntegerField(inv.subtotal_paise);
    const discP = assertSafeIntegerField(inv.discount_paise);
    const totP = assertSafeIntegerField(inv.total_paise);
    const paidP = assertSafeIntegerField(inv.paid_paise);
    const dueP = assertSafeIntegerField(inv.due_paise);
    if (
      subP === null ||
      discP === null ||
      totP === null ||
      paidP === null ||
      dueP === null ||
      subP <= 0 ||
      discP < 0 ||
      discP > subP ||
      totP !== subP - discP ||
      paidP < 0 ||
      paidP > totP ||
      dueP !== totP - paidP
    ) {
      errors.push(`Invalid monetary paise totals in "invoices" for invoice "${String(inv.invoice_id)}".`);
    }
  }

  for (const pay of tables.invoice_payments) {
    if (!invoiceIds.has(String(pay.invoice_id ?? ''))) {
      errors.push(
        `Foreign-key violation in "invoice_payments": payment "${String(pay.payment_id)}" references missing invoice "${String(pay.invoice_id)}".`
      );
    }
    if (!siteIds.has(String(pay.site_id ?? ''))) {
      errors.push(
        `Foreign-key violation in "invoice_payments": payment "${String(pay.payment_id)}" references missing site "${String(pay.site_id)}".`
      );
    }
    const amt = assertSafeIntegerField(pay.amount_paise);
    if (amt === null || amt <= 0) {
      errors.push(`Invalid positive amount_paise in "invoice_payments" for payment "${String(pay.payment_id)}".`);
    }
  }

  // FK checks for invoice_number_locks & service_reminders
  for (const lock of tables.invoice_number_locks) {
    if (!invoiceIds.has(String(lock.invoice_id ?? ''))) {
      errors.push(`Foreign-key violation in "invoice_number_locks": references missing invoice "${String(lock.invoice_id)}".`);
    }
    if (!siteIds.has(String(lock.site_id ?? ''))) {
      errors.push(`Foreign-key violation in "invoice_number_locks": references missing site "${String(lock.site_id)}".`);
    }
  }

  for (const rem of tables.service_reminders) {
    if (!siteIds.has(String(rem.site_id ?? ''))) {
      errors.push(`Foreign-key violation in "service_reminders": references missing site "${String(rem.site_id)}".`);
    }
  }
}
