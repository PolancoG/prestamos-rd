import type { RunResult, SqlDriver, SqlValue } from './driver';

/**
 * Android driver backed by @capacitor-community/sqlite, which uses SQLCipher
 * for at-rest encryption. The passphrase is a 256-bit random secret kept in
 * the Android Keystore (see db.ts).
 *
 * The plugin is imported lazily so the web bundle never touches native code.
 */

type NativeDb = {
  open(): Promise<void>;
  close(): Promise<void>;
  execute(statements: string, transaction?: boolean): Promise<unknown>;
  run(statement: string, values?: unknown[], transaction?: boolean): Promise<{ changes?: { changes?: number; lastId?: number } }>;
  query(statement: string, values?: unknown[]): Promise<{ values?: unknown[] }>;
  beginTransaction(): Promise<unknown>;
  commitTransaction(): Promise<unknown>;
  rollbackTransaction(): Promise<unknown>;
  exportToJson(mode: string, encrypted?: boolean): Promise<unknown>;
};

export class CapacitorSqliteDriver implements SqlDriver {
  private depth = 0;

  private constructor(private readonly db: NativeDb) {}

  static async open(databaseName: string, passphrase: string): Promise<CapacitorSqliteDriver> {
    const { CapacitorSQLite, SQLiteConnection } = await import('@capacitor-community/sqlite');
    const connection = new SQLiteConnection(CapacitorSQLite);
    await connection.setEncryptionSecret(passphrase);
    const exists = await connection.isConnection(databaseName, false);
    const db = exists.result
      ? await connection.retrieveConnection(databaseName, false)
      : await connection.createConnection(databaseName, true, 'encryption', 1, false);
    await db.open();
    return new CapacitorSqliteDriver(db as unknown as NativeDb);
  }

  async exec(sql: string): Promise<void> {
    await this.db.execute(sql, false);
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<RunResult> {
    const result = await this.db.run(sql, params as unknown[], false);
    return {
      changes: result.changes?.changes ?? 0,
      lastInsertRowId: result.changes?.lastId ?? 0,
    };
  }

  async all<T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    const result = await this.db.query(sql, params as unknown[]);
    return (result.values ?? []) as T[];
  }

  async get<T>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
    const rows = await this.all<T>(sql, params);
    return rows[0];
  }

  async transaction<T>(fn: (tx: SqlDriver) => Promise<T>): Promise<T> {
    if (this.depth > 0) {
      this.depth += 1;
      try {
        return await fn(this);
      } finally {
        this.depth -= 1;
      }
    }
    await this.db.beginTransaction();
    this.depth = 1;
    try {
      const result = await fn(this);
      await this.db.commitTransaction();
      return result;
    } catch (error) {
      try {
        await this.db.rollbackTransaction();
      } catch {
        // ignore rollback failures, the original error is more useful
      }
      throw error;
    } finally {
      this.depth = 0;
    }
  }

  async exportBytes(): Promise<Uint8Array> {
    const json = await this.db.exportToJson('full');
    return new TextEncoder().encode(JSON.stringify(json));
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}
