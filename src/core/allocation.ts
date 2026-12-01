import type { Cents } from './money';
import type { ISODate } from './dates';
import {
  computeMora,
  installmentBase,
  outstandingFee,
  outstandingInterest,
  outstandingPrincipal,
  type InstallmentState,
  type MoraPolicy,
} from './mora';

/**
 * Payment allocation.
 *
 * A payment is applied to the oldest installment first and, inside each
 * installment, in a configurable bucket order (by default: mora, interest,
 * fee, principal). The plan is pure: the caller persists the resulting
 * installment states inside the same database transaction as the payment.
 */

export type AllocationBucket = 'mora' | 'interest' | 'fee' | 'principal';

export const ALLOCATION_BUCKETS: readonly AllocationBucket[] = ['mora', 'interest', 'fee', 'principal'];
export const DEFAULT_ALLOCATION_ORDER: readonly AllocationBucket[] = ['mora', 'interest', 'fee', 'principal'];

export interface InstallmentAllocation {
  installmentId?: string;
  installmentNumber: number;
  dueDate: ISODate;
  moraCents: Cents;
  interestCents: Cents;
  feeCents: Cents;
  principalCents: Cents;
  totalCents: Cents;
}

export interface PaymentAllocationPlan {
  allocations: InstallmentAllocation[];
  installmentsAfter: InstallmentState[];
  appliedCents: Cents;
  unappliedCents: Cents;
  totals: Record<AllocationBucket, Cents>;
}

export interface PlanPaymentInput {
  amountCents: Cents;
  installments: readonly InstallmentState[];
  policy: MoraPolicy;
  asOf: ISODate;
  order?: readonly AllocationBucket[];
  allowFutureInstallments?: boolean;
}

function normalizeOrder(order?: readonly AllocationBucket[]): AllocationBucket[] {
  if (!order || order.length === 0) return [...DEFAULT_ALLOCATION_ORDER];
  const seen = new Set<AllocationBucket>();
  for (const bucket of order) {
    if (!ALLOCATION_BUCKETS.includes(bucket)) throw new Error(`bucket de pago inválido: ${String(bucket)}`);
    seen.add(bucket);
  }
  for (const bucket of DEFAULT_ALLOCATION_ORDER) if (!seen.has(bucket)) seen.add(bucket);
  return [...seen];
}

export function planPayment(input: PlanPaymentInput): PaymentAllocationPlan {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 0) {
    throw new Error('el monto del pago debe ser un entero positivo de centavos');
  }
  const order = normalizeOrder(input.order);
  const sorted = [...input.installments].sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.number - b.number,
  );

  let remaining = input.amountCents;
  const allocations: InstallmentAllocation[] = [];
  const installmentsAfter: InstallmentState[] = [];
  const totals: Record<AllocationBucket, Cents> = {
    mora: 0,
    interest: 0,
    fee: 0,
    principal: 0,
  };

  for (const inst of sorted) {
    const mora = computeMora(inst, input.policy, input.asOf);
    // Freeze the accrual up to the payment date. This is the state the caller
    // must persist so future mora uses the reduced balance.
    const current: InstallmentState = {
      ...inst,
      accruedMoraCents: mora.accruedMoraCents,
      moraAccruedThrough: mora.chargeableFrom ? input.asOf : inst.moraAccruedThrough,
      lateFeeApplied: inst.lateFeeApplied || mora.pendingLateFeeCents > 0,
    };

    const buckets: Record<AllocationBucket, Cents> = {
      mora: Math.max(0, current.accruedMoraCents - current.paidMoraCents),
      interest: outstandingInterest(current),
      fee: outstandingFee(current),
      principal: outstandingPrincipal(current),
    };

    if (input.allowFutureInstallments === false && current.dueDate > input.asOf) {
      installmentsAfter.push(current);
      continue;
    }

    const allocation: InstallmentAllocation = {
      installmentId: current.id,
      installmentNumber: current.number,
      dueDate: current.dueDate,
      moraCents: 0,
      interestCents: 0,
      feeCents: 0,
      principalCents: 0,
      totalCents: 0,
    };

    for (const bucket of order) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, buckets[bucket]);
      if (take <= 0) continue;
      if (bucket === 'mora') allocation.moraCents += take;
      else if (bucket === 'interest') allocation.interestCents += take;
      else if (bucket === 'fee') allocation.feeCents += take;
      else allocation.principalCents += take;
      buckets[bucket] -= take;
      remaining -= take;
      totals[bucket] += take;
      allocation.totalCents += take;
    }

    const updated: InstallmentState = {
      ...current,
      paidMoraCents: current.paidMoraCents + allocation.moraCents,
      paidInterestCents: current.paidInterestCents + allocation.interestCents,
      paidFeeCents: current.paidFeeCents + allocation.feeCents,
      paidPrincipalCents: current.paidPrincipalCents + allocation.principalCents,
    };
    installmentsAfter.push(updated);
    if (allocation.totalCents > 0) allocations.push(allocation);
    if (remaining <= 0) {
      // Keep the remaining (untouched) installments in the returned state too,
      // with their mora frozen to the payment date.
      continue;
    }
  }

  const appliedCents = input.amountCents - remaining;
  return {
    allocations,
    installmentsAfter,
    appliedCents,
    unappliedCents: remaining,
    totals,
  };
}

export type InstallmentStatus = 'paid' | 'partial' | 'pending' | 'overdue';

export function totalOutstanding(
  inst: InstallmentState,
  policy: MoraPolicy,
  asOf: ISODate,
): Cents {
  const mora = computeMora(inst, policy, asOf);
  return installmentBase(inst) + mora.outstandingMoraCents;
}

export function deriveInstallmentStatus(
  inst: InstallmentState,
  policy: MoraPolicy,
  asOf: ISODate,
): InstallmentStatus {
  const outstanding = totalOutstanding(inst, policy, asOf);
  if (outstanding <= 0) return 'paid';
  const hasPayments =
    inst.paidPrincipalCents + inst.paidInterestCents + inst.paidFeeCents + inst.paidMoraCents > 0;
  if (inst.dueDate < asOf) return 'overdue';
  return hasPayments ? 'partial' : 'pending';
}

export interface PayoffQuote {
  principalCents: Cents;
  interestCents: Cents;
  feeCents: Cents;
  moraCents: Cents;
  totalCents: Cents;
  installments: number;
}

export function quotePayoff(
  installments: readonly InstallmentState[],
  policy: MoraPolicy,
  asOf: ISODate,
): PayoffQuote {
  let principalCents = 0;
  let interestCents = 0;
  let feeCents = 0;
  let moraCents = 0;
  let count = 0;
  for (const inst of installments) {
    const mora = computeMora(inst, policy, asOf);
    const p = outstandingPrincipal(inst);
    const i = outstandingInterest(inst);
    const f = outstandingFee(inst);
    if (p + i + f + mora.outstandingMoraCents > 0) count += 1;
    principalCents += p;
    interestCents += i;
    feeCents += f;
    moraCents += mora.outstandingMoraCents;
  }
  return {
    principalCents,
    interestCents,
    feeCents,
    moraCents,
    totalCents: principalCents + interestCents + feeCents + moraCents,
    installments: count,
  };
}
