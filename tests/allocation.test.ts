import { describe, expect, it } from 'vitest';
import {
  deriveInstallmentStatus,
  planPayment,
  quotePayoff,
  type InstallmentAllocation,
} from '../src/core/allocation';
import type { InstallmentState, MoraPolicy } from '../src/core/mora';
import { DEFAULT_MORA_POLICY } from '../src/core/mora';

const policy: MoraPolicy = { ...DEFAULT_MORA_POLICY, dailyRateBps: 100 };
const asOf = '2026-02-01';

function installment(overrides: Partial<InstallmentState> = {}): InstallmentState {
  return {
    id: 'i1',
    number: 1,
    dueDate: '2026-01-01',
    principalCents: 10_000,
    interestCents: 1000,
    feeCents: 0,
    paidPrincipalCents: 0,
    paidInterestCents: 0,
    paidFeeCents: 0,
    paidMoraCents: 0,
    accruedMoraCents: 500,
    moraAccruedThrough: asOf,
    lateFeeApplied: true,
    ...overrides,
  };
}

const second: InstallmentState = installment({
  id: 'i2',
  number: 2,
  dueDate: '2026-02-01',
  accruedMoraCents: 0,
  moraAccruedThrough: null,
  lateFeeApplied: false,
});

function totals(allocations: InstallmentAllocation[]) {
  return allocations.reduce(
    (acc, item) => ({
      mora: acc.mora + item.moraCents,
      interest: acc.interest + item.interestCents,
      fee: acc.fee + item.feeCents,
      principal: acc.principal + item.principalCents,
    }),
    { mora: 0, interest: 0, fee: 0, principal: 0 },
  );
}

describe('payment allocation', () => {
  it('pays mora, then interest, then principal', () => {
    const plan = planPayment({
      amountCents: 1200,
      installments: [installment()],
      policy,
      asOf,
    });
    expect(plan.totals).toEqual({ mora: 500, interest: 700, fee: 0, principal: 0 });
    expect(plan.appliedCents).toBe(1200);
    expect(plan.unappliedCents).toBe(0);
    expect(plan.installmentsAfter[0].paidMoraCents).toBe(500);
    expect(plan.installmentsAfter[0].paidInterestCents).toBe(700);
  });

  it('applies the oldest installment first', () => {
    const plan = planPayment({
      amountCents: 12_000,
      installments: [second, installment()],
      policy,
      asOf,
    });
    expect(plan.allocations[0].installmentNumber).toBe(1);
    expect(plan.allocations[0].totalCents).toBe(11_500);
    expect(plan.allocations[1].installmentNumber).toBe(2);
    expect(plan.allocations[1].interestCents).toBe(500);
    expect(plan.unappliedCents).toBe(0);
  });

  it('reports overpayment as unapplied instead of inventing money', () => {
    const plan = planPayment({
      amountCents: 30_000,
      installments: [installment(), second],
      policy,
      asOf,
    });
    expect(plan.appliedCents).toBe(22_500);
    expect(plan.unappliedCents).toBe(7500);
  });

  it('can be limited to installments already due', () => {
    const plan = planPayment({
      amountCents: 12_000,
      installments: [installment(), second],
      policy,
      asOf: '2026-01-15',
      allowFutureInstallments: false,
    });
    expect(plan.allocations).toHaveLength(1);
    expect(plan.allocations[0].installmentNumber).toBe(1);
    expect(plan.unappliedCents).toBe(500);
  });

  it('honours a custom allocation order', () => {
    const plan = planPayment({
      amountCents: 2000,
      installments: [installment()],
      policy,
      asOf,
      order: ['principal', 'interest', 'mora'],
    });
    expect(plan.totals).toEqual({ mora: 0, interest: 0, fee: 0, principal: 2000 });
  });

  it('rejects invalid amounts and buckets', () => {
    expect(() =>
      planPayment({ amountCents: -1, installments: [installment()], policy, asOf }),
    ).toThrow();
    expect(() =>
      planPayment({
        amountCents: 100,
        installments: [installment()],
        policy,
        asOf,
        order: ['principal', 'nope' as never],
      }),
    ).toThrow();
  });

  it('returns every installment with mora frozen to the payment date', () => {
    const plan = planPayment({
      amountCents: 0,
      installments: [installment({ accruedMoraCents: 0, moraAccruedThrough: null })],
      policy,
      asOf,
    });
    expect(plan.installmentsAfter[0].moraAccruedThrough).toBe(asOf);
    expect(plan.installmentsAfter[0].accruedMoraCents).toBe(3410);
  });
});

describe('installment status', () => {
  it('derives pending, overdue, partial and paid', () => {
    expect(deriveInstallmentStatus(installment({ dueDate: '2026-02-10', accruedMoraCents: 0, moraAccruedThrough: asOf }), policy, asOf)).toBe('pending');
    expect(deriveInstallmentStatus(installment(), policy, asOf)).toBe('overdue');
    expect(deriveInstallmentStatus(installment({ paidPrincipalCents: 1000 }), policy, asOf)).toBe('overdue');
    expect(
      deriveInstallmentStatus(
        installment({ paidPrincipalCents: 10_000, paidInterestCents: 1000, paidMoraCents: 500 }),
        policy,
        asOf,
      ),
    ).toBe('paid');
  });
});

describe('early payoff quote', () => {
  it('adds every outstanding bucket', () => {
    const quote = quotePayoff([installment(), second], policy, asOf);
    expect(quote.principalCents).toBe(20_000);
    expect(quote.interestCents).toBe(2000);
    expect(quote.moraCents).toBe(500);
    expect(quote.totalCents).toBe(22_500);
    expect(quote.installments).toBe(2);
  });
});
