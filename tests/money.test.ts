import { describe, expect, it } from 'vitest';
import {
  allocateByWeights,
  formatMoney,
  formatMoneyCompact,
  mulBps,
  parseAmount,
  percentToBps,
  sumCents,
} from '../src/core/money';

describe('parseAmount', () => {
  it('parses the formats used in the Dominican Republic', () => {
    expect(parseAmount('1,234.56')).toBe(123456);
    expect(parseAmount('1234,56')).toBe(123456);
    expect(parseAmount('1.234,56')).toBe(123456);
    expect(parseAmount('1500')).toBe(150000);
    expect(parseAmount('RD$ 1,000')).toBe(100000);
    expect(parseAmount('  RD$0.05 ')).toBe(5);
    expect(parseAmount('.5')).toBe(50);
    expect(parseAmount('-10.00')).toBe(-1000);
  });

  it('treats a single separator with three digits as thousands', () => {
    expect(parseAmount('1.234')).toBe(123400);
    expect(parseAmount('1,234')).toBe(123400);
  });

  it('rounds more than two decimals half-up', () => {
    expect(parseAmount('12.3456')).toBe(1235);
    expect(parseAmount('12.3444')).toBe(1234);
    expect(parseAmount('0.005')).toBe(1);
  });

  it('rejects garbage and overflow', () => {
    expect(parseAmount('abc')).toBeNull();
    expect(parseAmount('1e10')).toBeNull();
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('1.2.3.4')).toBeNull();
    expect(parseAmount('99999999999999999999')).toBeNull();
  });
});

describe('formatMoney', () => {
  it('formats DOP amounts', () => {
    const text = formatMoney(123456);
    expect(text).toContain('1,234.56');
    expect(text).toContain('RD$');
  });

  it('supports negative values and explicit signs', () => {
    expect(formatMoney(-500)).toContain('5.00');
    expect(formatMoney(500, { showSign: true }).startsWith('+')).toBe(true);
  });

  it('formats compact values', () => {
    expect(formatMoneyCompact(150_000_00)).toContain('150.0 K');
    expect(formatMoneyCompact(250_000_000_00)).toContain('250.0 M');
  });
});

describe('mulBps', () => {
  it('computes percentages exactly', () => {
    expect(mulBps(100_000, 1000)).toBe(10_000);
    expect(mulBps(1, 5000)).toBe(1);
    expect(mulBps(1, 4999)).toBe(0);
    expect(mulBps(-1, 5000)).toBe(-1);
    expect(mulBps(0, 1000)).toBe(0);
  });

  it('handles large balances without precision loss', () => {
    expect(mulBps(9_000_000_000_000, 10_000)).toBe(9_000_000_000_000);
  });

  it('converts percentages to basis points', () => {
    expect(percentToBps(10)).toBe(1000);
    expect(percentToBps(1.5)).toBe(150);
  });
});

describe('allocateByWeights', () => {
  it('distributes the remainder and keeps the total exact', () => {
    expect(allocateByWeights(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocateByWeights(1, [1, 1, 1])).toEqual([1, 0, 0]);
    expect(allocateByWeights(1000, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(1000);
  });

  it('rejects invalid input', () => {
    expect(() => allocateByWeights(100, [])).toThrow();
    expect(() => allocateByWeights(100, [0, 0])).toThrow();
  });
});

describe('sumCents', () => {
  it('sums and validates', () => {
    expect(sumCents([1, 2, 3])).toBe(6);
    expect(() => sumCents([1.5])).toThrow();
  });
});
