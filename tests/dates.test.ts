import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  ageOn,
  daysInMonth,
  diffDays,
  endOfMonthISO,
  formatDateEs,
  isValidISODate,
  lastNMonthKeys,
  scheduleDate,
  startOfMonthISO,
  todayLocalISO,
} from '../src/core/dates';

describe('ISO date validation', () => {
  it('accepts real dates and rejects impossible ones', () => {
    expect(isValidISODate('2026-11-29')).toBe(true);
    expect(isValidISODate('2024-02-29')).toBe(true);
    expect(isValidISODate('2023-02-29')).toBe(false);
    expect(isValidISODate('2026-13-01')).toBe(false);
    expect(isValidISODate('2026-00-10')).toBe(false);
    expect(isValidISODate('29/11/2026')).toBe(false);
    expect(isValidISODate(null)).toBe(false);
  });
});

describe('date arithmetic', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-08', 1)).toBe('2026-03-09');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });

  it('clamps month arithmetic to the last day of the month', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2026-01-31', 13)).toBe('2027-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
  });

  it('computes day differences', () => {
    expect(diffDays('2026-01-01', '2026-01-31')).toBe(30);
    expect(diffDays('2026-01-31', '2026-01-01')).toBe(-30);
    expect(diffDays('2024-02-28', '2024-03-01')).toBe(2);
  });

  it('builds installment dates', () => {
    expect(scheduleDate('2026-01-15', 'monthly', 1)).toBe('2026-01-15');
    expect(scheduleDate('2026-01-15', 'monthly', 3)).toBe('2026-03-15');
    expect(scheduleDate('2026-01-15', 'weekly', 3)).toBe('2026-01-29');
    expect(scheduleDate('2026-01-15', 'biweekly', 2)).toBe('2026-01-29');
    expect(scheduleDate('2026-01-15', 'daily', 10)).toBe('2026-01-24');
    expect(() => scheduleDate('2026-01-15', 'monthly', 0)).toThrow();
  });
});

describe('calendar helpers', () => {
  it('knows month lengths', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2026, 4)).toBe(30);
  });

  it('formats dates for humans', () => {
    expect(formatDateEs('2026-11-29')).toBe('29/11/2026');
  });

  it('computes ages correctly around birthdays', () => {
    expect(ageOn('1990-05-10', '2026-05-09')).toBe(35);
    expect(ageOn('1990-05-10', '2026-05-10')).toBe(36);
    expect(ageOn('1990-05-10', '2026-11-29')).toBe(36);
  });

  it('returns month boundaries and keys', () => {
    expect(startOfMonthISO('2026-11-29')).toBe('2026-11-01');
    expect(endOfMonthISO('2026-11-29')).toBe('2026-11-30');
    expect(endOfMonthISO('2024-02-10')).toBe('2024-02-29');
    expect(lastNMonthKeys(3, '2026-02-15')).toEqual(['2025-12', '2026-01', '2026-02']);
  });

  it('returns today in local calendar format', () => {
    expect(todayLocalISO(new Date(2026, 10, 29, 23, 59))).toBe('2026-11-29');
  });
});
