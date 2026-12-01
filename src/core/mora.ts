import { mulBps, type Cents } from './money';
import { addDays, diffDays, type ISODate } from './dates';

/**
 * Mora (late interest) engine.
 *
 * Mora accrues **linearly per calendar day** on the unpaid principal, interest
 * and fees of each installment, starting the day after the grace period.
 *
 * Accrual is *frozen* whenever a payment is registered: the amount accrued up
 * to the payment date is persisted on the installment (`accruedMoraCents`,
 * `moraAccruedThrough`). Future accrual then uses the reduced outstanding
 * balance. This avoids both double charging and retroactive under-charging
 * when the client makes a partial payment.
 */

export interface MoraPolicy {
  /** Daily rate in basis points (100 = 1% per day). */
  dailyRateBps: number;
  /** Days after the due date before mora starts. */
  graceDays: number;
  /** Cap relative to the original installment total, in bps. 0 = no cap. */
  capBps: number;
  /** One-time fixed fee applied when the installment becomes overdue. */
  lateFeeCents: Cents;
}

export const DEFAULT_MORA_POLICY: MoraPolicy = {
  dailyRateBps: 100,
  graceDays: 0,
  capBps: 0,
  lateFeeCents: 0,
};

export interface InstallmentState {
  id?: string;
  number: number;
  dueDate: ISODate;
  principalCents: Cents;
  interestCents: Cents;
  feeCents: Cents;
  paidPrincipalCents: Cents;
  paidInterestCents: Cents;
  paidFeeCents: Cents;
  paidMoraCents: Cents;
  accruedMoraCents: Cents;
  moraAccruedThrough: ISODate | null;
  lateFeeApplied: boolean;
}

export interface MoraComputation {
  /** Calendar days past the due date. */
  overdueDays: number;
  /** Days actually charged after the grace period. */
  chargeableDays: number;
  /** Mora accrued since the last freeze (not yet persisted). */
  newMoraCents: Cents;
  /** Accrued mora including the pending late fee. */
  accruedMoraCents: Cents;
  /** Accrued mora minus what was already paid. */
  outstandingMoraCents: Cents;
  /** Late fee that would be charged right now (0 if already applied). */
  pendingLateFeeCents: Cents;
  capped: boolean;
  chargeableFrom: ISODate | null;
}

export function outstandingPrincipal(inst: InstallmentState): Cents {
  return Math.max(0, inst.principalCents - inst.paidPrincipalCents);
}

export function outstandingInterest(inst: InstallmentState): Cents {
  return Math.max(0, inst.interestCents - inst.paidInterestCents);
}

export function outstandingFee(inst: InstallmentState): Cents {
  return Math.max(0, inst.feeCents - inst.paidFeeCents);
}

export function installmentBase(inst: InstallmentState): Cents {
  return outstandingPrincipal(inst) + outstandingInterest(inst) + outstandingFee(inst);
}

export function originalInstallmentTotal(inst: InstallmentState): Cents {
  return inst.principalCents + inst.interestCents + inst.feeCents;
}

export function computeMora(inst: InstallmentState, policy: MoraPolicy, asOf: ISODate): MoraComputation {
  if (!Number.isSafeInteger(policy.dailyRateBps) || policy.dailyRateBps < 0) {
    throw new Error('tasa de mora inválida');
  }
  const overdueDays = Math.max(0, diffDays(inst.dueDate, asOf));
  const chargeableDays = Math.max(0, overdueDays - Math.max(0, policy.graceDays));
  const chargeableFrom = addDays(inst.dueDate, Math.max(0, policy.graceDays) + 1);

  const base = installmentBase(inst);
  const pendingLateFeeCents =
    !inst.lateFeeApplied && overdueDays > Math.max(0, policy.graceDays) ? Math.max(0, policy.lateFeeCents) : 0;

  let newMoraCents = 0;
  let capped = false;
  let effectiveThrough = inst.moraAccruedThrough;

  if (base > 0 && asOf >= chargeableFrom) {
    const start = inst.moraAccruedThrough ? addDays(inst.moraAccruedThrough, 1) : chargeableFrom;
    const effectiveStart = start < chargeableFrom ? chargeableFrom : start;
    if (asOf >= effectiveStart) {
      const days = diffDays(effectiveStart, asOf) + 1;
      newMoraCents = mulBps(base, policy.dailyRateBps * days);
      if (policy.capBps > 0) {
        const capCents = mulBps(originalInstallmentTotal(inst), policy.capBps);
        const remainingCap = Math.max(0, capCents - inst.accruedMoraCents);
        if (newMoraCents > remainingCap) {
          newMoraCents = remainingCap;
          capped = true;
        }
      }
      effectiveThrough = asOf;
    }
  }

  const accruedMoraCents = inst.accruedMoraCents + newMoraCents + pendingLateFeeCents;
  const outstandingMoraCents = Math.max(0, accruedMoraCents - inst.paidMoraCents);

  return {
    overdueDays,
    chargeableDays,
    newMoraCents,
    accruedMoraCents,
    outstandingMoraCents,
    pendingLateFeeCents,
    capped,
    chargeableFrom: asOf >= chargeableFrom ? chargeableFrom : null,
  };
}

export interface MoraAccrualResult {
  installment: InstallmentState;
  computation: MoraComputation;
}

/**
 * Persists the accrual up to `asOf`. Call inside the payment transaction,
 * before allocating the payment, so the receipt and the balance agree.
 */
export function accrueMora(inst: InstallmentState, policy: MoraPolicy, asOf: ISODate): MoraAccrualResult {
  const computation = computeMora(inst, policy, asOf);
  if (computation.newMoraCents === 0 && computation.pendingLateFeeCents === 0) {
    return { installment: inst, computation };
  }
  return {
    installment: {
      ...inst,
      accruedMoraCents: inst.accruedMoraCents + computation.newMoraCents + computation.pendingLateFeeCents,
      moraAccruedThrough: computation.chargeableFrom ? asOf : inst.moraAccruedThrough,
      lateFeeApplied: inst.lateFeeApplied || computation.pendingLateFeeCents > 0,
    },
    computation,
  };
}

export function isInstallmentSettled(inst: InstallmentState, policy: MoraPolicy, asOf: ISODate): boolean {
  const mora = computeMora(inst, policy, asOf);
  return installmentBase(inst) === 0 && mora.outstandingMoraCents === 0;
}

export interface LoanMoraSummary {
  moraOutstandingCents: Cents;
  overdueDaysMax: number;
  overdueInstallments: number;
  cappedInstallments: number;
}

export function summarizeLoanMora(
  installments: readonly InstallmentState[],
  policy: MoraPolicy,
  asOf: ISODate,
): LoanMoraSummary {
  let moraOutstandingCents = 0;
  let overdueDaysMax = 0;
  let overdueInstallments = 0;
  let cappedInstallments = 0;
  for (const inst of installments) {
    const mora = computeMora(inst, policy, asOf);
    moraOutstandingCents += mora.outstandingMoraCents;
    if (mora.overdueDays > 0 && installmentBase(inst) > 0) {
      overdueInstallments += 1;
      overdueDaysMax = Math.max(overdueDaysMax, mora.overdueDays);
    }
    if (mora.capped) cappedInstallments += 1;
  }
  return { moraOutstandingCents, overdueDaysMax, overdueInstallments, cappedInstallments };
}
