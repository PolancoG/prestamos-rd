import { describe, expect, it } from 'vitest';
import {
  computeCapitalSummary,
  computeCashPosition,
  computeLoanBook,
  type CashEntry,
  type LoanInstallment,
  type PortfolioLoan,
} from '../src/core/portfolio';
import { DEFAULT_MORA_POLICY } from '../src/core/mora';

const policy = { ...DEFAULT_MORA_POLICY, dailyRateBps: 0 };

const loans: PortfolioLoan[] = [
  { id: 'L1', clientId: 'C1', collectorId: 'U1', status: 'active', principalCents: 150_000, disbursementDate: '2025-12-01', rateBps: 1000 },
  { id: 'L2', clientId: 'C2', collectorId: 'U2', status: 'paid', principalCents: 50_000, disbursementDate: '2025-10-01', rateBps: 1000 },
  { id: 'L3', clientId: 'C3', collectorId: 'U1', status: 'defaulted', principalCents: 200_000, disbursementDate: '2025-09-01', rateBps: 1000 },
];

const installments: LoanInstallment[] = [
  {
    id: 'i1', loanId: 'L1', number: 1, dueDate: '2026-01-01', principalCents: 50_000, interestCents: 5000,
    feeCents: 0, paidPrincipalCents: 50_000, paidInterestCents: 5000, paidFeeCents: 0, paidMoraCents: 0,
    accruedMoraCents: 0, moraAccruedThrough: null, lateFeeApplied: false,
  },
  {
    id: 'i2', loanId: 'L1', number: 2, dueDate: '2026-02-01', principalCents: 50_000, interestCents: 5000,
    feeCents: 0, paidPrincipalCents: 0, paidInterestCents: 0, paidFeeCents: 0, paidMoraCents: 0,
    accruedMoraCents: 0, moraAccruedThrough: null, lateFeeApplied: false,
  },
  {
    id: 'i3', loanId: 'L1', number: 3, dueDate: '2026-03-01', principalCents: 50_000, interestCents: 5000,
    feeCents: 0, paidPrincipalCents: 0, paidInterestCents: 0, paidFeeCents: 0, paidMoraCents: 0,
    accruedMoraCents: 0, moraAccruedThrough: null, lateFeeApplied: false,
  },
  {
    id: 'i4', loanId: 'L2', number: 1, dueDate: '2025-11-01', principalCents: 50_000, interestCents: 5000,
    feeCents: 0, paidPrincipalCents: 50_000, paidInterestCents: 5000, paidFeeCents: 0, paidMoraCents: 0,
    accruedMoraCents: 0, moraAccruedThrough: null, lateFeeApplied: false,
  },
  {
    id: 'i5', loanId: 'L3', number: 1, dueDate: '2025-12-01', principalCents: 200_000, interestCents: 20_000,
    feeCents: 0, paidPrincipalCents: 0, paidInterestCents: 0, paidFeeCents: 0, paidMoraCents: 0,
    accruedMoraCents: 0, moraAccruedThrough: null, lateFeeApplied: false,
  },
];

const asOf = '2026-02-15';

describe('loan book', () => {
  it('separates principal on the street from interest receivable', () => {
    const book = computeLoanBook(loans, installments, policy, asOf);
    expect(book.activeLoans).toBe(2);
    expect(book.paidLoans).toBe(1);
    expect(book.defaultedLoans).toBe(1);
    expect(book.principalOutstandingCents).toBe(300_000);
    expect(book.interestOutstandingCents).toBe(30_000);
    expect(book.totalReceivableCents).toBe(330_000);
    expect(book.collectedPrincipalCents).toBe(100_000);
    expect(book.collectedInterestCents).toBe(10_000);
  });

  it('detects overdue loans and ages them', () => {
    const book = computeLoanBook(loans, installments, policy, asOf);
    expect(book.overdueLoans).toBe(2);
    expect(book.overduePrincipalCents).toBe(250_000);
    expect(book.overdueTotalCents).toBe(275_000);
    expect(book.aging.d1to30).toBe(55_000);
    expect(book.aging.d61to90).toBe(220_000);
    expect(book.aging.current).toBe(55_000);
    expect(book.delinquencyRate).toBeCloseTo(275_000 / 330_000, 6);
  });

  it('counts installments due today and in the next week', () => {
    const book = computeLoanBook(loans, installments, policy, '2026-02-01');
    expect(book.dueTodayCents).toBe(55_000);
    expect(book.dueNext7DaysCents).toBe(55_000);
  });

  it('computes the average ticket over active loans', () => {
    const book = computeLoanBook(loans, installments, policy, asOf);
    expect(book.averageTicketCents).toBe(175_000);
  });

  it('ignores installments from paid or cancelled loans for outstanding balances', () => {
    const book = computeLoanBook(
      [...loans, { ...loans[1], id: 'L4', status: 'cancelled', principalCents: 999_999 }],
      [...installments, { ...installments[3], id: 'i6', loanId: 'L4' }],
      policy,
      asOf,
    );
    expect(book.principalOutstandingCents).toBe(300_000);
  });
});

describe('cash position', () => {
  const entries: CashEntry[] = [
    { kind: 'opening', amountCents: 500_000, entryDate: '2026-01-01' },
    { kind: 'contribution', amountCents: 100_000, entryDate: '2026-01-02' },
    { kind: 'disbursement', amountCents: -300_000, entryDate: '2026-01-03' },
    { kind: 'collection', amountCents: 60_000, entryDate: '2026-01-04' },
    { kind: 'expense', amountCents: -20_000, entryDate: '2026-01-05' },
    { kind: 'withdrawal', amountCents: -50_000, entryDate: '2026-01-06' },
  ];

  it('computes the available cash balance', () => {
    const cash = computeCashPosition(entries);
    expect(cash.balanceCents).toBe(290_000);
    expect(cash.inflowsCents).toBe(660_000);
    expect(cash.outflowsCents).toBe(370_000);
    expect(cash.disbursedCents).toBe(300_000);
    expect(cash.collectedCents).toBe(60_000);
    expect(cash.expensesCents).toBe(20_000);
    expect(cash.withdrawalsCents).toBe(50_000);
  });

  it('combines cash and principal into operating capital', () => {
    const cash = computeCashPosition(entries);
    const book = computeLoanBook(loans, installments, policy, asOf);
    const capital = computeCapitalSummary(cash, book);
    expect(capital.availableCashCents).toBe(290_000);
    expect(capital.moneyOnStreetCents).toBe(300_000);
    expect(capital.totalCapitalCents).toBe(590_000);
    expect(capital.utilizationRate).toBeCloseTo(300_000 / 590_000, 6);
  });

  it('rejects corrupted ledger rows', () => {
    expect(() => computeCashPosition([{ kind: 'opening', amountCents: 1.5, entryDate: '2026-01-01' }])).toThrow();
  });
});
