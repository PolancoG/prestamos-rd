import { Capacitor } from '@capacitor/core';
import { IntegrityError } from '../core/errors';
import { FieldCipher } from './fields';
import { loadOrCreateKeys, type KeyMaterial } from './keyring';
import { createSecretStore, type SecretStore } from './secret-store';
import { SqlJsDriver } from './sqljs-driver';
import type { SqlDriver } from './driver';
import { REQUIRED_TABLES, SCHEMA_SQL, SCHEMA_VERSION } from './schema';
import { loadDatabaseBlob, saveDatabaseBlob } from './web-store';

export interface OpenDatabaseOptions {
  /** Inject a driver (tests). When omitted the platform driver is used. */
  driver?: SqlDriver;
  /** Inject a secret store (tests). */
  secretStore?: SecretStore;
  /** Disable IndexedDB persistence (tests / ephemeral demo). */
  persist?: boolean;
}

export interface AppDatabase {
  driver: SqlDriver;
  cipher: FieldCipher;
  keys: KeyMaterial;
  /** Persist immediately (no-op for native, where SQLite writes are durable). */
  flush(): Promise<void>;
  close(): Promise<void>;
}

async function tableExists(driver: SqlDriver, table: string): Promise<boolean> {
  const row = await driver.get<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
    [table],
  );
  return Boolean(row);
}

async function readSchemaVersion(driver: SqlDriver): Promise<number> {
  if (!(await tableExists(driver, 'meta'))) return 0;
  const row = await driver.get<{ value: string }>("SELECT value FROM meta WHERE key = 'schema_version'");
  const version = row ? Number(row.value) : 0;
  return Number.isInteger(version) && version >= 0 ? version : 0;
}

async function verifySchema(driver: SqlDriver): Promise<void> {
  for (const table of REQUIRED_TABLES) {
    if (!(await tableExists(driver, table))) {
      throw new IntegrityError(`La base de datos está incompleta (falta la tabla ${table}).`);
    }
  }
}

/**
 * Applies the schema and any pending migrations.
 *
 * Migrations are strictly forward-only. Opening a database written by a newer
 * app version fails loudly instead of silently corrupting financial records.
 */
export async function migrate(driver: SqlDriver): Promise<void> {
  const from = await readSchemaVersion(driver);
  if (from > SCHEMA_VERSION) {
    throw new IntegrityError(
      'La base de datos fue creada por una versión más reciente de la aplicación. Actualice la aplicación.',
    );
  }

  if (from < 1) {
    await driver.exec(SCHEMA_SQL);
    await driver.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [
      'schema_version',
      String(SCHEMA_VERSION),
    ]);
  }

  // Future migrations go here, e.g. if (from < 2) { ... }
  await verifySchema(driver);
}

export async function getMeta(driver: SqlDriver, key: string): Promise<string | null> {
  const row = await driver.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', [key]);
  return row?.value ?? null;
}

export async function setMeta(driver: SqlDriver, key: string, value: string): Promise<void> {
  await driver.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [
    key,
    value,
  ]);
}

/**
 * Opens the application database for the current platform.
 *
 * Android: SQLCipher file, passphrase from the Android Keystore.
 * Web:     sql.js in memory, image persisted to IndexedDB (dev/demo only).
 */
export async function openDatabase(options: OpenDatabaseOptions = {}): Promise<AppDatabase> {
  const secretStore = options.secretStore ?? createSecretStore();
  const keys = await loadOrCreateKeys(secretStore);

  let driver: SqlDriver;
  let persist: () => Promise<void> = async () => {};

  if (options.driver) {
    driver = options.driver;
  } else if (Capacitor.isNativePlatform()) {
    const { CapacitorSqliteDriver } = await import('./capacitor-driver');
    driver = await CapacitorSqliteDriver.open('prestamos', keys.dbPassphrase);
  } else {
    let pending: Promise<void> | null = null;
    const save = async () => {
      pending = saveDatabaseBlob(await driver.exportBytes());
      await pending;
      pending = null;
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (options.persist === false) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void save().catch(() => {
          /* surfaced on explicit flush */
        });
      }, 400);
    };
    const bytes = options.persist === false ? null : await loadDatabaseBlob();
    driver = await SqlJsDriver.open(bytes, schedule);
    persist = async () => {
      if (options.persist === false) return;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      await save();
    };
  }

  // Referential integrity is enforced by the engine, not only by the app.
  await driver.exec('PRAGMA foreign_keys = ON');
  await migrate(driver);

  const cipher = new FieldCipher(keys);

  return {
    driver,
    cipher,
    keys,
    flush: persist,
    close: async () => {
      await persist();
      await driver.close();
    },
  };
}
