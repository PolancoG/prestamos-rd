import { z } from 'zod';
import { MAX_RATE_BPS, MAX_TERM_PERIODS } from './interest';
import { isValidISODate, todayLocalISO } from './dates';
import { ValidationError } from './errors';
import { ALLOCATION_BUCKETS, type AllocationBucket } from './allocation';
import { ROLES } from './rbac';

/**
 * Input validation and normalization. Every write goes through one of these
 * schemas in the service layer, regardless of what the UI already checked.
 */

const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const BIDI_CONTROLS = /[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

export function cleanText(input: string, maxLength: number): string {
  return input
    .normalize('NFC')
    .replace(CONTROL_CHARS, '')
    .replace(BIDI_CONTROLS, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function cleanMultiline(input: string, maxLength: number): string {
  return input
    .normalize('NFC')
    .replace(CONTROL_CHARS, '')
    .replace(BIDI_CONTROLS, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength);
}

const requiredText = (max: number, label: string) =>
  z
    .string({ error: `${label} es requerido` })
    .max(max * 3, `${label} es demasiado largo`)
    .transform((value) => cleanText(value, max))
    .refine((value) => value.length >= 2, `${label} es requerido`);

const optionalText = (max: number) =>
  z
    .string()
    .max(max * 3)
    .optional()
    .transform((value) => (value ? cleanText(value, max) : ''));

const requiredMultiline = (max: number, label: string) =>
  z
    .string()
    .max(max * 3, `${label} es demasiado largo`)
    .transform((value) => cleanMultiline(value, max))
    .refine((value) => value.length >= 2, `${label} es requerido`);

export const isoDateSchema = z.string().refine(isValidISODate, 'Fecha inválida');

export const centsSchema = z
  .number()
  .int('El monto debe tener como máximo dos decimales')
  .min(0, 'El monto no puede ser negativo')
  .max(10_000_000_000, 'El monto excede el máximo permitido');

export const positiveCentsSchema = centsSchema.refine((value) => value > 0, 'El monto debe ser mayor que cero');

export function normalizeDocument(docType: string, input: string): string {
  const text = input.trim();
  if (docType === 'cedula' || docType === 'rnc') return text.replace(/\D/g, '');
  return text.replace(/\s+/g, '').toUpperCase();
}

/**
 * Dominican cédula check digit (modulo 10, alternating weights 1 and 2).
 * This catches typos before a loan is disbursed to the wrong person.
 */
export function isValidCedula(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;
  let sum = 0;
  for (let index = 0; index < 10; index++) {
    let product = Number(digits[index]) * (index % 2 === 0 ? 1 : 2);
    if (product > 9) product -= 9;
    sum += product;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(digits[10]);
}

export function normalizePhone(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 10 && /^(809|829|849)/.test(digits)) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (input.trim().startsWith('+')) return `+${digits}`;
  return digits;
}

export function isValidPhone(input: string): boolean {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 10 && /^(809|829|849)/.test(digits)) return true;
  if (digits.length === 11 && digits.startsWith('1')) return true;
  if (input.trim().startsWith('+')) return /^\+\d{8,15}$/.test(`+${digits}`);
  return false;
}

export function formatCedula(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length !== 11) return value;
  return `${digits.slice(0, 3)}-${digits.slice(3, 10)}-${digits.slice(10)}`;
}

export const phoneSchema = z
  .string({ error: 'El teléfono es requerido' })
  .max(30)
  .transform((value) => normalizePhone(value))
  .refine((value) => isValidPhone(value), 'Teléfono inválido (use 809/829/849 o +código de país)');

export const optionalPhoneSchema = z
  .string()
  .max(30)
  .optional()
  .transform((value) => (value && value.trim() ? normalizePhone(value) : ''))
  .refine((value) => value === '' || isValidPhone(value), 'Teléfono inválido');

export const emailSchema = z
  .string()
  .max(120)
  .optional()
  .transform((value) => (value ? value.trim().toLowerCase() : ''))
  .refine((value) => value === '' || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value), 'Correo inválido');

export const referenceSchema = z.object({
  name: requiredText(80, 'Nombre de la referencia'),
  relationship: requiredText(40, 'Parentesco'),
  phone: phoneSchema,
  address: optionalText(160),
});

export type ReferenceInput = z.infer<typeof referenceSchema>;

