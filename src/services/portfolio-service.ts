import type { SqlDriver } from '../data/driver';
import {
  computeCapitalSummary,
  computeCashPosition,
  computeLoanBook,
  type CashEntry,
  type CashPosition,
  type CapitalSummary,
  type LoanBookSummary,
  type LoanInstallment,
  type PortfolioLoan,
} from '../core/portfolio';
import type { MoraPolicy } from '../core/mora';
import type { Permission } from '../core/rbac';
import { BaseService, type ServiceDeps } from './base';

export interface PortfolioData {
  loans: PortfolioLoan[];
  installments: LoanInstallment[];
}

/**
 * Loads every loan and installment once, in two queries, and lets the pure
 * portfolio functions do the math. Avoids N+1 reads on the dashboard.
 */
export async function loadPortfolio(driver: SqlDriver): Promise<PortfolioData> {
  const loanRows = await driver.all<{
    id: string;
    client_id: string;
    collector_id: string | null;
    status: PortfolioLoan['status'];
    principal_cents: number;
    disbursement_date: string | null;
    start_date: string;
    rate_bps: number;
  }>('SELECT id, client_id, collector_id, status, principal_cents, disbursement_date, start_date, rate_bps FROM loans');

  const installmentRows = await driver.all<{
    id: string;
    loan_id: string;
    number: number;
    due_date: string;
    principal_cents: number;
    interest_cents: number;
    fee_cents: number;
    paid_principal_cents: number;
    paid_interest_cents: number;
    paid_fee_cents: number;
    paid_mora_cents: number;
    accrued_mora_cents: number;
    mora_accrued_through: string | null;
    late_fee_applied: number;
  }>('SELECT * FROM installments');

  return {
    loans: loanRows.map((row) => ({
      id: row.id,
      clientId: row.client_id,
      collectorId: row.collector_id,
      status: row.status,
      principalCents: row.principal_cents,
      disbursementDate: row.disbursement_date ?? row.start_date,
      rateBps: row.rate_bps,
    })),
    installments: installmentRows.map((row) => ({
      id: row.id,
      loanId: row.loan_id,
      number: row.number,
      dueDate: row.due_date,
      principalCents: row.principal_cents,
      interestCents: row.interest_cents,
      feeCents: row.fee_cents,
      paidPrincipalCents: row.paid_principal_cents,
      paidInterestCents: row.paid_interest_cents,
      paidFeeCents: row.paid_fee_cents,
      paidMoraCents: row.paid_mora_cents,
      accruedMoraCents: row.accrued_mora_cents,
      moraAccruedThrough: row.mora_accrued_through,
      lateFeeApplied: row.late_fee_applied === 1,
    })),
  };
}

export async function loadCashEntries(driver: SqlDriver, from?: string, to?: string): Promise<CashEntry[]> {
  const where: string[] = [];
  const params: string[] = [];
  if (from) {
    where.push('entry_date >= ?');
    params.push(from);
  }
  if (to) {
    where.push('entry_date <= ?');
    params.push(to);
  }
  const rows = await driver.all<{
    kind: CashEntry['kind'];
    amount_cents: number;
    entry_date: string;
    ref_id: string | null;
  }>(
    `SELECT kind, amount_cents, entry_date, ref_id FROM cash_entries ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY entry_date ASC, created_at ASC`,
    params,
  );
  return rows.map((row) => ({
    kind: row.kind,
    amountCents: row.amount_cents,
    entryDate: row.entry_date,
    refId: row.ref_id,
  }));
}

/**
 * Mora policy is configured per loan, while `computeLoanBook` takes one policy.
 * Loans are therefore grouped by identical policy and the resulting books are
 * summed field by field. Every field of `LoanBookSummary` is additive except
 * the averages, which are recomputed at the end.
 */
