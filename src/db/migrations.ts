import type { SqliteTransactionContext } from './types';

export interface SqliteMigration {
  version: number;
  name: string;
  statements: readonly string[];
}

export const CURRENT_SQLITE_SCHEMA_VERSION = 2;

export const SQLITE_MIGRATIONS: readonly SqliteMigration[] = [
  {
    version: 1,
    name: 'vws_initial_offline_schema',
    statements: [
      `CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS app_counters (
        counter_name TEXT PRIMARY KEY,
        current_value INTEGER NOT NULL CHECK (current_value >= 0),
        updated_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS customers (
        customer_id TEXT PRIMARY KEY,
        sequence_number INTEGER NOT NULL UNIQUE CHECK (sequence_number >= 1),
        customer_name TEXT NOT NULL CHECK (length(trim(customer_name)) >= 2),
        primary_location TEXT NOT NULL CHECK (length(trim(primary_location)) >= 2),
        contact_number TEXT NOT NULL CHECK (length(trim(contact_number)) >= 1),
        normalized_phone TEXT NOT NULL,
        normalized_name TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS sites (
        site_id TEXT PRIMARY KEY,
        sequence_number INTEGER NOT NULL UNIQUE CHECK (sequence_number >= 1),
        customer_id TEXT REFERENCES customers(customer_id) ON UPDATE CASCADE ON DELETE RESTRICT,
        original_service_date TEXT NOT NULL,
        latest_version_id TEXT,
        latest_version_number INTEGER NOT NULL DEFAULT 1 CHECK (latest_version_number >= 1),
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        deleted_at TEXT,
        expires_for_purge_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS site_versions (
        version_id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites(site_id) ON DELETE RESTRICT,
        version INTEGER NOT NULL CHECK (version >= 1),
        previous_version_id TEXT REFERENCES site_versions(version_id) ON DELETE RESTRICT,
        work_date TEXT NOT NULL,
        calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2100),
        customer_name TEXT NOT NULL CHECK (length(trim(customer_name)) >= 2),
        location TEXT NOT NULL CHECK (length(trim(location)) >= 2),
        contact_number TEXT NOT NULL CHECK (length(trim(contact_number)) >= 1),
        google_location TEXT,
        bill_number TEXT NOT NULL CHECK (length(trim(bill_number)) >= 1),
        payment_mode TEXT NOT NULL CHECK (payment_mode IN ('Cash', 'Online')),
        total_tanks INTEGER NOT NULL CHECK (total_tanks >= 1 AND total_tanks <= 50),
        tanks_json TEXT NOT NULL,
        bill_value_paise INTEGER NOT NULL CHECK (bill_value_paise > 0),
        discount_paise INTEGER NOT NULL CHECK (discount_paise >= 0 AND discount_paise <= bill_value_paise),
        final_value_paise INTEGER NOT NULL CHECK (final_value_paise = bill_value_paise - discount_paise),
        status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'SUPERSEDED')),
        is_latest_valid_version INTEGER NOT NULL CHECK (is_latest_valid_version IN (0, 1)),
        correction_reason TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (site_id, version)
      );`,

      `CREATE TABLE IF NOT EXISTS accounts_daily (
        entry_date TEXT PRIMARY KEY,
        calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 2000 AND 2100),
        official_refreshment_paise INTEGER NOT NULL CHECK (official_refreshment_paise >= 0),
        official_transport_paise INTEGER NOT NULL CHECK (official_transport_paise >= 0),
        official_spares_ho_paise INTEGER NOT NULL CHECK (official_spares_ho_paise >= 0),
        staff_attendance_count INTEGER NOT NULL CHECK (staff_attendance_count >= 0),
        staff_attendance_expense_paise INTEGER NOT NULL CHECK (staff_attendance_expense_paise >= 0),
        staff_salary_mode TEXT NOT NULL CHECK (staff_salary_mode IN ('COMBINED', 'INDIVIDUAL')),
        staff_salary_paise INTEGER NOT NULL CHECK (staff_salary_paise >= 0),
        salary_entries_json TEXT NOT NULL,
        official_notes TEXT,
        total_official_paise INTEGER NOT NULL CHECK (
          total_official_paise = official_refreshment_paise + official_transport_paise + official_spares_ho_paise + staff_attendance_expense_paise + staff_salary_paise
        ),
        personal_transport_paise INTEGER NOT NULL CHECK (personal_transport_paise >= 0),
        personal_refreshment_paise INTEGER NOT NULL CHECK (personal_refreshment_paise >= 0),
        personal_groceries_veg_milk_paise INTEGER NOT NULL CHECK (personal_groceries_veg_milk_paise >= 0),
        personal_lunch_dinner_paise INTEGER NOT NULL CHECK (personal_lunch_dinner_paise >= 0),
        personal_other_paise INTEGER NOT NULL CHECK (personal_other_paise >= 0),
        personal_notes TEXT,
        total_personal_paise INTEGER NOT NULL CHECK (
          total_personal_paise = personal_transport_paise + personal_refreshment_paise + personal_groceries_veg_milk_paise + personal_lunch_dinner_paise + personal_other_paise
        ),
        daily_grand_total_paise INTEGER NOT NULL CHECK (
          daily_grand_total_paise = total_official_paise + total_personal_paise
        ),
        revisions_count INTEGER NOT NULL DEFAULT 0 CHECK (revisions_count >= 0),
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS accounts_audit_log (
        revision_id TEXT PRIMARY KEY,
        entry_date TEXT NOT NULL REFERENCES accounts_daily(entry_date) ON DELETE RESTRICT,
        revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
        previous_totals_json TEXT NOT NULL,
        new_totals_json TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (entry_date, revision_number)
      );`,

      `CREATE TABLE IF NOT EXISTS invoices (
        invoice_id TEXT PRIMARY KEY,
        invoice_number TEXT NOT NULL UNIQUE,
        site_id TEXT NOT NULL UNIQUE REFERENCES sites(site_id) ON DELETE RESTRICT,
        site_version_id TEXT NOT NULL REFERENCES site_versions(version_id) ON DELETE RESTRICT,
        customer_id TEXT REFERENCES customers(customer_id) ON DELETE RESTRICT,
        site_year INTEGER NOT NULL CHECK (site_year BETWEEN 2000 AND 2100),
        invoice_date TEXT NOT NULL,
        invoice_date_time_iso TEXT NOT NULL,
        customer_name TEXT NOT NULL,
        customer_location TEXT NOT NULL,
        customer_contact TEXT NOT NULL,
        payment_mode TEXT NOT NULL CHECK (payment_mode IN ('Cash', 'Online')),
        items_json TEXT NOT NULL,
        subtotal_paise INTEGER NOT NULL CHECK (subtotal_paise > 0),
        discount_paise INTEGER NOT NULL CHECK (discount_paise >= 0 AND discount_paise <= subtotal_paise),
        total_paise INTEGER NOT NULL CHECK (total_paise = subtotal_paise - discount_paise),
        paid_paise INTEGER NOT NULL CHECK (paid_paise = total_paise),
        due_paise INTEGER NOT NULL DEFAULT 0 CHECK (due_paise = 0),
        branding_snapshot_json TEXT NOT NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS invoice_number_locks (
        lock_id TEXT PRIMARY KEY,
        invoice_number_normalized TEXT NOT NULL UNIQUE,
        invoice_number TEXT NOT NULL,
        invoice_id TEXT NOT NULL UNIQUE REFERENCES invoices(invoice_id) ON DELETE RESTRICT,
        site_id TEXT NOT NULL REFERENCES sites(site_id) ON DELETE RESTRICT,
        created_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS service_reminders (
        reminder_id TEXT PRIMARY KEY,
        site_id TEXT NOT NULL REFERENCES sites(site_id) ON DELETE RESTRICT,
        anniversary_year INTEGER NOT NULL,
        anniversary_month INTEGER NOT NULL,
        anniversary_number INTEGER NOT NULL CHECK (anniversary_number >= 1),
        original_service_date TEXT NOT NULL,
        due_date TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0 CHECK (is_read IN (0, 1)),
        read_at TEXT,
        popup_dismissed INTEGER NOT NULL DEFAULT 0 CHECK (popup_dismissed IN (0, 1)),
        popup_dismissed_at TEXT,
        updated_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS business_branding (
        id TEXT PRIMARY KEY CHECK (id = 'business_branding'),
        business_name TEXT NOT NULL,
        brand_tagline TEXT NOT NULL,
        franchise_label TEXT NOT NULL,
        service_areas TEXT NOT NULL,
        phone_number TEXT NOT NULL,
        services_list_json TEXT NOT NULL,
        thank_you_message TEXT NOT NULL,
        authorized_signatory_label TEXT NOT NULL,
        logo_data_url TEXT,
        signature_data_url TEXT,
        updated_at TEXT NOT NULL
      );`,

      `CREATE TABLE IF NOT EXISTS deleted_records (
        delete_id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('SITE')),
        entity_id TEXT NOT NULL,
        deleted_at TEXT NOT NULL,
        expires_for_purge_at TEXT NOT NULL,
        restored_at TEXT,
        purged_at TEXT,
        snapshot_json TEXT NOT NULL,
        UNIQUE (entity_type, entity_id, deleted_at)
      );`,

      `CREATE TABLE IF NOT EXISTS backup_metadata (
        backup_id TEXT PRIMARY KEY,
        backup_type TEXT NOT NULL,
        schema_version TEXT NOT NULL,
        scope TEXT NOT NULL CHECK (scope IN ('COMPLETE_DATABASE', 'SELECTED_YEAR_LOCAL_CACHE')),
        sha256_checksum TEXT NOT NULL,
        file_name TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes >= 0),
        record_counts_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );`,

      `CREATE INDEX IF NOT EXISTS idx_customers_norm_phone ON customers(normalized_phone);`,
      `CREATE INDEX IF NOT EXISTS idx_sites_deleted ON sites(is_deleted);`,
      `CREATE INDEX IF NOT EXISTS idx_site_versions_active_year ON site_versions(calendar_year, is_latest_valid_version, work_date DESC);`,
      `CREATE INDEX IF NOT EXISTS idx_site_versions_site_id ON site_versions(site_id, version ASC);`,
      `CREATE INDEX IF NOT EXISTS idx_accounts_daily_year ON accounts_daily(calendar_year, is_deleted, entry_date DESC);`,
      `CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(invoice_date DESC);`,
      `CREATE INDEX IF NOT EXISTS idx_reminders_due_date ON service_reminders(due_date);`,
      `CREATE INDEX IF NOT EXISTS idx_deleted_records_expiry ON deleted_records(expires_for_purge_at);`
    ]
  },
  {
    version: 2,
    name: 'vws_local_custom_reminders',
    statements: [
      `CREATE TABLE IF NOT EXISTS custom_reminders (
        reminder_id TEXT PRIMARY KEY,
        customer_id TEXT REFERENCES customers(customer_id) ON DELETE SET NULL,
        site_id TEXT REFERENCES sites(site_id) ON DELETE SET NULL,
        title TEXT NOT NULL CHECK (length(trim(title)) >= 2),
        customer_name TEXT NOT NULL CHECK (length(trim(customer_name)) >= 2),
        contact_number TEXT NOT NULL,
        location TEXT NOT NULL,
        due_date TEXT NOT NULL,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'COMPLETED')),
        completed_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`,
      `CREATE INDEX IF NOT EXISTS idx_custom_reminders_due_date ON custom_reminders(status, due_date ASC);`
    ]
  }
];

export async function getAppliedSchemaVersion(tx: SqliteTransactionContext): Promise<number> {
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );`
  );
  const rows = await tx.query<{ maxVersion: number | null }>(
    'SELECT COALESCE(MAX(version), 0) AS maxVersion FROM schema_migrations;'
  );
  return Number(rows[0]?.maxVersion ?? 0);
}
