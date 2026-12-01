import type { Cents } from './money';
import { addDays, eachDay, type ISODate } from './dates';

/** Reporting primitives. Pure functions, easy to test and audit. */

export interface ReportPayment {
  id: string;
  /** Human readable receipt number (REC-…) when the row carries one. */
  receiptNumber?: string;
  paidDate: ISODate;
  collectorId: string;
  collectorName?: string;
  method: string;
  amountCents: Cents;
  moraCents: Cents;
  interestCents: Cents;
  feeCents: Cents;
  principalCents: Cents;
}

export interface ReportExpense {
  id: string;
  expenseDate: ISODate;
  category: string;
  amountCents: Cents;
  description?: string;
}

export interface IncomeStatement {
  from: ISODate;
  to: ISODate;
  interestCents: Cents;
  moraCents: Cents;
  feeCents: Cents;
  grossIncomeCents: Cents;
  principalCollectedCents: Cents;
  totalCollectedCents: Cents;
  expensesCents: Cents;
  netIncomeCents: Cents;
  cashInCents: Cents;
  cashOutCents: Cents;
  netCashCents: Cents;
  paymentsCount: number;
  expensesCount: number;
}

function inRange(date: ISODate, from: ISODate, to: ISODate): boolean {
  return date >= from && date <= to;
}

export function buildIncomeStatement(
  payments: readonly ReportPayment[],
  expenses: readonly ReportExpense[],
  from: ISODate,
  to: ISODate,
): IncomeStatement {
  const filteredPayments = payments.filter((payment) => inRange(payment.paidDate, from, to));
  const filteredExpenses = expenses.filter((expense) => inRange(expense.expenseDate, from, to));

  const interestCents = filteredPayments.reduce((acc, payment) => acc + payment.interestCents, 0);
  const moraCents = filteredPayments.reduce((acc, payment) => acc + payment.moraCents, 0);
  const feeCents = filteredPayments.reduce((acc, payment) => acc + payment.feeCents, 0);
  const principalCollectedCents = filteredPayments.reduce((acc, payment) => acc + payment.principalCents, 0);
  const totalCollectedCents = filteredPayments.reduce((acc, payment) => acc + payment.amountCents, 0);
  const expensesCents = filteredExpenses.reduce((acc, expense) => acc + expense.amountCents, 0);
  const grossIncomeCents = interestCents + moraCents + feeCents;

  return {
    from,
    to,
    interestCents,
    moraCents,
    feeCents,
    grossIncomeCents,
    principalCollectedCents,
    totalCollectedCents,
    expensesCents,
    netIncomeCents: grossIncomeCents - expensesCents,
    cashInCents: totalCollectedCents,
    cashOutCents: expensesCents,
    netCashCents: totalCollectedCents - expensesCents,
    paymentsCount: filteredPayments.length,
    expensesCount: filteredExpenses.length,
  };
}

export interface DailySeriesPoint {
  date: ISODate;
  collectedCents: Cents;
  expensesCents: Cents;
  netCents: Cents;
}

export function buildDailySeries(
  payments: readonly ReportPayment[],
  expenses: readonly ReportExpense[],
  from: ISODate,
  to: ISODate,
): DailySeriesPoint[] {
  const collected = new Map<string, Cents>();
  const spent = new Map<string, Cents>();
  for (const payment of payments) {
    if (!inRange(payment.paidDate, from, to)) continue;
    collected.set(payment.paidDate, (collected.get(payment.paidDate) ?? 0) + payment.amountCents);
  }
  for (const expense of expenses) {
    if (!inRange(expense.expenseDate, from, to)) continue;
    spent.set(expense.expenseDate, (spent.get(expense.expenseDate) ?? 0) + expense.amountCents);
  }
  return eachDay(from, to).map((date) => {
    const collectedCents = collected.get(date) ?? 0;
    const expensesCents = spent.get(date) ?? 0;
    return { date, collectedCents, expensesCents, netCents: collectedCents - expensesCents };
  });
}

export interface CollectorPerformance {
  collectorId: string;
  collectorName: string;
  paymentsCount: number;
  totalCents: Cents;
  principalCents: Cents;
  interestCents: Cents;
  moraCents: Cents;
  feeCents: Cents;
}

export function buildCollectorPerformance(
  payments: readonly ReportPayment[],
  from: ISODate,
  to: ISODate,
): CollectorPerformance[] {
  const map = new Map<string, CollectorPerformance>();
  for (const payment of payments) {
    if (!inRange(payment.paidDate, from, to)) continue;
    const current =
      map.get(payment.collectorId) ??
      {
        collectorId: payment.collectorId,
        collectorName: payment.collectorName ?? payment.collectorId,
        paymentsCount: 0,
        totalCents: 0,
        principalCents: 0,
        interestCents: 0,
        moraCents: 0,
        feeCents: 0,
      };
    current.paymentsCount += 1;
    current.totalCents += payment.amountCents;
    current.principalCents += payment.principalCents;
    current.interestCents += payment.interestCents;
    current.moraCents += payment.moraCents;
    current.feeCents += payment.feeCents;
    map.set(payment.collectorId, current);
  }
  return [...map.values()].sort((a, b) => b.totalCents - a.totalCents);
}

export interface CategoryTotal {
  category: string;
  totalCents: Cents;
  count: number;
}

export function buildExpenseByCategory(
  expenses: readonly ReportExpense[],
  from: ISODate,
  to: ISODate,
): CategoryTotal[] {
  const map = new Map<string, CategoryTotal>();
  for (const expense of expenses) {
    if (!inRange(expense.expenseDate, from, to)) continue;
    const current = map.get(expense.category) ?? { category: expense.category, totalCents: 0, count: 0 };
    current.totalCents += expense.amountCents;
    current.count += 1;
    map.set(expense.category, current);
  }
  return [...map.values()].sort((a, b) => b.totalCents - a.totalCents);
}

export interface CollectionMethodTotal {
  method: string;
  totalCents: Cents;
  count: number;
}

export function buildCollectionByMethod(
  payments: readonly ReportPayment[],
  from: ISODate,
  to: ISODate,
): CollectionMethodTotal[] {
  const map = new Map<string, CollectionMethodTotal>();
  for (const payment of payments) {
    if (!inRange(payment.paidDate, from, to)) continue;
    const current = map.get(payment.method) ?? { method: payment.method, totalCents: 0, count: 0 };
    current.totalCents += payment.amountCents;
    current.count += 1;
    map.set(payment.method, current);
  }
  return [...map.values()].sort((a, b) => b.totalCents - a.totalCents);
}

/** Previous period of the same length, for month-over-month comparisons. */
export function previousPeriod(from: ISODate, to: ISODate): { from: ISODate; to: ISODate } {
  const days = eachDay(from, to).length;
  return { from: addDays(from, -days), to: addDays(from, -1) };
}

export function csvEscape(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let text = String(value);
  // CSV/Excel formula injection: force a literal string.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function toCsv(
  headers: readonly string[],
  rows: readonly (readonly (string | number | null | undefined)[])[],
): string {
  const lines = [headers.map(csvEscape).join(',')];
  for (const row of rows) lines.push(row.map(csvEscape).join(','));
  // BOM so Excel opens UTF-8 (Spanish accents) correctly.
  return `\uFEFF${lines.join('\r\n')}`;
}

export function csvFilename(prefix: string, from: ISODate, to: ISODate): string {
  return `${prefix}_${from}_${to}.csv`;
}
