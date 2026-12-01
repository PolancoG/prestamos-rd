/**
 * Money utilities.
 *
 * Every monetary value in this application is an integer number of cents
 * (`Cents`). Floating point is never used to store or accumulate money.
 * Rate multiplications are performed with BigInt so that large balances cannot
 * lose precision.
 */

export type Cents = number;

export const BPS_DENOMINATOR = 10_000n;

export function isCents(value: unknown): value is Cents {
  return typeof value === 'number' && Number.isSafeInteger(value);
}

export function assertCents(value: unknown, label = 'monto'): asserts value is Cents {
  if (!isCents(value)) {
    throw new Error(`${label} inválido: se esperaba un entero de centavos`);
  }
}

/**
 * Multiplies an amount in cents by a rate expressed in basis points
 * (1 bp = 0.01%). Rounds half away from zero, which is the convention used by
 * the amortization engine for every individual row.
 */
export function mulBps(cents: Cents, bps: number): Cents {
  assertCents(cents, 'monto');
  if (!Number.isSafeInteger(bps)) throw new Error('tasa inválida');
  const numerator = BigInt(cents) * BigInt(bps);
  let quotient = numerator / BPS_DENOMINATOR;
  const remainder = numerator % BPS_DENOMINATOR;
  if (remainder !== 0n) {
    const absRemainder = remainder < 0n ? -remainder : remainder;
    if (absRemainder * 2n >= BPS_DENOMINATOR) {
      quotient += numerator < 0n ? -1n : 1n;
    }
  }
  return Number(quotient);
}

/** Converts a percentage such as 10 (meaning 10%) into basis points (1000). */
export function percentToBps(percent: number): number {
  return Math.round(percent * 100);
}

export function bpsToPercent(bps: number): number {
  return bps / 100;
}

export function sumCents(values: readonly Cents[]): Cents {
  let total = 0;
  for (const value of values) {
    assertCents(value);
    total += value;
  }
  return total;
}

/**
 * Splits `total` across `weights` so that the parts add up exactly to `total`.
 * Remainder cents are assigned to the earliest parts, which is the convention
 * used for installments (the loan is amortized a few cents faster).
 */
export function allocateByWeights(total: Cents, weights: readonly number[]): Cents[] {
  assertCents(total);
  if (weights.length === 0) {
    if (total !== 0) throw new Error('no se puede repartir un monto sin pesos');
    return [];
  }
  const weightTotal = weights.reduce((acc, w) => acc + w, 0);
  if (weightTotal <= 0) throw new Error('los pesos deben ser positivos');
  const parts: Cents[] = [];
  let cumulative = 0;
  let previous = 0;
  for (let index = 0; index < weights.length; index++) {
    cumulative += weights[index];
    const target =
      index === weights.length - 1
        ? total
        : Math.ceil((total * cumulative) / weightTotal);
    parts.push(target - previous);
    previous = target;
  }
  return parts;
}

/**
 * Parses user input into cents. Accepts "RD$ 1,234.56", "1234,56", "1.234,56"
 * and plain "1500". Ambiguous single separators followed by exactly three
 * digits are treated as thousands separators, everything else with one or two
 * trailing digits is treated as decimals.
 */
