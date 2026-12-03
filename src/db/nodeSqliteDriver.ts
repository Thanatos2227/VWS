import { classifySqliteError, SqliteDatabaseError, type SqliteDriver, type SqliteParam, type SqliteRunResult, type SqliteTransactionContext } from './types';

type NodeSqliteModule = {
  DatabaseSync: new (path: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      run(...params: SqliteParam[]): { changes: number | bigint; lastInsertRowid?: number | bigint };
      all(...params: SqliteParam[]): Record<string, unknown>[];
    };
    close(): void;
  };
};

/**
 * Real SQLite engine adapter powered by Node's built-in `node:sqlite` (`DatabaseSync`)
 * for isolated host/Vitest verification of DDL, foreign keys, unique constraints, and rollbacks.
 * Never loaded in browser or Android WebView bundles.
 */
export class NodeSqliteDriver implements SqliteDriver {
  readonly driverKind = 'node-sqlite' as const;
  private db: InstanceType<NodeSqliteModule['DatabaseSync']> | null = null;
  private readonly dbPath: string;
  private txChain: Promise<unknown> = Promise.resolve();

  constructor(dbPath: string = ':memory:') {
    this.dbPath = dbPath;
  }

  async open(): Promise<void> {
    if (this.db) return;
    try {
      const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => NodeSqliteModule | undefined })
        .getBuiltinModule;
      const sqliteMod =
        typeof getBuiltin === 'function'
          ? getBuiltin('node:sqlite')
          : ((await import(/* @vite-ignore */ 'node:' + 'sqlite')) as NodeSqliteModule);
      if (!sqliteMod || typeof sqliteMod.DatabaseSync !== 'function') {
        throw new Error('Node built-in node:sqlite module is unavailable in this runtime.');
      }
      this.db = new sqliteMod.DatabaseSync(this.dbPath);
      this.db.exec('PRAGMA foreign_keys = ON;');
      this.db.exec('PRAGMA busy_timeout = 5000;');
    } catch (err) {
      this.db = null;
      throw new SqliteDatabaseError(
        'SQLITE_INIT_FAILED',
        `Failed to initialize Node SQLite database at "${this.dbPath}".`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  isInitialized(): boolean {
    return this.db !== null;
  }

  private assertDb(): InstanceType<NodeSqliteModule['DatabaseSync']> {
    if (!this.db) {
      throw new SqliteDatabaseError('SQLITE_UNAVAILABLE', 'Node SQLite database is not initialized.');
    }
    return this.db;
  }

  async execute(sql: string): Promise<void> {
    const db = this.assertDb();
    try {
      db.exec(sql);
    } catch (err) {
      throw classifySqliteError(err);
    }
  }

  async run(statement: string, params: SqliteParam[] = []): Promise<SqliteRunResult> {
    const db = this.assertDb();
    try {
      const stmt = db.prepare(statement);
      const res = stmt.run(...params);
      return {
        changes: Number(res.changes ?? 0),
        lastId: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : undefined
      };
    } catch (err) {
      throw classifySqliteError(err);
    }
  }

  async query<T = Record<string, unknown>>(statement: string, params: SqliteParam[] = []): Promise<T[]> {
    const db = this.assertDb();
    try {
      const stmt = db.prepare(statement);
      return stmt.all(...params) as T[];
    } catch (err) {
      throw classifySqliteError(err);
    }
  }

  async transaction<T>(fn: (tx: SqliteTransactionContext) => Promise<T>): Promise<T> {
    const runTx = async (): Promise<T> => {
      const db = this.assertDb();
      db.exec('BEGIN IMMEDIATE;');
      try {
        const result = await fn({
          execute: (sql) => this.execute(sql),
          run: (statement, params) => this.run(statement, params),
          query: (statement, params) => this.query(statement, params)
        });
        db.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // Ignore secondary rollback error if transaction already aborted
        }
        throw classifySqliteError(err);
      }
    };

    const next = this.txChain.then(runTx, runTx);
    this.txChain = next.catch(() => {});
    return next;
  }

  async close(): Promise<void> {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}
