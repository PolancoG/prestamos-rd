/**
 * Cryptography helpers built exclusively on WebCrypto.
 *
 * - Passwords: PBKDF2-HMAC-SHA-256, per-user random salt, constant-time compare.
 * - Sensitive fields at rest: AES-256-GCM with a random IV per value and an
 *   authenticated additional-data string (tamper detection).
 * - Lookup of encrypted identifiers: HMAC-SHA-256 with a separate key.
 *
 * No third-party crypto implementation is used.
 */

export const PBKDF2_ITERATIONS = 310_000;
export const PASSWORD_SCHEME = 'pbkdf2-sha256';
const AES_AAD = new TextEncoder().encode('prestamos-rd|field|v1');

function subtle(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) throw new Error('WebCrypto no está disponible en este dispositivo.');
  return cryptoObj.subtle;
}

/** TS 5.9 types Uint8Array over ArrayBufferLike; WebCrypto requires BufferSource. */
function asBufferSource(bytes: Uint8Array): BufferSource {
  return bytes as unknown as BufferSource;
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function bytesToBase64(bytes: Uint8Array): string {
  let output = '';
  let index = 0;
  while (index < bytes.length) {
    const b0 = bytes[index++];
    const b1 = index < bytes.length ? bytes[index++] : undefined;
    const b2 = index < bytes.length ? bytes[index++] : undefined;
    output += B64_ALPHABET[b0 >> 2];
    output += B64_ALPHABET[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    output += b1 === undefined ? '=' : B64_ALPHABET[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    output += b2 === undefined ? '=' : B64_ALPHABET[b2 & 63];
  }
  return output;
}

export function base64ToBytes(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/=]/g, '');
  const output: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    if (char === '=') break;
    const value = B64_ALPHABET.indexOf(char);
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      output.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(output);
}

export function utf8(value: string): Uint8Array {
  return new TextEncoder().encode(value);
}

export function fromUtf8(value: Uint8Array): string {
  return new TextDecoder().decode(value);
}

export function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

export function randomHex(byteLength = 16): string {
  return [...randomBytes(byteLength)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A high-entropy secret suitable for a database/keyring passphrase. */
export function generateSecret(byteLength = 32): string {
  return bytesToBase64(randomBytes(byteLength));
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? utf8(input) : input;
  const digest = await subtle().digest('SHA-256', asBufferSource(data));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Base64(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? utf8(input) : input;
  const digest = await subtle().digest('SHA-256', asBufferSource(data));
  return bytesToBase64(new Uint8Array(digest));
}

export async function hmacSha256Hex(key: Uint8Array, message: string): Promise<string> {
  const cryptoKey = await subtle().importKey('raw', asBufferSource(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await subtle().sign('HMAC', cryptoKey, asBufferSource(utf8(message)));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}

export async function derivePasswordKey(
  password: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS,
): Promise<Uint8Array> {
  const baseKey = await subtle().importKey('raw', asBufferSource(utf8(password)), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle().deriveBits(
    { name: 'PBKDF2', salt: asBufferSource(salt), iterations, hash: 'SHA-256' },
    baseKey,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string, iterations = PBKDF2_ITERATIONS): Promise<string> {
  const salt = randomBytes(16);
  const hash = await derivePasswordKey(password, salt, iterations);
  return `${PASSWORD_SCHEME}$${iterations}$${bytesToBase64(salt)}$${bytesToBase64(hash)}`;
}

export interface ParsedPasswordHash {
  iterations: number;
  salt: Uint8Array;
  hash: Uint8Array;
}

export function parsePasswordHash(stored: string): ParsedPasswordHash | null {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== PASSWORD_SCHEME) return null;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 50_000 || iterations > 2_000_000) return null;
  const salt = base64ToBytes(parts[2]);
  const hash = base64ToBytes(parts[3]);
  if (salt.length < 8 || hash.length !== 32) return null;
  return { iterations, salt, hash };
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parsed = parsePasswordHash(stored);
  if (!parsed) return false;
  try {
    const candidate = await derivePasswordKey(password, parsed.salt, parsed.iterations);
    return timingSafeEqual(candidate, parsed.hash);
  } catch {
    return false;
  }
}

export async function encryptString(plaintext: string, key: Uint8Array): Promise<string> {
  if (key.length !== 32) throw new Error('la clave de cifrado debe tener 32 bytes');
  const iv = randomBytes(12);
  const cryptoKey = await subtle().importKey('raw', asBufferSource(key), 'AES-GCM', false, ['encrypt']);
  const ciphertext = await subtle().encrypt(
    {
      name: 'AES-GCM',
      iv: asBufferSource(iv),
      additionalData: asBufferSource(AES_AAD),
      tagLength: 128,
    },
    cryptoKey,
    asBufferSource(utf8(plaintext)),
  );
  return `v1.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ciphertext))}`;
}

export async function decryptString(payload: string, key: Uint8Array): Promise<string> {
  if (key.length !== 32) throw new Error('la clave de cifrado debe tener 32 bytes');
  const parts = payload.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('dato cifrado con formato inválido');
  const iv = base64ToBytes(parts[1]);
  const ciphertext = base64ToBytes(parts[2]);
  if (iv.length !== 12 || ciphertext.length < 17) throw new Error('dato cifrado con formato inválido');
  try {
    const cryptoKey = await subtle().importKey('raw', asBufferSource(key), 'AES-GCM', false, ['decrypt']);
    const plaintext = await subtle().decrypt(
      {
        name: 'AES-GCM',
        iv: asBufferSource(iv),
        additionalData: asBufferSource(AES_AAD),
        tagLength: 128,
      },
      cryptoKey,
      asBufferSource(ciphertext),
    );
    return fromUtf8(new Uint8Array(plaintext));
  } catch {
    throw new Error('No se pudo descifrar el dato: clave incorrecta o información alterada.');
  }
}

export async function encryptJson(value: unknown, key: Uint8Array): Promise<string> {
  return encryptString(JSON.stringify(value), key);
}

export async function decryptJson<T>(payload: string | null, key: Uint8Array, fallback: T): Promise<T> {
  if (!payload) return fallback;
  try {
    return JSON.parse(await decryptString(payload, key)) as T;
  } catch {
    return fallback;
  }
}

/**
 * Deterministic serialization used for audit hashes. Keys are sorted so the
 * same logical entry always produces the same hash on any device.
 */
export function canonicalJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') return input;
    if (Array.isArray(input)) return input.map(normalize);
    if (input instanceof Date) return input.toISOString();
    const source = input as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (source[key] !== undefined) result[key] = normalize(source[key]);
    }
    return result;
  };
  return JSON.stringify(normalize(value));
}

const COMMON_PASSWORDS = new Set([
  '1234567890',
  '123456789',
  'password',
  'password1',
  'contrasena',
  'contraseña',
  'qwerty123',
  'admin123',
  'administrador',
  'prestamos',
  'prestamos123',
  'dominican1',
  '12345678',
  'abc123456',
  'iloveyou1',
]);

export interface PasswordCheck {
  ok: boolean;
  score: 0 | 1 | 2 | 3 | 4;
  issues: string[];
}

export function checkPasswordStrength(password: string, username?: string): PasswordCheck {
  const issues: string[] = [];
  if (typeof password !== 'string' || password.length < 10) {
    issues.push('Debe tener al menos 10 caracteres.');
  }
  if (password.length > 128) issues.push('No puede superar 128 caracteres.');
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 3) issues.push('Combine mayúsculas, minúsculas, números y símbolos (al menos 3 tipos).');
  if (COMMON_PASSWORDS.has(password.toLowerCase())) issues.push('Esta contraseña es demasiado común.');
  if (username && username.length >= 3 && password.toLowerCase().includes(username.toLowerCase())) {
    issues.push('La contraseña no debe contener el nombre de usuario.');
  }
  if (/(.)\1{3,}/.test(password)) issues.push('Evite caracteres repetidos consecutivos.');
  const lengthScore = password.length >= 16 ? 2 : password.length >= 12 ? 1 : 0;
  const score = Math.max(0, Math.min(4, classes - 1 + lengthScore)) as 0 | 1 | 2 | 3 | 4;
  return { ok: issues.length === 0, score, issues };
}
