import { ValidationError } from '../core/errors';
import { isValidISODate } from '../core/dates';
import { formatMoney } from '../core/money';
import { hasGlobalScope, hasPermission } from '../core/rbac';
import { computeCapitalSummary, computeCashPosition, type CapitalSummary, type CashPosition, type LoanBookSummary } from '../core/portfolio';
import {
  buildCollectionByMethod,
  buildCollectorPerformance,
  buildDailySeries,
  buildExpenseByCategory,
  buildIncomeStatement,
  csvFilename,
  previousPeriod,
  toCsv,
  type IncomeStatement,
  type ReportExpense,
  type ReportPayment,
} from '../core/reports';
import { BaseService, type ServiceDeps } from './base';
import { loadCashEntries, PortfolioService } from './portfolio-service';

export interface DashboardPayment {
  id: string;
  receiptNumber: string;
  clientName: string;
  amountCents: number;
  paidAt: string;
  method: string;
  collectorName: string;
}

export interface DashboardData {
  asOf: string;
  book: LoanBookSummary;
  cash: CashPosition | null;
  capital: CapitalSummary | null;
  today: { collectedCents: number; paymentsCount: number; dueCents: number; dueCount: number };
  counts: {
    clients: number;
    activeLoans: number;
    draftLoans: number;
    pendingVerification: number;
    collectors: number;
  };
  recentPayments: DashboardPayment[];
}

export interface ReportBundle {
  from: string;
  to: string;
  statement: IncomeStatement;
  previous: IncomeStatement;
  daily: ReturnType<typeof buildDailySeries>;
  collectors: ReturnType<typeof buildCollectorPerformance>;
  categories: ReturnType<typeof buildExpenseByCategory>;
  methods: ReturnType<typeof buildCollectionByMethod>;
}

export class ReportService extends BaseService {
  private readonly portfolio: PortfolioService;

  constructor(deps: ServiceDeps) {
    super(deps);
    this.portfolio = new PortfolioService(deps);
  }

  private assertRange(from: string, to: string): void {
    if (!isValidISODate(from) || !isValidISODate(to)) throw new ValidationError('Rango de fechas inválido.');
    if (from > to) throw new ValidationError('La fecha inicial no puede ser mayor que la final.');
    const days = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;
    if (days > 731) throw new ValidationError('El rango no puede superar dos años.');
  }

  private async loadPayments(): Promise<ReportPayment[]> {
    const rows = await this.driver.all<{
      id: string;
      receipt_number: string;
      paid_date: string;
      collector_id: string;
      collector_name: string | null;
      method: string;
      amount_cents: number;
      mora_cents: number;
      interest_cents: number;
      fee_cents: number;
      principal_cents: number;
    }>(
      `SELECT p.id, p.receipt_number, p.paid_date, p.collector_id, u.display_name AS collector_name, p.method,
              p.amount_cents, p.mora_cents, p.interest_cents, p.fee_cents, p.principal_cents
       FROM payments p LEFT JOIN users u ON u.id = p.collector_id
       WHERE p.status = 'posted'`,
    );
    return rows.map((row) => ({
      id: row.id,
      receiptNumber: row.receipt_number,
      paidDate: row.paid_date,
      collectorId: row.collector_id,
      collectorName: row.collector_name ?? '',
      method: row.method,
      amountCents: row.amount_cents,
      moraCents: row.mora_cents,
      interestCents: row.interest_cents,
      feeCents: row.fee_cents,
      principalCents: row.principal_cents,
    }));
  }

