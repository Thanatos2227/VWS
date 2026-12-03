export type SqliteParam = string | number | null;

export interface SqliteRunResult {
  changes: number;
  lastId?: number;
}

export interface SqliteTransactionContext {
  execute(sql: string): Promise<void>;
  run(statement: string, params?: SqliteParam[]): Promise<SqliteRunResult>;
  query<T = Record<string, unknown>>(statement: string, params?: SqliteParam[]): Promise<T[]>;
}

export interface SqliteDriver extends SqliteTransactionContext {
  readonly driverKind: 'capacitor-sqlite' | 'node-sqlite';
  isInitialized(): boolean;
  transaction<T>(fn: (tx: SqliteTransactionContext) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export type SqliteErrorCode =
  | 'SQLITE_UNAVAILABLE'
  | 'SQLITE_INIT_FAILED'
  | 'SQLITE_MIGRATION_FAILED'
  | 'SQLITE_TX_FAILED'
  | 'SQLITE_CONSTRAINT'
  | 'SQLITE_NOT_FOUND'
  | 'SQLITE_VALIDATION_FAILED';

export class SqliteDatabaseError extends Error {
  readonly code: SqliteErrorCode;
  readonly causeDetail?: string;

  constructor(code: SqliteErrorCode, message: string, causeDetail?: string) {
    super(message);
    this.name = 'SqliteDatabaseError';
    this.code = code;
    this.causeDetail = causeDetail;
  }
}

export function classifySqliteError(err: unknown, fallbackCode: SqliteErrorCode = 'SQLITE_TX_FAILED'): SqliteDatabaseError {
  if (err instanceof SqliteDatabaseError) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  if (
    lower.includes('constraint') ||
    lower.includes('unique') ||
    lower.includes('foreign key') ||
    lower.includes('check') ||
    lower.includes('not null')
  ) {
    return new SqliteDatabaseError('SQLITE_CONSTRAINT', msg, msg);
  }
  return new SqliteDatabaseError(fallbackCode, msg, msg);
}
