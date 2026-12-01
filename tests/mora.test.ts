import { describe, expect, it } from 'vitest';
import {
  accrueMora,
  computeMora,
  DEFAULT_MORA_POLICY,
  summarizeLoanMora,
  type InstallmentState,
  type MoraPolicy,
} from '../src/core/mora';

function installment(overrides: Partial<InstallmentState> = {}): InstallmentState {
  return {
    number: 1,
    dueDate: '2026-01-01',
    principalCents: 10_000,
    interestCents: 0,
    feeCents: 0,
    paidPrincipalCents: 0,
    paidInterestCents: 0,
    paidFeeCents: 0,
    paidMoraCents: 0,
    accruedMoraCents: 0,
    moraAccruedThrough: null,
    lateFeeApplied: false,
    ...overrides,
  };
}

const policy: MoraPolicy = { ...DEFAULT_MORA_POLICY, dailyRateBps: 100 };

describe('mora accrual', () => {
  it('charges nothing on the due date', () => {
    const mora = computeMora(installment(), policy, '2026-01-01');
    expect(mora.overdueDays).toBe(0);
    expect(mora.outstandingMoraCents).toBe(0);
  });

  it('charges one day of mora the day after the due date', () => {
    const mora = computeMora(installment(), policy, '2026-01-02');
    expect(mora.overdueDays).toBe(1);
    expect(mora.chargeableDays).toBe(1);
    expect(mora.newMoraCents).toBe(100);
  });

  it('accrues linearly', () => {
    const mora = computeMora(installment(), policy, '2026-01-31');
    expect(mora.overdueDays).toBe(30);
    expect(mora.outstandingMoraCents).toBe(3000);
  });

  it('respects the grace period', () => {
    const grace = { ...policy, graceDays: 3 };
    expect(computeMora(installment(), grace, '2026-01-04').outstandingMoraCents).toBe(0);
    expect(computeMora(installment(), grace, '2026-01-05').outstandingMoraCents).toBe(100);
    expect(computeMora(installment(), grace, '2026-01-05').chargeableDays).toBe(1);
  });

  it('uses the reduced balance after a partial payment', () => {
    const mora = computeMora(installment({ paidPrincipalCents: 5000 }), policy, '2026-01-11');
    expect(mora.outstandingMoraCents).toBe(500);
  });

  it('never exceeds the configured cap', () => {
    const capped = { ...policy, capBps: 1000 };
    const mora = computeMora(installment(), capped, '2026-01-31');
    expect(mora.outstandingMoraCents).toBe(1000);
    expect(mora.capped).toBe(true);
  });

  it('adds the late fee only once', () => {
    const withFee = { ...policy, lateFeeCents: 250 };
    const first = computeMora(installment(), withFee, '2026-01-02');
    expect(first.pendingLateFeeCents).toBe(250);
    expect(first.outstandingMoraCents).toBe(350);
    const applied = accrueMora(installment(), withFee, '2026-01-02').installment;
    expect(applied.lateFeeApplied).toBe(true);
    expect(applied.accruedMoraCents).toBe(350);
    const second = computeMora(applied, withFee, '2026-01-03');
    expect(second.pendingLateFeeCents).toBe(0);
    expect(second.outstandingMoraCents).toBe(450);
  });

  it('freezes accrual at payment time so history is not undercharged', () => {
    const accrued = accrueMora(installment(), policy, '2026-01-11').installment;
    expect(accrued.accruedMoraCents).toBe(1000);
    expect(accrued.moraAccruedThrough).toBe('2026-01-11');

    const afterPayment = { ...accrued, paidPrincipalCents: 5000 };
    const projected = computeMora(afterPayment, policy, '2026-01-21');
    expect(projected.newMoraCents).toBe(500);
    expect(projected.accruedMoraCents).toBe(1500);

    const frozen = accrueMora(afterPayment, policy, '2026-01-21').installment;
    expect(frozen.accruedMoraCents).toBe(1500);
    const again = computeMora(frozen, policy, '2026-01-21');
    expect(again.newMoraCents).toBe(0);
    expect(again.outstandingMoraCents).toBe(1500);
  });

  it('does not accrue on a fully paid installment', () => {
    const paid = installment({
      paidPrincipalCents: 10_000,
      paidInterestCents: 0,
      paidMoraCents: 0,
    });
    const mora = computeMora(paid, policy, '2026-02-01');
    expect(mora.outstandingMoraCents).toBe(0);
  });

  it('subtracts mora already paid', () => {
    const partial = installment({ accruedMoraCents: 1000, moraAccruedThrough: '2026-01-11', paidMoraCents: 400 });
    const mora = computeMora(partial, policy, '2026-01-11');
    expect(mora.outstandingMoraCents).toBe(600);
  });

  it('rejects an invalid daily rate', () => {
    expect(() => computeMora(installment(), { ...policy, dailyRateBps: -1 }, '2026-01-02')).toThrow();
  });
});

describe('loan mora summary', () => {
  it('aggregates overdue installments', () => {
    const summary = summarizeLoanMora(
      [
        installment({ number: 1, dueDate: '2026-01-01' }),
        installment({ number: 2, dueDate: '2026-02-01', accruedMoraCents: 500, moraAccruedThrough: '2026-02-11' }),
        installment({ number: 3, dueDate: '2026-03-01' }),
      ],
      policy,
      '2026-02-11',
    );
    expect(summary.overdueInstallments).toBe(2);
    expect(summary.overdueDaysMax).toBe(41);
    expect(summary.moraOutstandingCents).toBe(4100 + 500);
  });
});
