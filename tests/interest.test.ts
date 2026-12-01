import { describe, expect, it } from 'vitest';
import { buildSchedule, quoteLoan, validateLoanTerms, type LoanTerms } from '../src/core/interest';

function terms(overrides: Partial<LoanTerms> = {}): LoanTerms {
  return {
    principalCents: 100_000,
    rateBps: 1000,
    ratePeriod: 'monthly',
    method: 'flat',
    termPeriods: 12,
    firstDueDate: '2026-01-15',
    frequency: 'monthly',
    feeCents: 0,
    ...overrides,
  };
}

describe('flat interest', () => {
  it('charges interest on the original principal every period', () => {
    const schedule = buildSchedule(terms());
    expect(schedule.rows).toHaveLength(12);
    expect(schedule.totalInterestCents).toBe(120_000);
    expect(schedule.totalCents).toBe(220_000);
    expect(schedule.rows.every((row) => row.interestCents === 10_000)).toBe(true);
    expect(schedule.rows.reduce((acc, row) => acc + row.principalCents, 0)).toBe(100_000);
    expect(schedule.rows[11].balanceAfterCents).toBe(0);
  });

  it('distributes rounding remainders exactly', () => {
    const schedule = buildSchedule(
      terms({ principalCents: 100, rateBps: 333, termPeriods: 3, frequency: 'monthly' }),
    );
    const principal = schedule.rows.map((row) => row.principalCents);
    const interest = schedule.rows.map((row) => row.interestCents);
    expect(principal.reduce((a, b) => a + b, 0)).toBe(100);
    expect(interest.reduce((a, b) => a + b, 0)).toBe(10);
    expect(schedule.totalCents).toBe(110);
  });

  it('adds the per-installment fee to every row', () => {
    const schedule = buildSchedule(terms({ termPeriods: 3, feeCents: 500 }));
    expect(schedule.totalFeeCents).toBe(1500);
    expect(schedule.rows[0].totalCents).toBe(schedule.rows[0].principalCents + 10_000 + 500);
  });
});

describe('simple balance interest', () => {
  it('computes interest on the outstanding principal', () => {
    const schedule = buildSchedule(terms({ method: 'simple_balance', termPeriods: 3 }));
    expect(schedule.rows.map((row) => row.interestCents)).toEqual([10_000, 6667, 3333]);
    expect(schedule.totalInterestCents).toBe(20_000);
    expect(schedule.rows.reduce((acc, row) => acc + row.principalCents, 0)).toBe(100_000);
  });
});

describe('declining (French) interest', () => {
  it('produces a constant installment and clears the balance', () => {
    const schedule = buildSchedule(terms({ method: 'declining', termPeriods: 3 }));
    expect(schedule.rows[0].principalCents).toBe(30_211);
    expect(schedule.rows[2].principalCents).toBe(36_557);
    expect(schedule.rows[2].balanceAfterCents).toBe(0);
    expect(schedule.rows.reduce((acc, row) => acc + row.principalCents, 0)).toBe(100_000);
    expect(schedule.totalCents).toBe(120_635);
    expect(schedule.rows[0].totalCents).toBe(40_211);
  });

  it('handles a zero rate as equal principal', () => {
    const schedule = buildSchedule(terms({ method: 'declining', rateBps: 0, termPeriods: 3 }));
    expect(schedule.totalInterestCents).toBe(0);
    expect(schedule.rows.map((row) => row.principalCents)).toEqual([33_334, 33_333, 33_333]);
  });

  it('never produces NaN or loses principal at extreme rates and long terms', () => {
    const schedule = buildSchedule(
      terms({ method: 'declining', rateBps: 100_000, termPeriods: 520 }),
    );
    expect(schedule.rows).toHaveLength(520);
    expect(schedule.rows.every((row) => Number.isFinite(row.totalCents))).toBe(true);
    expect(schedule.rows.reduce((acc, row) => acc + row.principalCents, 0)).toBe(100_000);
    expect(schedule.rows[519].balanceAfterCents).toBe(0);
  });
});

describe('schedule invariants', () => {
  it('keeps the principal exact for every method and term', () => {
    for (const method of ['flat', 'simple_balance', 'declining'] as const) {
      for (const termPeriods of [1, 2, 7, 12, 52, 520]) {
        const schedule = buildSchedule(terms({ method, termPeriods, principalCents: 123_457 }));
        const principal = schedule.rows.reduce((acc, row) => acc + row.principalCents, 0);
        expect(principal, `${method}/${termPeriods}`).toBe(123_457);
        expect(schedule.rows.every((row) => row.totalCents >= 0)).toBe(true);
        expect(schedule.rows[schedule.rows.length - 1].balanceAfterCents).toBe(0);
      }
    }
  });

  it('computes the effective annual rate', () => {
    const quote = quoteLoan(terms());
    expect(quote.effectiveAnnualRatePercent).toBeCloseTo(213.84, 1);
  });

  it('rejects invalid terms with readable messages', () => {
    expect(validateLoanTerms(terms({ principalCents: 0 }))[0]).toContain('capital');
    expect(validateLoanTerms(terms({ rateBps: 200_000 }))[0]).toContain('tasa');
    expect(validateLoanTerms(terms({ termPeriods: 0 }))[0]).toContain('plazo');
    expect(validateLoanTerms(terms({ ratePeriod: 'weekly' }))[0]).toContain('período');
    expect(() => buildSchedule(terms({ principalCents: -1 }))).toThrow();
  });

  it('rejects an impossible first due date', () => {
    expect(() => buildSchedule(terms({ firstDueDate: '2026-02-30' }))).toThrow();
  });
});
