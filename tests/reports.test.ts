import { describe, expect, it } from 'vitest';
import {
  buildCollectionByMethod,
  buildCollectorPerformance,
  buildDailySeries,
  buildExpenseByCategory,
  buildIncomeStatement,
  csvEscape,
  csvFilename,
  previousPeriod,
  toCsv,
  type ReportExpense,
  type ReportPayment,
} from '../src/core/reports';

const payments: ReportPayment[] = [
  {
    id: 'p1', paidDate: '2026-01-05', collectorId: 'u1', collectorName: 'Ana', method: 'cash',
    amountCents: 11_500, moraCents: 500, interestCents: 1000, feeCents: 0, principalCents: 10_000,
  },
  {
    id: 'p2', paidDate: '2026-01-06', collectorId: 'u2', collectorName: 'Luis', method: 'transfer',
    amountCents: 5000, moraCents: 0, interestCents: 500, feeCents: 0, principalCents: 4500,
  },
  {
    id: 'p3', paidDate: '2026-02-02', collectorId: 'u1', collectorName: 'Ana', method: 'cash',
    amountCents: 99_999, moraCents: 0, interestCents: 0, feeCents: 0, principalCents: 99_999,
  },
];

const expenses: ReportExpense[] = [
  { id: 'e1', expenseDate: '2026-01-07', category: 'transport', amountCents: 2000, description: 'Gasolina' },
  { id: 'e2', expenseDate: '2026-02-01', category: 'rent', amountCents: 10_000, description: 'Alquiler' },
];

describe('income statement', () => {
  it('separates income from principal and subtracts expenses', () => {
    const statement = buildIncomeStatement(payments, expenses, '2026-01-01', '2026-01-31');
    expect(statement.interestCents).toBe(1500);
    expect(statement.moraCents).toBe(500);
    expect(statement.grossIncomeCents).toBe(2000);
    expect(statement.principalCollectedCents).toBe(14_500);
    expect(statement.totalCollectedCents).toBe(16_500);
    expect(statement.expensesCents).toBe(2000);
    expect(statement.netIncomeCents).toBe(0);
    expect(statement.netCashCents).toBe(14_500);
    expect(statement.paymentsCount).toBe(2);
    expect(statement.expensesCount).toBe(1);
  });

  it('returns zeroes for an empty period', () => {
    const statement = buildIncomeStatement(payments, expenses, '2025-01-01', '2025-01-31');
    expect(statement.totalCollectedCents).toBe(0);
    expect(statement.netIncomeCents).toBe(0);
  });
});

describe('daily series', () => {
  it('fills every day including empty ones', () => {
    const series = buildDailySeries(payments, expenses, '2026-01-05', '2026-01-07');
    expect(series).toHaveLength(3);
    expect(series[0]).toEqual({ date: '2026-01-05', collectedCents: 11_500, expensesCents: 0, netCents: 11_500 });
    expect(series[1].collectedCents).toBe(5000);
    expect(series[2].expensesCents).toBe(2000);
    expect(series[2].netCents).toBe(-2000);
  });
});

describe('grouping', () => {
  it('ranks collectors by amount collected', () => {
    const rows = buildCollectorPerformance(payments, '2026-01-01', '2026-01-31');
    expect(rows.map((row) => row.collectorId)).toEqual(['u1', 'u2']);
    expect(rows[0].totalCents).toBe(11_500);
    expect(rows[0].paymentsCount).toBe(1);
  });

  it('totals expenses by category', () => {
    const rows = buildExpenseByCategory(expenses, '2026-01-01', '2026-12-31');
    expect(rows[0]).toEqual({ category: 'rent', totalCents: 10_000, count: 1 });
    expect(rows[1]).toEqual({ category: 'transport', totalCents: 2000, count: 1 });
  });

  it('totals collections by method', () => {
    const rows = buildCollectionByMethod(payments, '2026-01-01', '2026-01-31');
    expect(rows[0]).toEqual({ method: 'cash', totalCents: 11_500, count: 1 });
    expect(rows[1]).toEqual({ method: 'transfer', totalCents: 5000, count: 1 });
  });

  it('computes the previous period', () => {
    expect(previousPeriod('2026-01-08', '2026-01-31')).toEqual({ from: '2025-12-15', to: '2026-01-07' });
  });
});

describe('CSV export', () => {
  it('neutralizes spreadsheet formula injection', () => {
    expect(csvEscape('=1+1')).toBe("'=1+1");
    expect(csvEscape('+SUM(A1)')).toBe("'+SUM(A1)");
    expect(csvEscape('@cmd')).toBe("'@cmd");
    expect(csvEscape('-2+3')).toBe("'-2+3");
    expect(csvEscape('=cmd|\' /C calc\'!A0')).toBe("'=cmd|' /C calc'!A0");
  });

  it('keeps numeric values numeric', () => {
    expect(csvEscape(100)).toBe('100');
    expect(csvEscape(-100)).toBe('-100');
  });

  it('quotes commas, quotes and newlines', () => {
    expect(csvEscape('a,b')).toBe('"a,b"');
    expect(csvEscape('a"b')).toBe('"a""b"');
    expect(csvEscape('a\nb')).toBe('"a\nb"');
  });

  it('builds a UTF-8 BOM CSV with CRLF rows', () => {
    const csv = toCsv(['Nombre', 'Monto'], [['José, Núñez', 100]]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('\r\n');
    expect(csv).toContain('"José, Núñez"');
    expect(csvFilename('cobros', '2026-01-01', '2026-01-31')).toBe('cobros_2026-01-01_2026-01-31.csv');
  });
});
