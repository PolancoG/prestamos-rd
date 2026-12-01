/**
 * Calendar utilities.
 *
 * Due dates and business dates are stored as `YYYY-MM-DD` strings. All
 * arithmetic is done in UTC so that daylight saving changes or the device
 * timezone can never shift a due date by one day. Timestamps (audit, payments)
 * are stored as full ISO-8601 strings in UTC.
 */

export type ISODate = string;
export type ISODateTime = string;

export type Frequency = 'daily' | 'weekly' | 'biweekly' | 'monthly';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function isValidISODate(value: unknown): value is ISODate {
  if (typeof value !== 'string') return false;
  const match = DATE_RE.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2200) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function assertISODate(value: unknown, label = 'fecha'): asserts value is ISODate {
  if (!isValidISODate(value)) throw new Error(`${label} inválida: se esperaba YYYY-MM-DD`);
}

export function parseISODate(value: ISODate): Date {
  assertISODate(value);
  const [year, month, day] = value.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

export function toISODate(date: Date): ISODate {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Business day on the device (local calendar), not UTC. */
export function todayLocalISO(now: Date = new Date()): ISODate {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function nowISO(): ISODateTime {
  return new Date().toISOString();
}

/**
 * Calendar date on the device for a UTC instant.
 *
 * Timestamps are stored as UTC ISO-8601 strings, but a payment made at
 * 23:00 in Santo Domingo must show as the local day, not the next UTC day.
 */
export function localDateOf(instant: ISODateTime): ISODate {
  const date = new Date(instant);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export function addDays(value: ISODate, days: number): ISODate {
  const date = parseISODate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return toISODate(date);
}

export function addMonths(value: ISODate, months: number): ISODate {
  const date = parseISODate(value);
  const day = date.getUTCDate();
  const targetMonth = date.getUTCMonth() + months;
  const year = date.getUTCFullYear() + Math.floor(targetMonth / 12);
  const month = ((targetMonth % 12) + 12) % 12;
  const clampedDay = Math.min(day, daysInMonth(year, month + 1));
  return toISODate(new Date(Date.UTC(year, month, clampedDay)));
}

export function addFrequency(value: ISODate, frequency: Frequency, count = 1): ISODate {
  switch (frequency) {
    case 'daily':
      return addDays(value, count);
    case 'weekly':
      return addDays(value, 7 * count);
    case 'biweekly':
      return addDays(value, 14 * count);
    case 'monthly':
      return addMonths(value, count);
    default:
      throw new Error(`frecuencia desconocida: ${String(frequency)}`);
  }
}

export function diffDays(from: ISODate, to: ISODate): number {
  return Math.round((parseISODate(to).getTime() - parseISODate(from).getTime()) / DAY_MS);
}

export function daysOverdue(dueDate: ISODate, asOf: ISODate): number {
  return Math.max(0, diffDays(dueDate, asOf));
}

export function compareISODate(a: ISODate, b: ISODate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isBefore(a: ISODate, b: ISODate): boolean {
  return a < b;
}

export function isAfter(a: ISODate, b: ISODate): boolean {
  return a > b;
}

export function isSameOrBefore(a: ISODate, b: ISODate): boolean {
  return a <= b;
}

/** 1-based installment date: the first row falls on `firstDueDate`. */
export function scheduleDate(firstDueDate: ISODate, frequency: Frequency, installmentNumber: number): ISODate {
  if (!Number.isInteger(installmentNumber) || installmentNumber < 1) {
    throw new Error('el número de cuota debe ser un entero positivo');
  }
  return addFrequency(firstDueDate, frequency, installmentNumber - 1);
}

export function formatDateEs(value: ISODate): string {
  assertISODate(value);
  const [year, month, day] = value.split('-');
  return `${day}/${month}/${year}`;
}

export function formatDateLongEs(value: ISODate): string {
  const date = parseISODate(value);
  return new Intl.DateTimeFormat('es-DO', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function formatDateTimeEs(value: ISODateTime): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-DO', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatTimeEs(value: ISODateTime): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('es-DO', { hour: '2-digit', minute: '2-digit' }).format(date);
}

export function monthKey(value: ISODate): string {
  assertISODate(value);
  return value.slice(0, 7);
}

export function startOfMonthISO(value: ISODate): ISODate {
  return `${monthKey(value)}-01`;
}

export function endOfMonthISO(value: ISODate): ISODate {
  const [year, month] = monthKey(value).split('-').map(Number);
  return `${monthKey(value)}-${String(daysInMonth(year, month)).padStart(2, '0')}`;
}

export function startOfYearISO(value: ISODate): ISODate {
  return `${value.slice(0, 4)}-01-01`;
}

export function eachDay(from: ISODate, to: ISODate): ISODate[] {
  const days = diffDays(from, to);
  if (days < 0) return [];
  const result: ISODate[] = [];
  for (let index = 0; index <= days; index++) result.push(addDays(from, index));
  return result;
}

export function lastNMonthKeys(count: number, asOf: ISODate): string[] {
  const keys: string[] = [];
  for (let index = count - 1; index >= 0; index--) {
    keys.push(monthKey(addMonths(asOf, -index)));
  }
  return keys;
}

export function ageOn(birthDate: ISODate, asOf: ISODate): number {
  assertISODate(birthDate);
  assertISODate(asOf);
  let age = Number(asOf.slice(0, 4)) - Number(birthDate.slice(0, 4));
  const monthDiff = Number(asOf.slice(5, 7)) - Number(birthDate.slice(5, 7));
  if (monthDiff < 0 || (monthDiff === 0 && Number(asOf.slice(8, 10)) < Number(birthDate.slice(8, 10)))) {
    age -= 1;
  }
  return age;
}

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  daily: 'Diaria',
  weekly: 'Semanal',
  biweekly: 'Quincenal',
  monthly: 'Mensual',
};

export const FREQUENCY_PERIODS_PER_YEAR: Record<Frequency, number> = {
  daily: 365,
  weekly: 52,
  biweekly: 26,
  monthly: 12,
};

export function formatFrequency(frequency: Frequency): string {
  return FREQUENCY_LABELS[frequency] ?? frequency;
}

export function isValidFrequency(value: unknown): value is Frequency {
  return value === 'daily' || value === 'weekly' || value === 'biweekly' || value === 'monthly';
}
