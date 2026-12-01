import { describe, expect, it } from 'vitest';
import {
  cleanMultiline,
  cleanText,
  clientInputSchema,
  formatCedula,
  isValidCedula,
  isValidPhone,
  loanInputSchema,
  normalizeDocument,
  normalizePhone,
  paymentInputSchema,
  settingsInputSchema,
  usernameSchema,
  userCreateSchema,
} from '../src/core/validation';

const validClient = {
  firstName: 'José',
  lastName: 'Núñez',
  docType: 'cedula' as const,
  docNumber: '402-1234567-8',
  phone: '809-555-1234',
  address: 'Calle Duarte 45, Santo Domingo',
  lat: 18.4861,
  lng: -69.9312,
  references: [{ name: 'María Pérez', relationship: 'Madre', phone: '829-555-0000' }],
};

describe('Dominican documents', () => {
  it('validates the cédula check digit', () => {
    expect(isValidCedula('402-1234567-8')).toBe(true);
    expect(isValidCedula('00112345673')).toBe(true);
    expect(isValidCedula('402-1234567-0')).toBe(false);
    expect(isValidCedula('11111111111')).toBe(false);
    expect(isValidCedula('123')).toBe(false);
  });

  it('normalizes and formats documents', () => {
    expect(normalizeDocument('cedula', '402-1234567-8')).toBe('40212345678');
    expect(normalizeDocument('passport', ' ab 123 ')).toBe('AB123');
    expect(formatCedula('40212345678')).toBe('402-1234567-8');
  });
});

describe('phone numbers', () => {
  it('normalizes Dominican numbers to E.164', () => {
    expect(normalizePhone('809-555-1234')).toBe('+18095551234');
    expect(normalizePhone('(829) 555 0000')).toBe('+18295550000');
    expect(normalizePhone('+1 849 555 1111')).toBe('+18495551111');
  });

  it('rejects invalid numbers', () => {
    expect(isValidPhone('123')).toBe(false);
    expect(isValidPhone('555-1234')).toBe(false);
    expect(isValidPhone('+34 600 123 456')).toBe(true);
  });
});

describe('text sanitization', () => {
  it('removes control and bidi characters and collapses whitespace', () => {
    expect(cleanText('  Juan\u0000\u001b  Pérez  ', 60)).toBe('Juan Pérez');
    expect(cleanText('Juan\u202E Pérez', 60)).toBe('Juan Pérez');
    expect(cleanText('a'.repeat(100), 60)).toHaveLength(60);
  });

  it('keeps line breaks in multiline text but removes excess', () => {
    expect(cleanMultiline('Linea 1\r\nLinea 2\n\n\n\nLinea 3', 200)).toBe('Linea 1\nLinea 2\n\nLinea 3');
  });
});

describe('client schema', () => {
  it('accepts a valid client and normalizes fields', () => {
    const result = clientInputSchema.safeParse(validClient);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.phone).toBe('+18095551234');
      expect(result.data.docNumber).toBe('402-1234567-8');
      expect(result.data.references).toHaveLength(1);
    }
  });

  it('rejects an invalid cédula with a field path', () => {
    const result = clientInputSchema.safeParse({ ...validClient, docNumber: '402-1234567-0' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0].path).toContain('docNumber');
    }
  });

  it('rejects incomplete coordinates and future birth dates', () => {
    expect(clientInputSchema.safeParse({ ...validClient, lat: 18.4, lng: undefined }).success).toBe(false);
    expect(clientInputSchema.safeParse({ ...validClient, birthDate: '2999-01-01' }).success).toBe(false);
  });

  it('stores hostile strings as inert text (no HTML interpretation here)', () => {
    const result = clientInputSchema.safeParse({ ...validClient, firstName: '<script>alert(1)</script>' });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.firstName).toContain('<script>');
  });
});

describe('loan schema', () => {
  const loan = {
    clientId: 'cli_1',
    principalCents: 100_000,
    rateBps: 1000,
    method: 'flat' as const,
    frequency: 'monthly' as const,
    termPeriods: 12,
    startDate: '2026-01-01',
    firstDueDate: '2026-02-01',
    moraDailyRateBps: 100,
    moraGraceDays: 0,
    moraCapBps: 0,
  };

  it('accepts a valid loan', () => {
    expect(loanInputSchema.safeParse(loan).success).toBe(true);
  });

  it('rejects a first due date before disbursement', () => {
    const result = loanInputSchema.safeParse({ ...loan, firstDueDate: '2025-12-01' });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.some((issue) => issue.path.includes('firstDueDate'))).toBe(true);
  });

  it('rejects fractional cents and absurd rates', () => {
    expect(loanInputSchema.safeParse({ ...loan, principalCents: 100.5 }).success).toBe(false);
    expect(loanInputSchema.safeParse({ ...loan, rateBps: 999_999 }).success).toBe(false);
  });
});

describe('payment schema', () => {
  it('accepts a PNG signature only', () => {
    const base = { loanId: 'loan_1', amountCents: 1000, method: 'cash' as const };
    expect(paymentInputSchema.safeParse({ ...base, signatureDataUrl: 'data:image/png;base64,AAAA' }).success).toBe(true);
    expect(paymentInputSchema.safeParse({ ...base, signatureDataUrl: 'javascript:alert(1)' }).success).toBe(false);
  });
});

describe('users and settings', () => {
  it('normalizes usernames and rejects unsafe characters', () => {
    expect(usernameSchema.parse('Admin.User')).toBe('admin.user');
    expect(usernameSchema.safeParse('a b').success).toBe(false);
    expect(usernameSchema.safeParse('ab').success).toBe(false);
  });

  it('requires a strong enough password on creation', () => {
    const base = { username: 'cajero1', displayName: 'Cajero Uno', role: 'cashier' as const, mustChangePassword: true };
    expect(userCreateSchema.safeParse({ ...base, password: 'Abcdef1234' }).success).toBe(true);
    expect(userCreateSchema.safeParse({ ...base, password: 'short' }).success).toBe(false);
  });

  it('applies safe defaults to settings', () => {
    const result = settingsInputSchema.safeParse({
      businessName: 'Préstamos del Este',
      defaultMoraDailyRateBps: 100,
      defaultMoraGraceDays: 0,
      defaultMoraCapBps: 0,
      defaultLateFeeCents: 0,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.currency).toBe('DOP');
      expect(result.data.requireSignature).toBe(true);
      expect(result.data.allocationOrder).toEqual(['mora', 'interest', 'fee', 'principal']);
    }
  });
});