export function parseAmount(input: string): Cents | null {
  if (typeof input !== 'string') return null;
  let text = input.trim().replace(/\s+/g, '');
  text = text.replace(/RD\$|DOP|US\$|USD|EUR|€/gi, '');
  if (!text) return null;
  if (!/^-?[\d.,]+$/.test(text)) return null;

  let negative = false;
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  }
  if (text.startsWith('+')) text = text.slice(1);
  if (!text) return null;

  const lastDot = text.lastIndexOf('.');
  const lastComma = text.lastIndexOf(',');
  let decimalSeparator: '.' | ',' | null = null;

  if (lastDot >= 0 && lastComma >= 0) {
    decimalSeparator = lastDot > lastComma ? '.' : ',';
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? '.' : ',';
    const parts = text.split(sep);
    if (parts.length === 2) {
      const decimals = parts[1];
      // "0.005" is unambiguously a decimal amount, never 5 pesos.
      if (parts[0] === '0' && decimals.length > 0 && decimals.length <= 6) decimalSeparator = sep;
      else if (decimals.length > 0 && decimals.length <= 2) decimalSeparator = sep;
      else if (decimals.length > 3) decimalSeparator = sep;
    }
  }

  const validGrouping = (value: string): boolean => {
    const groups = value.split(/[.,]/);
    if (groups.some((group) => !/^\d*$/.test(group))) return false;
    if (groups.length === 1) return groups[0].length > 0;
    if (groups[0].length === 0 || groups[0].length > 3) return false;
    return groups.slice(1).every((group) => group.length === 3);
  };

  if (decimalSeparator) {
    const rawInteger = text.slice(0, text.lastIndexOf(decimalSeparator));
    if (rawInteger && !validGrouping(rawInteger)) return null;
  } else if (/[.,]/.test(text) && !validGrouping(text)) {
    return null;
  }

  let integerPart = text;
  let fractionPart = '';
  if (decimalSeparator) {
    const idx = text.lastIndexOf(decimalSeparator);
    integerPart = text.slice(0, idx);
    fractionPart = text.slice(idx + 1);
  }
  integerPart = integerPart.replace(/[.,]/g, '');
  fractionPart = fractionPart.replace(/[^\d]/g, '');
  if (!integerPart && !fractionPart) return null;
  if (!/^\d*$/.test(integerPart) || !/^\d*$/.test(fractionPart)) return null;

  let roundUp = false;
  if (fractionPart.length > 2) roundUp = Number(fractionPart[2]) >= 5;
  fractionPart = (fractionPart + '00').slice(0, 2);
  const whole = integerPart === '' ? 0n : BigInt(integerPart);
  const fraction = BigInt(fractionPart || '0');
  let cents = Number(whole * 100n + fraction);
  if (roundUp) cents += 1;
  if (!Number.isSafeInteger(cents)) return null;
  return negative ? -cents : cents;
}

const currencyFormatters = new Map<string, Intl.NumberFormat>();

function currencyFormatter(locale: string, currency: string): Intl.NumberFormat {
  const key = `${locale}|${currency}`;
  let formatter = currencyFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    currencyFormatters.set(key, formatter);
  }
  return formatter;
}

export interface MoneyFormatOptions {
  locale?: string;
  currency?: string;
  showSign?: boolean;
}

export function formatMoney(cents: Cents, options: MoneyFormatOptions = {}): string {
  assertCents(cents);
  const { locale = 'es-DO', currency = 'DOP', showSign = false } = options;
  const value = cents / 100;
  const formatted = currencyFormatter(locale, currency).format(value);
  if (showSign && cents > 0) return `+${formatted}`;
  return formatted;
}

/** Compact display for dashboards: RD$1.2 M, RD$850.4 K. */
export function formatMoneyCompact(cents: Cents, options: MoneyFormatOptions = {}): string {
  assertCents(cents);
  const { locale = 'es-DO', currency = 'DOP' } = options;
  const abs = Math.abs(cents);
  const sign = cents < 0 ? '-' : '';
  const symbol = new Intl.NumberFormat(locale, { style: 'currency', currency })
    .formatToParts(0)
    .filter((part) => part.type === 'currency')
    .map((part) => part.value)
    .join('');
  if (abs >= 100_000_000) return `${sign}${symbol}${(abs / 100_000_000).toFixed(1)} M`;
  if (abs >= 100_000) return `${sign}${symbol}${(abs / 100_000).toFixed(1)} K`;
  return formatMoney(cents, options);
}

export function formatNumber(value: number, locale = 'es-DO'): string {
  return new Intl.NumberFormat(locale).format(value);
}

export function formatPercent(value: number, decimals = 2, locale = 'es-DO'): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(value) + '%';
}

/** Safe ratio helper returning 0 when the denominator is zero. */
export function ratio(numerator: number, denominator: number): number {
  if (!denominator) return 0;
  return numerator / denominator;
}
