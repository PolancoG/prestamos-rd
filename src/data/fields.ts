import {
  decryptJson,
  decryptString,
  encryptJson,
  encryptString,
  hmacSha256Hex,
} from '../core/crypto';
import type { KeyMaterial } from './keyring';

/**
 * Application-level field encryption for personally identifiable data.
 *
 * The database file is already encrypted on Android (SQLCipher), but field
 * encryption is a second, independent layer: a leaked database dump, an
 * unencrypted backup or a compromised SQL console still shows only ciphertext
 * for documents, phones and addresses.
 *
 * Exact-match lookups use an HMAC blind index (`hash`) so that a UNIQUE
 * constraint on the document number still works without storing it in clear.
 */
export class FieldCipher {
  constructor(private readonly keys: KeyMaterial) {}

  async encrypt(value: string): Promise<string> {
    return encryptString(value, this.keys.fieldKey);
  }

  async encryptOptional(value: string | null | undefined): Promise<string | null> {
    if (value === null || value === undefined || value === '') return null;
    return this.encrypt(value);
  }

  async decrypt(payload: string | null | undefined): Promise<string> {
    if (!payload) return '';
    return decryptString(payload, this.keys.fieldKey);
  }

  async decryptOptional(payload: string | null | undefined): Promise<string | null> {
    if (!payload) return null;
    return this.decrypt(payload);
  }

  /** Blind index: deterministic, keyed, and useless without `lookupKey`. */
  async hash(value: string): Promise<string> {
    return hmacSha256Hex(this.keys.lookupKey, value);
  }

  async encryptJson(value: unknown): Promise<string> {
    return encryptJson(value, this.keys.fieldKey);
  }

  async decryptJson<T>(payload: string | null | undefined, fallback: T): Promise<T> {
    if (!payload) return fallback;
    return decryptJson<T>(payload, this.keys.fieldKey, fallback);
  }
}