  private async loadExpenses(): Promise<ReportExpense[]> {
    const rows = await this.driver.all<{
      id: string;
      expense_date: string;
      category: string;
      amount_cents: number;
      description_enc: string;
    }>("SELECT id, expense_date, category, amount_cents, description_enc FROM expenses WHERE status = 'posted'");
    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        expenseDate: row.expense_date,
        category: row.category,
        amountCents: row.amount_cents,
        description: await this.cipher.decrypt(row.description_enc),
      })),
    );
  }

  async incomeStatement(from: string, to: string): Promise<{ statement: IncomeStatement; previous: IncomeStatement }> {
    this.actor('reports.view');
    this.assertRange(from, to);
    const [payments, expenses] = await Promise.all([this.loadPayments(), this.loadExpenses()]);
    const previous = previousPeriod(from, to);
    return {
      statement: buildIncomeStatement(payments, expenses, from, to),
      previous: buildIncomeStatement(payments, expenses, previous.from, previous.to),
    };
  }

  async bundle(from: string, to: string): Promise<ReportBundle> {
    this.actor('reports.view');
    this.assertRange(from, to);
    const [payments, expenses] = await Promise.all([this.loadPayments(), this.loadExpenses()]);
    const previous = previousPeriod(from, to);
    return {
      from,
      to,
      statement: buildIncomeStatement(payments, expenses, from, to),
      previous: buildIncomeStatement(payments, expenses, previous.from, previous.to),
      daily: buildDailySeries(payments, expenses, from, to),
      collectors: buildCollectorPerformance(payments, from, to),
      categories: buildExpenseByCategory(expenses, from, to),
      methods: buildCollectionByMethod(payments, from, to),
    };
  }

  async dashboard(): Promise<DashboardData> {
    const actor = this.actor('dashboard.view');
    const scopedCollector = hasGlobalScope(actor.role) ? undefined : actor.userId;
    const asOf = this.today();

    const book = await this.portfolio.book('dashboard.view', asOf, scopedCollector);
    const entries = await loadCashEntries(this.driver);
    const cash = computeCashPosition(entries);
    const canSeeCash = hasPermission(actor.role, 'treasury.view');

    const scopeClause = scopedCollector ? ' AND collector_id = ?' : '';
    const scopeParams = scopedCollector ? [scopedCollector] : [];

    const todayRow = await this.driver.get<{ n: number; total: number }>(
      `SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents), 0) AS total FROM payments
       WHERE status = 'posted' AND paid_date = ?${scopeClause}`,
      [asOf, ...scopeParams],
    );
    const clientsRow = await this.driver.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM clients WHERE 1=1${scopedCollector ? ' AND collector_id = ?' : ''}`,
      scopeParams,
    );
    const draftRow = await this.driver.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM loans WHERE status = 'draft'${scopedCollector ? ' AND collector_id = ?' : ''}`,
      scopeParams,
    );
    const pendingRow = await this.driver.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM clients WHERE id_verification_status = 'pending'${scopedCollector ? ' AND collector_id = ?' : ''}`,
      scopeParams,
    );
    const collectorsRow = hasGlobalScope(actor.role)
      ? await this.driver.get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE role = 'collector' AND active = 1")
      : { n: 0 };

    const recent = await this.driver.all<{
      id: string;
      receipt_number: string;
      first_name: string;
      last_name: string;
      amount_cents: number;
      paid_at: string;
      method: string;
      collector_name: string | null;
    }>(
      `SELECT p.id, p.receipt_number, c.first_name, c.last_name, p.amount_cents, p.paid_at, p.method,
              u.display_name AS collector_name
       FROM payments p JOIN clients c ON c.id = p.client_id LEFT JOIN users u ON u.id = p.collector_id
       WHERE p.status = 'posted'${scopedCollector ? ' AND p.collector_id = ?' : ''}
       ORDER BY p.paid_at DESC LIMIT 5`,
      scopeParams,
    );

    return {
      asOf,
      book,
      cash: canSeeCash ? cash : null,
      capital: canSeeCash ? computeCapitalSummary(cash, book) : null,
      today: {
        collectedCents: todayRow?.total ?? 0,
        paymentsCount: todayRow?.n ?? 0,
        dueCents: book.dueTodayCents,
        dueCount: book.installmentsDue,
      },
      counts: {
        clients: clientsRow?.n ?? 0,
        activeLoans: book.activeLoans,
        draftLoans: draftRow?.n ?? 0,
        pendingVerification: pendingRow?.n ?? 0,
        collectors: collectorsRow?.n ?? 0,
      },
      recentPayments: recent.map((row) => ({
        id: row.id,
        receiptNumber: row.receipt_number,
        clientName: `${row.first_name} ${row.last_name}`.trim(),
        amountCents: row.amount_cents,
        paidAt: row.paid_at,
        method: row.method,
        collectorName: row.collector_name ?? '',
      })),
    };
  }

  async portfolioCsv(): Promise<{ filename: string; content: string }> {
    this.actor('reports.export');
    const asOf = this.today();
    const rows = await this.driver.all<{
      code: string;
      first_name: string;
      last_name: string;
      status: string;
      principal_cents: number;
      total_cents: number;
      first_due_date: string;
      collector_name: string | null;
    }>(
      `SELECT l.code, c.first_name, c.last_name, l.status, l.principal_cents, l.total_cents, l.first_due_date,
              u.display_name AS collector_name
       FROM loans l JOIN clients c ON c.id = l.client_id LEFT JOIN users u ON u.id = l.collector_id
       ORDER BY l.created_at DESC`,
    );
    const content = toCsv(
      ['Código', 'Cliente', 'Estado', 'Capital', 'Total', 'Primera cuota', 'Cobrador'],
      rows.map((row) => [
        row.code,
        `${row.first_name} ${row.last_name}`.trim(),
        row.status,
        formatMoney(row.principal_cents),
        formatMoney(row.total_cents),
        row.first_due_date,
        row.collector_name ?? '',
      ]),
    );
    return { filename: csvFilename('cartera', asOf, asOf), content };
  }

  async exportCsv(kind: 'payments' | 'expenses' | 'collectors', from: string, to: string) {
    this.actor('reports.export');
    this.assertRange(from, to);
    const [payments, expenses] = await Promise.all([this.loadPayments(), this.loadExpenses()]);
    const inRange = <T extends { paidDate?: string; expenseDate?: string }>(row: T, date: string) =>
      date >= from && date <= to;

    if (kind === 'payments') {
      const rows = payments.filter((payment) => inRange(payment, payment.paidDate));
      const content = toCsv(
        ['Recibo', 'Fecha', 'Cobrador', 'Método', 'Mora', 'Interés', 'Cargo', 'Capital', 'Total'],
        rows.map((payment) => [
          payment.receiptNumber ?? payment.id,
          payment.paidDate,
          payment.collectorName ?? '',
          payment.method,
          formatMoney(payment.moraCents),
          formatMoney(payment.interestCents),
          formatMoney(payment.feeCents),
          formatMoney(payment.principalCents),
          formatMoney(payment.amountCents),
        ]),
      );
      return { filename: csvFilename('cobros', from, to), content };
    }

    if (kind === 'expenses') {
      const rows = expenses.filter((expense) => inRange(expense, expense.expenseDate));
      const content = toCsv(
        ['Fecha', 'Categoría', 'Descripción', 'Monto'],
        rows.map((expense) => [
          expense.expenseDate,
          expense.category,
          expense.description ?? '',
          formatMoney(expense.amountCents),
        ]),
      );
      return { filename: csvFilename('gastos', from, to), content };
    }

    const rows = buildCollectorPerformance(payments, from, to);
    const content = toCsv(
      ['Cobrador', 'Pagos', 'Total', 'Capital', 'Interés', 'Mora', 'Cargos'],
      rows.map((row) => [
        row.collectorName,
        row.paymentsCount,
        formatMoney(row.totalCents),
        formatMoney(row.principalCents),
        formatMoney(row.interestCents),
        formatMoney(row.moraCents),
        formatMoney(row.feeCents),
      ]),
    );
    return { filename: csvFilename('cobradores', from, to), content };
  }
}