export const clientInputSchema = z
  .object({
    firstName: requiredText(60, 'El nombre'),
    lastName: requiredText(60, 'El apellido'),
    docType: z.enum(['cedula', 'passport', 'rnc', 'other']),
    docNumber: z.string().min(3, 'Documento inválido').max(40, 'Documento inválido'),
    phone: phoneSchema,
    phoneAlt: optionalPhoneSchema,
    email: emailSchema,
    address: requiredText(200, 'La dirección'),
    sector: optionalText(80),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
    birthDate: isoDateSchema.nullable().optional(),
    occupation: optionalText(80),
    monthlyIncomeCents: centsSchema.nullable().optional(),
    collectorId: z.string().max(64).nullable().optional(),
    references: z.array(referenceSchema).max(5, 'Máximo 5 referencias').default([]),
    notes: optionalText(1000),
  })
  .superRefine((value, ctx) => {
    const document = normalizeDocument(value.docType, value.docNumber);
    if (value.docType === 'cedula' && !isValidCedula(document)) {
      ctx.addIssue({
        code: 'custom',
        path: ['docNumber'],
        message: 'Cédula inválida (revise el dígito verificador).',
      });
    }
    if (value.docType === 'rnc' && !/^\d{9}$/.test(document)) {
      ctx.addIssue({ code: 'custom', path: ['docNumber'], message: 'El RNC debe tener 9 dígitos.' });
    }
    if (value.docType === 'passport' && !/^[A-Z0-9]{6,20}$/.test(document)) {
      ctx.addIssue({ code: 'custom', path: ['docNumber'], message: 'Pasaporte inválido.' });
    }
    if ((value.lat == null) !== (value.lng == null)) {
      ctx.addIssue({ code: 'custom', path: ['lat'], message: 'Ubicación incompleta.' });
    }
    if (value.birthDate && value.birthDate > todayLocalISO()) {
      ctx.addIssue({ code: 'custom', path: ['birthDate'], message: 'Fecha de nacimiento inválida.' });
    }
  });

export type ClientInput = z.input<typeof clientInputSchema>;
export type ClientData = z.infer<typeof clientInputSchema>;

export const loanInputSchema = z
  .object({
    clientId: z.string().min(3).max(80),
    principalCents: positiveCentsSchema,
    rateBps: z.number().int().min(0).max(MAX_RATE_BPS),
    method: z.enum(['flat', 'simple_balance', 'declining']),
    frequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly']),
    termPeriods: z.number().int().min(1).max(MAX_TERM_PERIODS),
    startDate: isoDateSchema,
    firstDueDate: isoDateSchema,
    feeCents: centsSchema.default(0),
    moraDailyRateBps: z.number().int().min(0).max(1000),
    moraGraceDays: z.number().int().min(0).max(60),
    moraCapBps: z.number().int().min(0).max(100_000),
    lateFeeCents: centsSchema.default(0),
    collectorId: z.string().max(64).nullable().optional(),
    purpose: optionalText(200),
    notes: optionalText(1000),
  })
  .superRefine((value, ctx) => {
    if (value.firstDueDate < value.startDate) {
      ctx.addIssue({
        code: 'custom',
        path: ['firstDueDate'],
        message: 'La primera cuota no puede ser anterior al desembolso.',
      });
    }
  });

export type LoanInput = z.input<typeof loanInputSchema>;
export type LoanData = z.infer<typeof loanInputSchema>;

export const paymentMethodSchema = z.enum(['cash', 'transfer', 'card', 'other']);

export const paymentInputSchema = z.object({
  loanId: z.string().min(3).max(80),
  amountCents: positiveCentsSchema,
  method: paymentMethodSchema,
  reference: optionalText(80),
  paidAt: z.string().datetime({ offset: true }).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  signatureDataUrl: z
    .string()
    .max(700_000, 'La firma es demasiado grande')
    .optional()
    .refine(
      (value) => !value || /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value),
      'Formato de firma inválido',
    ),
  note: optionalText(500),
  /** Client-generated key so a double tap cannot post the same payment twice. */
  idempotencyKey: z
    .string()
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, 'Clave de idempotencia inválida')
    .optional(),
  routeId: z.string().max(80).optional(),
});

export type PaymentInput = z.input<typeof paymentInputSchema>;
export type PaymentData = z.infer<typeof paymentInputSchema>;

export const expenseCategories = [
  'transport',
  'salary',
  'rent',
  'utilities',
  'office',
  'fuel',
  'maintenance',
  'taxes',
  'other',
] as const;

