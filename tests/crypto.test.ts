import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  bytesToBase64,
  canonicalJson,
  checkPasswordStrength,
  decryptString,
  encryptString,
  hashPassword,
  hmacSha256Hex,
  randomBytes,
  sha256Hex,
  timingSafeEqual,
  verifyPassword,
} from '../src/core/crypto';

describe('password hashing', () => {
  it('verifies the right password and rejects the wrong one', async () => {
    const stored = await hashPassword('C0rr3ct-Horse!');
    expect(stored.startsWith('pbkdf2-sha256$310000$')).toBe(true);
    expect(await verifyPassword('C0rr3ct-Horse!', stored)).toBe(true);
    expect(await verifyPassword('wrong-password', stored)).toBe(false);
  });

  it('uses a unique salt for every hash', async () => {
    const a = await hashPassword('SamePassword1!');
    const b = await hashPassword('SamePassword1!');
    expect(a).not.toBe(b);
    expect(await verifyPassword('SamePassword1!', a)).toBe(true);
    expect(await verifyPassword('SamePassword1!', b)).toBe(true);
  });

  it('rejects tampered, malformed and absurd-iteration hashes', async () => {
    const stored = await hashPassword('AnotherPassword1!');
    const parts = stored.split('$');
    parts[3] = bytesToBase64(randomBytes(32));
    expect(await verifyPassword('AnotherPassword1!', parts.join('$'))).toBe(false);
    expect(await verifyPassword('x', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('x', 'pbkdf2-sha256$999999999$AAAA$AAAA')).toBe(false);
  });
});

describe('field encryption', () => {
  const key = randomBytes(32);

  it('round-trips Spanish text and emoji', async () => {
    const plaintext = 'Cédula 402-1234567-8 — José Núñez ✅';
    const payload = await encryptString(plaintext, key);
    expect(payload.startsWith('v1.')).toBe(true);
    expect(payload).not.toContain('José');
    expect(await decryptString(payload, key)).toBe(plaintext);
  });

  it('produces a different ciphertext each time (random IV)', async () => {
    const a = await encryptString('same', key);
    const b = await encryptString('same', key);
    expect(a).not.toBe(b);
  });

  it('detects tampering and wrong keys', async () => {
    const payload = await encryptString('sensitive', key);
    const parts = payload.split('.');
    const last = parts[2];
    parts[2] = `${last.slice(0, -2)}${last.endsWith('A') ? 'B' : 'A'}${last.slice(-1)}`;
    await expect(decryptString(parts.join('.'), key)).rejects.toThrow();
    await expect(decryptString(payload, randomBytes(32))).rejects.toThrow();
    await expect(decryptString('v1.bad', key)).rejects.toThrow();
  });
});

describe('hashing and comparison', () => {
  it('computes stable SHA-256 and HMAC values', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const key = randomBytes(32);
    const a = await hmacSha256Hex(key, '402-1234567-8');
    const b = await hmacSha256Hex(key, '402-1234567-8');
    const c = await hmacSha256Hex(key, '402-1234567-9');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toHaveLength(64);
  });

  it('compares in constant time semantics', () => {
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
  });

  it('serializes objects deterministically', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } })).toBe(
      canonicalJson({ a: { c: [3, { e: 5, f: 4 }], d: 2 }, b: 1 }),
    );
    expect(canonicalJson({ a: undefined, b: 1 })).toBe('{"b":1}');
  });

  it('round-trips base64', () => {
    const bytes = randomBytes(50);
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
    expect(bytesToBase64(new Uint8Array([0, 1, 2, 253, 254, 255]))).toBe('AAEC/f7/');
  });
});

describe('password policy', () => {
  it('accepts strong passwords', () => {
    expect(checkPasswordStrength('Abcdef1234').ok).toBe(true);
    expect(checkPasswordStrength('Tr3s-Lobos!2026').ok).toBe(true);
  });

  it('rejects short, common and username-based passwords', () => {
    expect(checkPasswordStrength('Ab1!').ok).toBe(false);
    expect(checkPasswordStrength('password123').ok).toBe(false);
    expect(checkPasswordStrength('juanPerez1!', 'juanperez').ok).toBe(false);
    expect(checkPasswordStrength('Aaaabbbb1!').ok).toBe(false);
  });

  it('reports a score', () => {
    expect(checkPasswordStrength('Abcdef1234!').score).toBeGreaterThanOrEqual(3);
  });
});
