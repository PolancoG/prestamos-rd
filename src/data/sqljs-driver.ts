import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import type { Database, SqlJsStatic } from 'sql.js';
import type { RunResult, SqlDriver, SqlValue } from './driver';

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function loadSqlJs(): Promise<SqlJsStatic> {
  // The inline build embeds the WASM payload, so there is no extra asset
  // request and it works identically in the browser and in Node tests.
  sqlJsPromise ??= initSqlJs({ locateFile: (file: string) => file });
  return sqlJsPromise;
}

/**
 * sql.js driver. Used by the web preview and by the automated test suite.
 * The database lives in memory; the caller persists the exported bytes.
 */
export class SqlJsDriver implements SqlDriver {
  private depth = 0;

  private constructor(
    private readonly db: Database,
    private readonly onWrite?: () => void,
  ) {}

  static async open(bytes?: Uint8Array | null, onWrite?: () => void): Promise<SqlJsDriver> {
    const SQL = await loadSqlJs();
    const database = bytes && bytes.length > 0 ? new SQL.Database(bytes) : new SQL.Database();
    return new SqlJsDriver(database, onWrite);
  }

  private notify(): void {
    this.onWrite?.();
  }

  async exec(sql: string): Promise<void> {
    this.db.run(sql);
    this.notify();
  }

  async run(sql: string, params: readonly SqlValue[] = []): Promise<RunResult> {
    const statement = this.db.prepare(sql);
    try {
      statement.bind(params as SqlValue[]);
      statement.step();
    } finally {
      statement.free();
    }
    const changes = this.db.getRowsModified();
    const result = this.db.exec('SELECT last_insert_rowid() AS id');
    const lastInsertRowId = Number(result[0]?.values[0]?.[0] ?? 0);
    this.notify();
    return { changes, lastInsertRowId };
  }

  async all<T>(sql: string, params: readonly SqlValue[] = []): Promise<T[]> {
    const statement = this.db.prepare(sql);
    const rows: T[] = [];
    try {
      statement.bind(params as SqlValue[]);
      while (statement.step()) rows.push(statement.getAsObject() as T);
    } finally {
      statement.free();
    }
    return rows;
  }

  async get<T>(sql: string, params: readonly SqlValue[] = []): Promise<T | undefined> {
    const rows = await this.all<T>(sql, params);
    return rows[0];
  }

  async transaction<T>(fn: (tx: SqlDriver) => Promise<T>): Promise<T> {
    const savepoint = `sp_${this.depth}`;
    if (this.depth === 0) this.db.run('BEGIN IMMEDIATE');
    else this.db.run(`SAVEPOINT ${savepoint}`);
    this.depth += 1;
    try {
      const result = await fn(this);
      this.depth -= 1;
      if (this.depth === 0) this.db.run('COMMIT');
      else this.db.run(`RELEASE ${savepoint}`);
      this.notify();
      return result;
    } catch (error) {
      this.depth -= 1;
      if (this.depth === 0) this.db.run('ROLLBACK');
      else this.db.run(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
      throw error;
    }
  }

  async exportBytes(): Promise<Uint8Array> {
    return this.db.export();
  }

  async close(): Promise<void> {
    this.db.close();
  }
}
