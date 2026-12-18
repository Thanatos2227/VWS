import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite } from '@capacitor-community/sqlite';
import {
  classifySqliteError,
  SqliteDatabaseError,
  type SqliteDriver,
  type SqliteParam,
  type SqliteRunResult,
  type SqliteTransactionContext
} from './types';

export const STANDALONE_SQLITE_DB_NAME = 'vws_offline_v1';

/**
 * Production Android SQLite driver backed directly by `@capacitor-community/sqlite`.
 * On Web without native Android SQLite support, fails explicitly instead of silently falling
 * back to `localStorage` or an in-memory map.
 */
export class CapacitorSqliteDriver implements SqliteDriver {
  readonly driverKind = 'capacitor-sqlite' as const;
  private opened = false;
  private readonly dbName: string;
  private txChain: Promise<unknown> = Promise.resolve();

  constructor(dbName: string = STANDALONE_SQLITE_DB_NAME) {
    this.dbName = dbName;
  }

  async open(): Promise<void> {
    if (this.opened) return;
    if (!Capacitor.isNativePlatform()) {
      throw new SqliteDatabaseError(
        'SQLITE_UNAVAILABLE',
        'Android native SQLite database is only available inside the Capacitor Android runtime (no fake browser fallback is enabled).'
      );
    }

    try {
      await CapacitorSQLite.createConnection({
        database: this.dbName,
        version: 1,
        encrypted: false,
        mode: 'no-encryption',
        readonly: false
      });
      await CapacitorSQLite.open({ database: this.dbName, readonly: false });
      await CapacitorSQLite.execute({
        database: this.dbName,
        statements: 'PRAGMA foreign_keys = ON;',
        transaction: false
      });
      this.opened = true;
    } catch (err) {
      this.opened = false;
      throw new SqliteDatabaseError(
        'SQLITE_INIT_FAILED',
        `Unable to open native SQLite database "${this.dbName}".`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  isInitialized(): boolean {
    return this.opened;
  }

  private assertOpen(): void {
    if (!this.opened) {
      throw new SqliteDatabaseError('SQLITE_UNAVAILABLE', 'Capacitor SQLite database is not open.');
    }
  }

  async execute(sql: string): Promise<void> {
    await this.txChain.catch(() => {});
    const useImplicitTx = !/^\s*PRAGMA\b/i.test(sql);
    return this.executeInternal(sql, useImplicitTx);
  }

  private async executeInternal(sql: string, useImplicitTx: boolean): Promise<void> {
    this.assertOpen();
    try {
      await CapacitorSQLite.execute({
        database: this.dbName,
        statements: sql,
        transaction: useImplicitTx
      });
    } catch (err) {
      throw classifySqliteError(err);
    }
  }

  async run(statement: string, params: SqliteParam[] = []): Promise<SqliteRunResult> {
    await this.txChain.catch(() => {});
    return this.runInternal(statement, params, true);
  }

  private async runInternal(
    statement: string,
    params: SqliteParam[] = [],
    useImplicitTx: boolean
  ): Promise<SqliteRunResult> {
    this.assertOpen();
    try {
      const res = await CapacitorSQLite.run({
        database: this.dbName,
        statement,
        values: params,
        transaction: useImplicitTx
      });
      return {
        changes: Number(res.changes?.changes ?? 0),
        lastId: res.changes?.lastId !== undefined ? Number(res.changes.lastId) : undefined
      };
    } catch (err) {
      throw classifySqliteError(err);
    }
  }

  async query<T = Record<string, unknown>>(statement: string, params: SqliteParam[] = []): Promise<T[]> {
    await this.txChain.catch(() => {});
    return this.queryInternal<T>(statement, params);
  }

  private async queryInternal<T = Record<string, unknown>>(statement: string, params: SqliteParam[] = []): Promise<T[]> {
    this.assertOpen();
    try {
      const res = await CapacitorSQLite.query({
        database: this.dbName,
        statement,
        values: params
      });
      return (res.values ?? []) as T[];
    } catch (err) {
      throw classifySqliteError(err);
    }
  }

  async transaction<T>(fn: (tx: SqliteTransactionContext) => Promise<T>): Promise<T> {
    const runTx = async (): Promise<T> => {
      this.assertOpen();
      await CapacitorSQLite.beginTransaction({ database: this.dbName });
      try {
        const result = await fn({
          execute: (sql) => this.executeInternal(sql, false),
          run: (statement, params) => this.runInternal(statement, params, false),
          query: (statement, params) => this.queryInternal(statement, params)
        });
        await CapacitorSQLite.commitTransaction({ database: this.dbName });
        return result;
      } catch (err) {
        try {
          await CapacitorSQLite.rollbackTransaction({ database: this.dbName });
        } catch {
          // Ignore secondary rollback error
        }
        throw classifySqliteError(err);
      }
    };

    const next = this.txChain.then(runTx, runTx);
    this.txChain = next.catch(() => {});
    return next;
  }

  async close(): Promise<void> {
    await this.txChain.catch(() => {});
    if (!this.opened) return;
    try {
      await CapacitorSQLite.close({ database: this.dbName });
      await CapacitorSQLite.closeConnection({ database: this.dbName });
    } finally {
      this.opened = false;
    }
  }
}
