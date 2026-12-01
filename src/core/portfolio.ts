import type { Cents } from './money';
import { diffDays, type ISODate } from './dates';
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
 * Loan book / treasury math. Pure functions, no I/O: the service layer feeds
 * rows in and renders the result.
 */

export type LoanStatus = 'draft' | 'active' | 'paid' | 'defaulted' | 'cancelled' | 'written_off';

export interface PortfolioLoan {
  id: string;
  clientId: string;
  collectorId: string | null;
  status: LoanStatus;
  principalCents: Cents;
  disbursementDate: ISODate;
  rateBps: number;
}

export interface LoanInstallment extends InstallmentState {
  loanId: string;
}

export interface AgingBuckets {
  current: Cents;
  d1to30: Cents;
  d31to60: Cents;
  d61to90: Cents;
  d90plus: Cents;
}

export interface LoanBookSummary {
  activeLoans: number;
  paidLoans: number;
  defaultedLoans: number;
  overdueLoans: number;
  principalOutstandingCents: Cents;
  interestOutstandingCents: Cents;
  feeOutstandingCents: Cents;
  moraOutstandingCents: Cents;
  totalReceivableCents: Cents;
  overduePrincipalCents: Cents;
  overdueTotalCents: Cents;
  collectedPrincipalCents: Cents;
  collectedInterestCents: Cents;
  collectedFeeCents: Cents;
  collectedMoraCents: Cents;
  dueTodayCents: Cents;
  dueNext7DaysCents: Cents;
  averageTicketCents: Cents;
  delinquencyRate: number;
  aging: AgingBuckets;
  installmentsDue: number;
  installmentsOverdue: number;
}

const OPEN_STATUSES: readonly LoanStatus[] = ['active', 'defaulted'];

export function computeLoanBook(
  loans: readonly PortfolioLoan[],
  installments: readonly LoanInstallment[],
  policy: MoraPolicy,
  asOf: ISODate,
): LoanBookSummary {
  const openLoanIds = new Set(loans.filter((loan) => OPEN_STATUSES.includes(loan.status)).map((l) => l.id));
  const installmentsByLoan = new Map<string, LoanInstallment[]>();
  for (const inst of installments) {
    const list = installmentsByLoan.get(inst.loanId);
    if (list) list.push(inst);
    else installmentsByLoan.set(inst.loanId, [inst]);
  }

  let principalOutstandingCents = 0;
  let interestOutstandingCents = 0;
  let feeOutstandingCents = 0;
  let moraOutstandingCents = 0;
  let overduePrincipalCents = 0;
  let overdueTotalCents = 0;
  let collectedPrincipalCents = 0;
  let collectedInterestCents = 0;
  let collectedFeeCents = 0;
  let collectedMoraCents = 0;
  let dueTodayCents = 0;
  let dueNext7DaysCents = 0;
  let installmentsDue = 0;
  let installmentsOverdue = 0;
  const overdueLoanIds = new Set<string>();
  const aging: AgingBuckets = { current: 0, d1to30: 0, d31to60: 0, d61to90: 0, d90plus: 0 };

  for (const inst of installments) {
    collectedPrincipalCents += inst.paidPrincipalCents;
    collectedInterestCents += inst.paidInterestCents;
    collectedFeeCents += inst.paidFeeCents;
    collectedMoraCents += inst.paidMoraCents;

    const isOpen = openLoanIds.has(inst.loanId);
    if (!isOpen) continue;

    const principal = outstandingPrincipal(inst);
    const interest = outstandingInterest(inst);
    const fee = outstandingFee(inst);
    const mora = computeMora(inst, policy, asOf);
    const outstanding = principal + interest + fee + mora.outstandingMoraCents;

    principalOutstandingCents += principal;
    interestOutstandingCents += interest;
    feeOutstandingCents += fee;
    moraOutstandingCents += mora.outstandingMoraCents;

    if (outstanding <= 0) continue;

    if (inst.dueDate === asOf) {
      dueTodayCents += outstanding;
      installmentsDue += 1;
    }
    const daysToDue = diffDays(asOf, inst.dueDate);
    if (daysToDue >= 0 && daysToDue <= 6) dueNext7DaysCents += outstanding;

    if (inst.dueDate < asOf) {
      overdueTotalCents += outstanding;
      overduePrincipalCents += principal;
      installmentsOverdue += 1;
      overdueLoanIds.add(inst.loanId);
      const days = mora.overdueDays;
      if (days <= 30) aging.d1to30 += outstanding;
      else if (days <= 60) aging.d31to60 += outstanding;
      else if (days <= 90) aging.d61to90 += outstanding;
      else aging.d90plus += outstanding;
    } else {
      aging.current += outstanding;
    }
  }

  const activeLoans = loans.filter((loan) => OPEN_STATUSES.includes(loan.status)).length;
  const totalReceivableCents =
    principalOutstandingCents + interestOutstandingCents + feeOutstandingCents + moraOutstandingCents;
  const activePrincipal = loans
    .filter((loan) => OPEN_STATUSES.includes(loan.status))
    .reduce((acc, loan) => acc + loan.principalCents, 0);

  return {
    activeLoans,
    paidLoans: loans.filter((loan) => loan.status === 'paid').length,
    defaultedLoans: loans.filter((loan) => loan.status === 'defaulted').length,
    overdueLoans: overdueLoanIds.size,
    principalOutstandingCents,
    interestOutstandingCents,
    feeOutstandingCents,
    moraOutstandingCents,
    totalReceivableCents,
    overduePrincipalCents,
    overdueTotalCents,
    collectedPrincipalCents,
    collectedInterestCents,
    collectedFeeCents,
    collectedMoraCents,
    dueTodayCents,
    dueNext7DaysCents,
    averageTicketCents: activeLoans > 0 ? Math.round(activePrincipal / activeLoans) : 0,
    delinquencyRate: totalReceivableCents > 0 ? overdueTotalCents / totalReceivableCents : 0,
    aging,
    installmentsDue,
    installmentsOverdue,
  };
}

