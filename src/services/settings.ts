import type { AllocationBucket } from '../core/allocation';
import { settingsInputSchema } from '../core/validation';

export interface AppSettings {
  businessName: string;
  rnc: string;
  address: string;
  phone: string;
  email: string;
  currency: 'DOP' | 'USD';
  locale: 'es-DO' | 'es-MX' | 'es-CO';
  requireSignature: boolean;
  requireIdVerification: boolean;
  defaultMoraDailyRateBps: number;
  defaultMoraGraceDays: number;
  defaultMoraCapBps: number;
  defaultLateFeeCents: number;
  receiptFooter: string;
  contractClauses: string;
  allocationOrder: AllocationBucket[];
}

export const DEFAULT_SETTINGS: AppSettings = {
  businessName: 'Mi Negocio de Préstamos',
  rnc: '',
  address: '',
  phone: '',
  email: '',
  currency: 'DOP',
  locale: 'es-DO',
  requireSignature: true,
  requireIdVerification: true,
  defaultMoraDailyRateBps: 100,
  defaultMoraGraceDays: 0,
  defaultMoraCapBps: 0,
  defaultLateFeeCents: 0,
  receiptFooter: 'Gracias por su pago.',
  contractClauses: '',
  allocationOrder: ['mora', 'interest', 'fee', 'principal'],
};

/**
 * Parses settings stored as JSON. A corrupted row must not brick the app, but
 * it must not silently weaken security defaults either, so an unparseable or
 * invalid value falls back to the documented defaults.
 */
export function parseSettings(raw: string): AppSettings {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
  if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };
  const merged = { ...DEFAULT_SETTINGS, ...(parsed as Record<string, unknown>) };
  const result = settingsInputSchema.safeParse(merged);
  if (!result.success) return { ...DEFAULT_SETTINGS };
  return { ...merged, ...result.data } as AppSettings;
}
