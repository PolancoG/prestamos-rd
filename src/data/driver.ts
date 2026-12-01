/**
 * Minimal async SQL driver shared by the web (sql.js) and Android
 * (@capacitor-community/sqlite / SQLCipher) backends.
 *
 * All queries are parameterized. No SQL string is ever built from user input.
 */

export type SqlValue = string | number | null | Uint8Array;

export interface RunResult {
  changes: number;
  lastInsertRowId: number;
}

export interface SqlDriver {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<RunResult>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  get<T>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined>;
  transaction<T>(fn: (tx: SqlDriver) => Promise<T>): Promise<T>;
  exportBytes(): Promise<Uint8Array>;
  close(): Promise<void>;
}

export async function nextCounter(driver: SqlDriver, name: string): Promise<number> {
  const row = await driver.get<{ value: number }>('SELECT value FROM counters WHERE name = ?', [name]);
  if (!row) {
    await driver.run('INSERT INTO counters (name, value) VALUES (?, 1)', [name]);
    return 1;
  }
  const next = row.value + 1;
  await driver.run('UPDATE counters SET value = ? WHERE name = ?', [next, name]);
  return next;
}

export async function readCounter(driver: SqlDriver, name: string): Promise<number> {
  const row = await driver.get<{ value: number }>('SELECT value FROM counters WHERE name = ?', [name]);
  return row?.value ?? 0;
}
