import { CURRENT_SQLITE_SCHEMA_VERSION, getAppliedSchemaVersion, SQLITE_MIGRATIONS, type SqliteMigration } from './migrations';
import { classifySqliteError, SqliteDatabaseError, type SqliteDriver } from './types';

export interface DatabaseInitState {
  initialized: boolean;
  schemaVersion: number;
  driverKind: SqliteDriver['driverKind'] | 'none';
  error: string | null;
}

let activeDriver: SqliteDriver | null = null;
let initPromise: Promise<SqliteDriver> | null = null;
let currentState: DatabaseInitState = {
  initialized: false,
  schemaVersion: 0,
  driverKind: 'none',
  error: null
};

export function getDatabaseInitState(): DatabaseInitState {
  return { ...currentState };
}

export function getActiveSqliteDriver(): SqliteDriver {
  if (!activeDriver || !activeDriver.isInitialized()) {
    throw new SqliteDatabaseError(
      'SQLITE_UNAVAILABLE',
      currentState.error || 'Local SQLite database has not been initialized yet.'
    );
  }
  return activeDriver;
}

export async function resetSqliteConnectionForTesting(): Promise<void> {
  if (activeDriver) {
    try {
      await activeDriver.close();
    } catch {
      // Ignore close failures in test teardown
    }
  }
  activeDriver = null;
  initPromise = null;
  currentState = {
    initialized: false,
    schemaVersion: 0,
    driverKind: 'none',
    error: null
  };
}

/**
 * Executes pending schema migrations inside an atomic SQLite transaction (`BEGIN IMMEDIATE ... COMMIT`).
 * Any failure triggers an automatic `ROLLBACK`, leaving the schema at its previous consistent version
 * and surfacing a clear `SQLITE_MIGRATION_FAILED` error for operator recovery (e.g. export/restore).
 */
export async function applyMigrations(
  driver: SqliteDriver,
  migrations: readonly SqliteMigration[] = SQLITE_MIGRATIONS
): Promise<number> {
  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  let disabledForeignKeys = false;

  try {
    const preCheck = await driver.transaction(async (tx) => getAppliedSchemaVersion(tx));
    if (sorted.some((m) => m.version > preCheck && m.requiresForeignKeysDisabled)) {
      await driver.execute('PRAGMA foreign_keys = OFF;');
      disabledForeignKeys = true;
    }

    return await driver.transaction(async (tx) => {
      let appliedVersion = await getAppliedSchemaVersion(tx);

      if (appliedVersion > CURRENT_SQLITE_SCHEMA_VERSION && migrations === SQLITE_MIGRATIONS) {
        throw new SqliteDatabaseError(
          'SQLITE_MIGRATION_FAILED',
          `Installed database schema v${appliedVersion} is newer than app schema v${CURRENT_SQLITE_SCHEMA_VERSION}. Please update the application.`
        );
      }

      const nowIso = new Date().toISOString();
      for (const migration of sorted) {
        if (migration.version <= appliedVersion) continue;
        for (const stmt of migration.statements) {
          await tx.execute(stmt);
        }
        await tx.run(
          'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?);',
          [migration.version, migration.name, nowIso]
        );
        appliedVersion = migration.version;
      }

      if (disabledForeignKeys) {
        const fkViolations = await tx.query<Record<string, unknown>>('PRAGMA foreign_key_check;');
        if (fkViolations.length > 0) {
          throw new SqliteDatabaseError(
            'SQLITE_MIGRATION_FAILED',
            `Foreign-key integrity check failed after schema migration (${fkViolations.length} violation(s)).`
          );
        }
      }

      return appliedVersion;
    });
  } catch (err) {
    if (err instanceof SqliteDatabaseError && err.code === 'SQLITE_MIGRATION_FAILED') {
      throw err;
    }
    throw new SqliteDatabaseError(
      'SQLITE_MIGRATION_FAILED',
      `SQLite schema migration failed and was safely rolled back: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  } finally {
    if (disabledForeignKeys) {
      try {
        await driver.execute('PRAGMA foreign_keys = ON;');
      } catch {
        // Ignore cleanup restore failure on closed driver
      }
    }
  }
}

export interface InitializeDatabaseOptions {
  driver?: SqliteDriver;
  createNativeDriver?: () => Promise<SqliteDriver>;
}

/**
 * Initializes the local SQLite database safely.
 * Strictly forbids silent localStorage or mock in-memory fallbacks when native SQLite is unavailable.
 */
export async function initializeStandaloneDatabase(
  options: InitializeDatabaseOptions = {}
): Promise<DatabaseInitState> {
  if (activeDriver && activeDriver.isInitialized() && currentState.initialized) {
    return getDatabaseInitState();
  }

  if (initPromise && !options.driver) {
    await initPromise;
    return getDatabaseInitState();
  }

  const runInit = async (): Promise<SqliteDriver> => {
    let candidate: SqliteDriver | null = options.driver ?? null;

    if (!candidate) {
      if (options.createNativeDriver) {
        candidate = await options.createNativeDriver();
      } else {
        const { CapacitorSqliteDriver } = await import('./capacitorSqliteDriver');
        const nativeDriver = new CapacitorSqliteDriver();
        await nativeDriver.open();
        candidate = nativeDriver;
      }
    }

    const version = await applyMigrations(candidate);
    activeDriver = candidate;
    currentState = {
      initialized: true,
      schemaVersion: version,
      driverKind: candidate.driverKind,
      error: null
    };
    return candidate;
  };

  initPromise = runInit();
  try {
    await initPromise;
    return getDatabaseInitState();
  } catch (err) {
    initPromise = null;
    const classified = classifySqliteError(err, 'SQLITE_INIT_FAILED');
    currentState = {
      initialized: false,
      schemaVersion: 0,
      driverKind: 'none',
      error: classified.message
    };
    throw classified;
  }
}

export type { SqliteMigration };