export class PortfolioService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  async book(
    permission: Permission = 'loans.view',
    asOf = this.today(),
    scopeCollectorId?: string,
  ): Promise<LoanBookSummary> {
    this.actor(permission);
    const data = await loadPortfolio(this.driver);
    const loans = scopeCollectorId
      ? data.loans.filter((loan) => loan.collectorId === scopeCollectorId)
      : data.loans;
    const loanIds = new Set(loans.map((loan) => loan.id));
    const installments = scopeCollectorId
      ? data.installments.filter((inst) => loanIds.has(inst.loanId))
      : data.installments;
    const policies = await this.driver.all<{
      id: string;
      mora_daily_rate_bps: number;
      mora_grace_days: number;
      mora_cap_bps: number;
      late_fee_cents: number;
    }>('SELECT id, mora_daily_rate_bps, mora_grace_days, mora_cap_bps, late_fee_cents FROM loans');
    const policyByLoan = new Map<string, MoraPolicy>(
      policies.map((row) => [
        row.id,
        {
          dailyRateBps: row.mora_daily_rate_bps,
          graceDays: row.mora_grace_days,
          capBps: row.mora_cap_bps,
          lateFeeCents: row.late_fee_cents,
        },
      ]),
    );

    interface Group {
      policy: MoraPolicy;
      loans: PortfolioLoan[];
      installments: LoanInstallment[];
    }
    const groups = new Map<string, Group>();
    const keyOf = (policy: MoraPolicy) =>
      `${policy.dailyRateBps}|${policy.graceDays}|${policy.capBps}|${policy.lateFeeCents}`;
    const groupOfLoan = new Map<string, string>();

    for (const loan of loans) {
      const policy = policyByLoan.get(loan.id) ?? { dailyRateBps: 0, graceDays: 0, capBps: 0, lateFeeCents: 0 };
      const key = keyOf(policy);
      groupOfLoan.set(loan.id, key);
      let group = groups.get(key);
      if (!group) {
        group = { policy, loans: [], installments: [] };
        groups.set(key, group);
      }
      group.loans.push(loan);
    }
    for (const inst of installments) {
      const key = groupOfLoan.get(inst.loanId);
      if (key) groups.get(key)!.installments.push(inst);
    }

    let merged: LoanBookSummary | null = null;
    for (const group of groups.values()) {
      const book = computeLoanBook(group.loans, group.installments, group.policy, asOf);
      if (!merged) {
        merged = { ...book, aging: { ...book.aging } };
        continue;
      }
      merged.activeLoans += book.activeLoans;
      merged.paidLoans += book.paidLoans;
      merged.defaultedLoans += book.defaultedLoans;
      merged.overdueLoans += book.overdueLoans;
      merged.principalOutstandingCents += book.principalOutstandingCents;
      merged.interestOutstandingCents += book.interestOutstandingCents;
      merged.feeOutstandingCents += book.feeOutstandingCents;
      merged.moraOutstandingCents += book.moraOutstandingCents;
      merged.totalReceivableCents += book.totalReceivableCents;
      merged.overduePrincipalCents += book.overduePrincipalCents;
      merged.overdueTotalCents += book.overdueTotalCents;
      merged.collectedPrincipalCents += book.collectedPrincipalCents;
      merged.collectedInterestCents += book.collectedInterestCents;
      merged.collectedFeeCents += book.collectedFeeCents;
      merged.collectedMoraCents += book.collectedMoraCents;
      merged.dueTodayCents += book.dueTodayCents;
      merged.dueNext7DaysCents += book.dueNext7DaysCents;
      merged.aging.current += book.aging.current;
      merged.aging.d1to30 += book.aging.d1to30;
      merged.aging.d31to60 += book.aging.d31to60;
      merged.aging.d61to90 += book.aging.d61to90;
      merged.aging.d90plus += book.aging.d90plus;
      merged.installmentsDue += book.installmentsDue;
      merged.installmentsOverdue += book.installmentsOverdue;
    }

    const result =
      merged ??
      computeLoanBook([], [], { dailyRateBps: 0, graceDays: 0, capBps: 0, lateFeeCents: 0 }, asOf);
    const activePrincipal = loans
      .filter((loan) => loan.status === 'active' || loan.status === 'defaulted')
      .reduce((acc, loan) => acc + loan.principalCents, 0);
    result.averageTicketCents = result.activeLoans > 0 ? Math.round(activePrincipal / result.activeLoans) : 0;
    result.delinquencyRate =
      result.totalReceivableCents > 0 ? result.overdueTotalCents / result.totalReceivableCents : 0;
    return result;
  }

  async cash(): Promise<CashPosition> {
    this.actor('treasury.view');
    return computeCashPosition(await loadCashEntries(this.driver));
  }

  async capital(): Promise<{ cash: CashPosition; book: LoanBookSummary; capital: CapitalSummary }> {
    this.actor('treasury.view');
    const [entries, book] = await Promise.all([loadCashEntries(this.driver), this.book('treasury.view')]);
    const cash = computeCashPosition(entries);
    return { cash, book, capital: computeCapitalSummary(cash, book) };
  }
}
