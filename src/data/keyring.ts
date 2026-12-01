import { bytesToBase64, base64ToBytes, generateSecret, randomBytes } from '../core/crypto';
import { IntegrityError } from '../core/errors';
import type { SecretStore } from './secret-store';

/**
 * Long-lived key material for the installation.
 *
 * - `fieldKey`  AES-256-GCM key for sensitive columns (documents, phones, ...).
 * - `lookupKey` HMAC-SHA-256 key for blind indexes (exact match on a document).
 * - `dbPassphrase` SQLCipher passphrase for the SQLite file on Android.
 *
 * Keeping the lookup key separate from the encryption key means an attacker who
 * can compute hashes cannot decrypt the values and vice versa.
 */
export interface KeyMaterial {
  readonly fieldKey: Uint8Array;
  readonly lookupKey: Uint8Array;
  readonly dbPassphrase: string;
}

interface StoredKeyMaterial {
  version: 1;
  fieldKey: string;
  lookupKey: string;
  dbPassphrase: string;
}

const KEY_FIELD = 'device.field-key.v1';
const KEY_LOOKUP = 'device.lookup-key.v1';
const KEY_DB = 'device.db-passphrase.v1';

function decodeKey(label: string, encoded: string): Uint8Array {
  const bytes = base64ToBytes(encoded);
  if (bytes.length !== 32) {
    throw new IntegrityError(`La clave ${label} del dispositivo está dañada.`);
  }
  return bytes;
}

async function readOrCreate(store: SecretStore, key: string, factory: () => string): Promise<{ value: string; created: boolean }> {
  const existing = await store.get(key);
  if (existing) return { value: existing, created: false };
  const value = factory();
  await store.set(key, value);
  return { value, created: true };
}

/**
 * Loads the installation keys, creating them on first run.
 *
 * A partially provisioned keyring (some keys present, others missing) is
 * treated as tampering/corruption: silently generating a new field key would
 * make every existing encrypted value unreadable.
 */
export async function loadOrCreateKeys(store: SecretStore): Promise<KeyMaterial> {
  const field = await readOrCreate(store, KEY_FIELD, () => bytesToBase64(randomBytes(32)));
  const lookup = await readOrCreate(store, KEY_LOOKUP, () => bytesToBase64(randomBytes(32)));
  const passphrase = await readOrCreate(store, KEY_DB, () => generateSecret(32));

  const createdCount = [field.created, lookup.created, passphrase.created].filter(Boolean).length;
  if (createdCount > 0 && createdCount < 3) {
    throw new IntegrityError(
      'El llavero del dispositivo está incompleto. Restaure una copia de seguridad o reinstale la aplicación.',
    );
  }

  return {
    fieldKey: decodeKey('de campos', field.value),
    lookupKey: decodeKey('de búsqueda', lookup.value),
    dbPassphrase: passphrase.value,
  };
}

/** Serializes the keyring for a backup file (already encrypted by the caller). */
export function exportKeyMaterial(material: KeyMaterial): StoredKeyMaterial {
  return {
    version: 1,
    fieldKey: bytesToBase64(material.fieldKey),
    lookupKey: bytesToBase64(material.lookupKey),
    dbPassphrase: material.dbPassphrase,
  };
}

export async function importKeyMaterial(store: SecretStore, stored: StoredKeyMaterial): Promise<KeyMaterial> {
  if (stored?.version !== 1) throw new IntegrityError('Copia de seguridad con formato desconocido.');
  const material: KeyMaterial = {
    fieldKey: decodeKey('de campos', stored.fieldKey),
    lookupKey: decodeKey('de búsqueda', stored.lookupKey),
    dbPassphrase: stored.dbPassphrase,
  };
  await store.set(KEY_FIELD, stored.fieldKey);
  await store.set(KEY_LOOKUP, stored.lookupKey);
  await store.set(KEY_DB, stored.dbPassphrase);
  return material;
}

/** True when this installation already has a keyring (i.e. it was set up). */
export async function hasKeyring(store: SecretStore): Promise<boolean> {
  return Boolean(await store.get(KEY_FIELD));
}