export type CashEntryKind =
  | 'opening'
  | 'contribution'
  | 'withdrawal'
  | 'disbursement'
  | 'collection'
  | 'expense'
  | 'adjustment'
  | 'reversal';

export interface CashEntry {
  kind: CashEntryKind;
  amountCents: Cents;
  entryDate: ISODate;
  refId?: string | null;
}

export interface CashPosition {
  balanceCents: Cents;
  inflowsCents: Cents;
  outflowsCents: Cents;
  byKind: Record<CashEntryKind, Cents>;
  disbursedCents: Cents;
  collectedCents: Cents;
  expensesCents: Cents;
  contributionsCents: Cents;
  withdrawalsCents: Cents;
}

const EMPTY_BY_KIND: Record<CashEntryKind, Cents> = {
  opening: 0,
  contribution: 0,
  withdrawal: 0,
  disbursement: 0,
  collection: 0,
  expense: 0,
  adjustment: 0,
  reversal: 0,
};

export function computeCashPosition(entries: readonly CashEntry[]): CashPosition {
  const byKind: Record<CashEntryKind, Cents> = { ...EMPTY_BY_KIND };
  let balanceCents = 0;
  let inflowsCents = 0;
  let outflowsCents = 0;
  for (const entry of entries) {
    if (!Number.isSafeInteger(entry.amountCents)) throw new Error('asiento de caja inválido');
    byKind[entry.kind] += entry.amountCents;
    balanceCents += entry.amountCents;
    if (entry.amountCents >= 0) inflowsCents += entry.amountCents;
    else outflowsCents += -entry.amountCents;
  }
  return {
    balanceCents,
    inflowsCents,
    outflowsCents,
    byKind,
    disbursedCents: -Math.min(0, byKind.disbursement),
    collectedCents: byKind.collection,
    expensesCents: -Math.min(0, byKind.expense),
    contributionsCents: byKind.contribution,
    withdrawalsCents: -Math.min(0, byKind.withdrawal),
  };
}

export interface CapitalSummary {
  availableCashCents: Cents;
  moneyOnStreetCents: Cents;
  totalCapitalCents: Cents;
  interestReceivableCents: Cents;
  moraReceivableCents: Cents;
  totalReceivableCents: Cents;
  utilizationRate: number;
}

/**
 * "Tu cartera clara": how much cash is available versus how much principal is
 * out on the street. `totalCapital = cash + principal outstanding` is the
 * operating capital, not an accounting equity figure.
 */
export function computeCapitalSummary(
  cash: CashPosition,
  book: LoanBookSummary,
): CapitalSummary {
  const capitalCents = cash.balanceCents + book.principalOutstandingCents;
  return {
    availableCashCents: cash.balanceCents,
    moneyOnStreetCents: book.principalOutstandingCents,
    totalCapitalCents: capitalCents,
    interestReceivableCents: book.interestOutstandingCents,
    moraReceivableCents: book.moraOutstandingCents,
    totalReceivableCents: book.totalReceivableCents,
    utilizationRate: capitalCents > 0 ? book.principalOutstandingCents / capitalCents : 0,
  };
}
