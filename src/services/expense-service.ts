import { ConflictError, NotFoundError, ValidationError } from '../core/errors';
import { isValidISODate } from '../core/dates';
import { newExpenseCode, newId } from '../core/ids';
import { formatMoney } from '../core/money';
import { expenseInputSchema, validateOrThrow, type ExpenseInput } from '../core/validation';
import { nextCounter } from '../data/driver';
import { BaseService, type ServiceDeps } from './base';

export interface ExpenseRecord {
  id: string;
  code: string;
  expenseDate: string;
  category: string;
  amountCents: number;
  description: string;
  hasReceipt: boolean;
  status: 'posted' | 'voided';
  voidedBy: string | null;
  voidedAt: string | null;
  voidReason: string;
  createdAt: string;
  createdBy: string;
}

interface ExpenseRow {
  id: string;
  code: string;
  expense_date: string;
  category: string;
  amount_cents: number;
  description_enc: string;
  receipt_enc: string | null;
  status: 'posted' | 'voided';
  voided_by: string | null;
  voided_at: string | null;
  void_reason_enc: string | null;
  created_at: string;
  created_by: string;
}

export interface ExpenseQuery {
  from?: string;
  to?: string;
  category?: string;
  status?: 'posted' | 'voided';
  limit?: number;
  offset?: number;
}

export class ExpenseService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  private async toRecord(row: ExpenseRow, withReceipt = false): Promise<ExpenseRecord & { receiptDataUrl?: string }> {
    const [description, voidReason, receipt] = await Promise.all([
      this.cipher.decrypt(row.description_enc),
      this.cipher.decryptOptional(row.void_reason_enc),
      withReceipt ? this.cipher.decryptOptional(row.receipt_enc) : Promise.resolve(null),
    ]);
    return {
      id: row.id,
      code: row.code,
      expenseDate: row.expense_date,
      category: row.category,
      amountCents: row.amount_cents,
      description,
      hasReceipt: Boolean(row.receipt_enc),
      status: row.status,
      voidedBy: row.voided_by,
      voidedAt: row.voided_at,
      voidReason: voidReason ?? '',
      createdAt: row.created_at,
      createdBy: row.created_by,
      ...(withReceipt ? { receiptDataUrl: receipt ?? undefined } : {}),
    };
  }

  async create(input: ExpenseInput): Promise<ExpenseRecord> {
    const actor = this.actor('expenses.create');
    const data = validateOrThrow(expenseInputSchema, input, 'Gasto');
    if (data.expenseDate > this.today()) throw new ValidationError('El gasto no puede tener fecha futura.');

    const descriptionEnc = await this.cipher.encrypt(data.description);
    const receiptEnc = await this.cipher.encryptOptional(data.receiptDataUrl);
    const year = Number(data.expenseDate.slice(0, 4));
    const id = newId('exp');

    await this.driver.transaction(async (tx) => {
      const balanceRow = await tx.get<{ n: number }>('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM cash_entries');
      const balance = balanceRow?.n ?? 0;
      if (balance < data.amountCents) {
        throw new ConflictError(
          `Caja insuficiente: disponible ${formatMoney(balance)}, gasto ${formatMoney(data.amountCents)}.`,
        );
      }
      const sequence = await nextCounter(tx, `expense_${year}`);
      const code = newExpenseCode(sequence, year);
      await tx.run(
        `INSERT INTO expenses (id, code, expense_date, category, amount_cents, description_enc, receipt_enc, status, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [id, code, data.expenseDate, data.category, data.amountCents, descriptionEnc, receiptEnc, 'posted', this.nowIso(), actor.userId],
      );
      await tx.run(
        `INSERT INTO cash_entries (id, entry_date, kind, amount_cents, ref_type, ref_id, description, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          newId('cash'), data.expenseDate, 'expense', -data.amountCents, 'expense', id,
          `Gasto ${code}`, this.nowIso(), actor.userId,
        ],
      );
      await this.audit(tx, 'expense.create', 'expense', id, {
        code,
        category: data.category,
        amountCents: data.amountCents,
      });
    });

    const row = await this.driver.get<ExpenseRow>('SELECT * FROM expenses WHERE id = ?', [id]);
    return this.toRecord(row as ExpenseRow);
  }

  async get(expenseId: string, withReceipt = false): Promise<ExpenseRecord & { receiptDataUrl?: string }> {
    this.actor('expenses.view');
    const row = await this.driver.get<ExpenseRow>('SELECT * FROM expenses WHERE id = ?', [expenseId]);
    if (!row) throw new NotFoundError('El gasto');
    return this.toRecord(row, withReceipt);
  }

  async list(query: ExpenseQuery = {}): Promise<{ rows: ExpenseRecord[]; total: number }> {
    this.actor('expenses.view');
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (query.from) {
      if (!isValidISODate(query.from)) throw new ValidationError('Fecha inicial inválida.');
      where.push('expense_date >= ?');
      params.push(query.from);
    }
    if (query.to) {
      if (!isValidISODate(query.to)) throw new ValidationError('Fecha final inválida.');
      where.push('expense_date <= ?');
      params.push(query.to);
    }
    if (query.category) {
      where.push('category = ?');
      params.push(query.category);
    }
    if (query.status) {
      where.push('status = ?');
      params.push(query.status);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await this.driver.get<{ n: number }>(`SELECT COUNT(*) AS n FROM expenses ${clause}`, params);
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);
    const rows = await this.driver.all<ExpenseRow>(
      `SELECT * FROM expenses ${clause} ORDER BY expense_date DESC, created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );
    return { rows: await Promise.all(rows.map((row) => this.toRecord(row))), total: total?.n ?? 0 };
  }

  async void(expenseId: string, reason: string): Promise<void> {
    const actor = this.actor('expenses.void');
    const cleanReason = (reason ?? '').trim().slice(0, 300);
    if (cleanReason.length < 5) throw new ValidationError('Indique el motivo de la anulación.');
    const row = await this.driver.get<ExpenseRow>('SELECT * FROM expenses WHERE id = ?', [expenseId]);
    if (!row) throw new NotFoundError('El gasto');
    if (row.status === 'voided') throw new ConflictError('Este gasto ya fue anulado.');
    const reasonEnc = await this.cipher.encrypt(cleanReason);
    const now = this.nowIso();
    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO cash_entries (id, entry_date, kind, amount_cents, ref_type, ref_id, description, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          newId('cash'), this.today(), 'reversal', row.amount_cents, 'expense', expenseId,
          `Anulación gasto ${row.code}`, now, actor.userId,
        ],
      );
      await tx.run(
        `UPDATE expenses SET status = 'voided', voided_by = ?, voided_at = ?, void_reason_enc = ? WHERE id = ?`,
        [actor.userId, now, reasonEnc, expenseId],
      );
      await this.audit(tx, 'expense.void', 'expense', expenseId, {
        code: row.code,
        amountCents: row.amount_cents,
        reason: cleanReason,
      });
    });
  }
}