export const EXPENSE_CATEGORY_LABELS: Record<(typeof expenseCategories)[number], string> = {
  transport: 'Transporte',
  salary: 'Nómina',
  rent: 'Alquiler',
  utilities: 'Servicios',
  office: 'Oficina',
  fuel: 'Combustible',
  maintenance: 'Mantenimiento',
  taxes: 'Impuestos',
  other: 'Otros',
};

export const expenseInputSchema = z.object({
  expenseDate: isoDateSchema,
  category: z.enum(expenseCategories),
  amountCents: positiveCentsSchema,
  description: requiredText(200, 'La descripción'),
  receiptDataUrl: z
    .string()
    .max(4_000_000)
    .optional()
    .refine(
      (value) => !value || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value),
      'Formato de imagen inválido',
    ),
});

export type ExpenseInput = z.input<typeof expenseInputSchema>;
export type ExpenseData = z.infer<typeof expenseInputSchema>;

export const usernameSchema = z
  .string()
  .min(3, 'El usuario debe tener al menos 3 caracteres')
  .max(32, 'El usuario es demasiado largo')
  .regex(/^[a-zA-Z0-9._-]+$/, 'Solo letras, números, punto, guion y guion bajo')
  .transform((value) => value.toLowerCase());

export const userCreateSchema = z.object({
  username: usernameSchema,
  displayName: requiredText(80, 'El nombre'),
  role: z.enum(ROLES),
  password: z.string().min(10, 'La contraseña debe tener al menos 10 caracteres').max(128),
  mustChangePassword: z.boolean().default(true),
});

export type UserCreateInput = z.input<typeof userCreateSchema>;
export type UserCreateData = z.infer<typeof userCreateSchema>;

export const userUpdateSchema = z.object({
  displayName: requiredText(80, 'El nombre'),
  role: z.enum(ROLES),
  active: z.boolean(),
});

export type UserUpdateInput = z.infer<typeof userUpdateSchema>;

export const passwordChangeSchema = z.object({
  currentPassword: z.string().min(1, 'Ingrese la contraseña actual'),
  newPassword: z.string().min(10, 'La contraseña debe tener al menos 10 caracteres').max(128),
});

export const loginSchema = z.object({
  username: usernameSchema,
  password: z.string().min(1, 'Ingrese la contraseña').max(128),
});

export const allocationOrderSchema = z
  .array(z.enum(ALLOCATION_BUCKETS as unknown as [AllocationBucket, ...AllocationBucket[]]))
  .min(1)
  .max(4);

export const settingsInputSchema = z.object({
  businessName: requiredText(120, 'El nombre del negocio'),
  rnc: optionalText(20),
  address: optionalText(200),
  phone: optionalPhoneSchema,
  email: emailSchema,
  currency: z.enum(['DOP', 'USD']).default('DOP'),
  locale: z.enum(['es-DO', 'es-MX', 'es-CO']).default('es-DO'),
  requireSignature: z.boolean().default(true),
  requireIdVerification: z.boolean().default(true),
  defaultMoraDailyRateBps: z.number().int().min(0).max(1000),
  defaultMoraGraceDays: z.number().int().min(0).max(60),
  defaultMoraCapBps: z.number().int().min(0).max(100_000),
  defaultLateFeeCents: centsSchema,
  receiptFooter: optionalText(300),
  contractClauses: z
    .string()
    .max(20_000)
    .transform((value) => cleanMultiline(value, 20_000))
    .default(''),
  allocationOrder: allocationOrderSchema.default(['mora', 'interest', 'fee', 'principal']),
});

export type SettingsInput = z.input<typeof settingsInputSchema>;
export type SettingsData = z.infer<typeof settingsInputSchema>;

export function validateOrThrow<T>(schema: z.ZodType<T>, input: unknown, label?: string): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => {
      const path = issue.path.join('.');
      return path ? `${path}: ${issue.message}` : issue.message;
    });
    throw new ValidationError(label ? [`${label}: ${issues[0]}`, ...issues.slice(1)] : issues);
  }
  return result.data;
}

export function validateAll<T>(schema: z.ZodType<T>, input: unknown): { ok: true; data: T } | { ok: false; issues: string[] } {
  const result = schema.safeParse(input);
  if (!result.success) {
    return {
      ok: false,
      issues: result.error.issues.map((issue) => issue.message),
    };
  }
  return { ok: true, data: result.data };
}
