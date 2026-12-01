import { describe, expect, it } from 'vitest';
import { SqlJsDriver } from '../src/data/sqljs-driver';
import { MemorySecretStore } from '../src/data/secret-store';
import { loadOrCreateKeys, hasKeyring } from '../src/data/keyring';
import { FieldCipher } from '../src/data/fields';
import { getMeta, migrate, openDatabase } from '../src/data/db';
import { SCHEMA_VERSION } from '../src/data/schema';
import { IntegrityError } from '../src/core/errors';

async function freshDb() {
  const store = new MemorySecretStore();
  const db = await openDatabase({ driver: await SqlJsDriver.open(), secretStore: store, persist: false });
  return { db, store };
}

describe('keyring', () => {
  it('creates three independent 256-bit keys on first run', async () => {
    const store = new MemorySecretStore();
    expect(await hasKeyring(store)).toBe(false);
    const keys = await loadOrCreateKeys(store);
    expect(keys.fieldKey).toHaveLength(32);
    expect(keys.lookupKey).toHaveLength(32);
    expect(keys.dbPassphrase.length).toBeGreaterThanOrEqual(32);
    expect(Array.from(keys.fieldKey)).not.toEqual(Array.from(keys.lookupKey));
    expect(await hasKeyring(store)).toBe(true);
  });

  it('returns the same keys on later runs', async () => {
    const store = new MemorySecretStore();
    const first = await loadOrCreateKeys(store);
    const second = await loadOrCreateKeys(store);
    expect(Array.from(second.fieldKey)).toEqual(Array.from(first.fieldKey));
    expect(second.dbPassphrase).toBe(first.dbPassphrase);
  });

  it('refuses a half-provisioned keyring instead of silently rekeying', async () => {
    const store = new MemorySecretStore();
    await store.set('device.field-key.v1', btoa(String.fromCharCode(...new Uint8Array(32).fill(7))));
    await expect(loadOrCreateKeys(store)).rejects.toBeInstanceOf(IntegrityError);
  });
});

describe('field encryption', () => {
  it('encrypts, decrypts and blind-indexes', async () => {
    const keys = await loadOrCreateKeys(new MemorySecretStore());
    const cipher = new FieldCipher(keys);
    const encrypted = await cipher.encrypt('402-1234567-8');
    expect(encrypted).not.toContain('402');
    expect(await cipher.decrypt(encrypted)).toBe('402-1234567-8');
    const hash = await cipher.hash('40212345678');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await cipher.hash('40212345678')).toBe(hash);
    expect(await cipher.hash('40212345679')).not.toBe(hash);
  });

  it('keeps optional fields null', async () => {
    const cipher = new FieldCipher(await loadOrCreateKeys(new MemorySecretStore()));
    expect(await cipher.encryptOptional('')).toBeNull();
    expect(await cipher.decryptOptional(null)).toBeNull();
  });
});

describe('database bootstrap', () => {
  it('creates the full schema and records the version', async () => {
    const { db } = await freshDb();
    expect(await getMeta(db.driver, 'schema_version')).toBe(String(SCHEMA_VERSION));
    const tables = await db.driver.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name",
    );
    const names = tables.map((row) => row.name);
    expect(names).toContain('clients');
    expect(names).toContain('loans');
    expect(names).toContain('payments');
    expect(names).toContain('audit_log');
    await db.close();
  });

  it('is idempotent', async () => {
    const driver = await SqlJsDriver.open();
    await migrate(driver);
    await migrate(driver);
    expect(await getMeta(driver, 'schema_version')).toBe(String(SCHEMA_VERSION));
    await driver.close();
  });

  it('enforces foreign keys', async () => {
    const { db } = await freshDb();
    await expect(
      db.driver.run(
        "INSERT INTO installments (id, loan_id, number, due_date, principal_cents, interest_cents) VALUES ('i1','missing',1,'2026-01-01',100,0)",
      ),
    ).rejects.toThrow();
    await db.close();
  });

  it('rejects a database from a newer app version', async () => {
    const driver = await SqlJsDriver.open();
    await migrate(driver);
    await driver.run("UPDATE meta SET value = '999' WHERE key = 'schema_version'");
    await expect(migrate(driver)).rejects.toBeInstanceOf(IntegrityError);
    await driver.close();
  });

  it('rolls back a failed transaction completely', async () => {
    const { db } = await freshDb();
    await db.driver.run("INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at) VALUES ('u1','ana','Ana','admin','x','2026-01-01','2026-01-01')");
    await expect(
      db.driver.transaction(async (tx) => {
        await tx.run("INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at) VALUES ('u2','luis','Luis','cashier','x','2026-01-01','2026-01-01')");
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const rows = await db.driver.all<{ id: string }>('SELECT id FROM users ORDER BY id');
    expect(rows.map((row) => row.id)).toEqual(['u1']);
    await db.close();
  });
});

describe('SQL injection resistance', () => {
  it('stores hostile input as inert data', async () => {
    const { db } = await freshDb();
    const hostile = "'; DROP TABLE users; --";
    await db.driver.run(
      "INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
      ['u1', hostile, hostile, 'admin', 'x', '2026-01-01', '2026-01-01'],
    );
    const row = await db.driver.get<{ username: string }>('SELECT username FROM users WHERE id = ?', ['u1']);
    expect(row?.username).toBe(hostile);
    const stillThere = await db.driver.get("SELECT name FROM sqlite_master WHERE name = 'users'");
    expect(stillThere).toBeTruthy();
    await db.close();
  });

  it('does not let a parameter change the query shape', async () => {
    const { db } = await freshDb();
    await db.driver.run(
      "INSERT INTO users (id, username, display_name, role, password_hash, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
      ['u1', 'ana', 'Ana', 'admin', 'x', '2026-01-01', '2026-01-01'],
    );
    const row = await db.driver.get<{ n: number }>(
      'SELECT COUNT(*) AS n FROM users WHERE username = ?',
      ["' OR 1=1 --"],
    );
    expect(row?.n).toBe(0);
    await db.close();
  });
});
