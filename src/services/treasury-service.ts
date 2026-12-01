import { ConflictError, ValidationError } from '../core/errors';
import { isValidISODate } from '../core/dates';
import { newId } from '../core/ids';
import { formatMoney } from '../core/money';
import type { CashEntryKind, CashPosition } from '../core/portfolio';
import { BaseService, type ServiceDeps } from './base';
import { loadCashEntries, PortfolioService } from './portfolio-service';

export interface TreasuryEntryRecord {
  id: string;
  entryDate: string;
  kind: CashEntryKind;
  amountCents: number;
  refType: string | null;
  refId: string | null;
  description: string;
  createdAt: string;
  createdBy: string;
}

export interface TreasuryQuery {
  from?: string;
  to?: string;
  kind?: CashEntryKind;
  limit?: number;
  offset?: number;
}

export class TreasuryService extends BaseService {
  private readonly portfolio: PortfolioService;

  constructor(deps: ServiceDeps) {
    super(deps);
    this.portfolio = new PortfolioService(deps);
  }

  async position(): Promise<CashPosition> {
    this.actor('treasury.view');
    return this.portfolio.cash();
  }

  async capital() {
    this.actor('treasury.view');
    return this.portfolio.capital();
  }

  async entries(query: TreasuryQuery = {}): Promise<{ rows: TreasuryEntryRecord[]; total: number }> {
    this.actor('treasury.view');
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (query.from) {
      if (!isValidISODate(query.from)) throw new ValidationError('Fecha inicial inválida.');
      where.push('entry_date >= ?');
      params.push(query.from);
    }
    if (query.to) {
      if (!isValidISODate(query.to)) throw new ValidationError('Fecha final inválida.');
      where.push('entry_date <= ?');
      params.push(query.to);
    }
    if (query.kind) {
      where.push('kind = ?');
      params.push(query.kind);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await this.driver.get<{ n: number }>(`SELECT COUNT(*) AS n FROM cash_entries ${clause}`, params);
    const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
    const offset = Math.max(query.offset ?? 0, 0);
    const rows = await this.driver.all<{
      id: string;
      entry_date: string;
      kind: CashEntryKind;
      amount_cents: number;
      ref_type: string | null;
      ref_id: string | null;
      description: string;
      created_at: string;
      created_by: string;
    }>(`SELECT * FROM cash_entries ${clause} ORDER BY entry_date DESC, created_at DESC LIMIT ? OFFSET ?`, [
      ...params,
      limit,
      offset,
    ]);
    return {
      rows: rows.map((row) => ({
        id: row.id,
        entryDate: row.entry_date,
        kind: row.kind,
        amountCents: row.amount_cents,
        refType: row.ref_type,
        refId: row.ref_id,
        description: row.description,
        createdAt: row.created_at,
        createdBy: row.created_by,
      })),
      total: total?.n ?? 0,
    };
  }

  private assertAmount(amountCents: number, label: string): void {
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      throw new ValidationError(`${label} debe ser un monto positivo.`);
    }
  }

  private assertDate(date: string): void {
    if (!isValidISODate(date)) throw new ValidationError('Fecha inválida.');
  }

  private async currentBalance(): Promise<number> {
    const row = await this.driver.get<{ n: number }>('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM cash_entries');
    return row?.n ?? 0;
  }

  private async insertEntry(
    kind: CashEntryKind,
    amountCents: number,
    date: string,
    description: string,
    action: string,
    detail: unknown,
  ): Promise<void> {
    const actor = this.actor('treasury.adjust');
    this.assertDate(date);
    await this.driver.transaction(async (tx) => {
      const balanceRow = await tx.get<{ n: number }>('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM cash_entries');
      const balance = balanceRow?.n ?? 0;
      if (balance + amountCents < 0) {
        throw new ConflictError(
          `Caja insuficiente: disponible ${formatMoney(balance)}, solicitado ${formatMoney(-amountCents)}.`,
        );
      }
      await tx.run(
        `INSERT INTO cash_entries (id, entry_date, kind, amount_cents, ref_type, ref_id, description, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [newId('cash'), date, kind, amountCents, null, null, description, this.nowIso(), actor.userId],
      );
      await this.audit(tx, action, 'cash_entry', null, detail);
    });
  }

  async contribute(amountCents: number, note = '', date = this.today()): Promise<void> {
    this.actor('treasury.adjust');
    this.assertAmount(amountCents, 'El aporte');
    const clean = note.trim().slice(0, 200);
    await this.insertEntry(
      'contribution',
      amountCents,
      date,
      clean ? `Aporte de capital: ${clean}` : 'Aporte de capital',
      'treasury.contribution',
      { amountCents, date, note: clean },
    );
  }

  async withdraw(amountCents: number, note = '', date = this.today()): Promise<void> {
    this.actor('treasury.adjust');
    this.assertAmount(amountCents, 'El retiro');
    const clean = note.trim().slice(0, 200);
    await this.insertEntry(
      'withdrawal',
      -amountCents,
      date,
      clean ? `Retiro de capital: ${clean}` : 'Retiro de capital',
      'treasury.withdrawal',
      { amountCents, date, note: clean },
    );
  }

  /** Manual correction (positive or negative) with a mandatory reason. */
  async adjust(amountCents: number, reason: string, date = this.today()): Promise<void> {
    this.actor('treasury.adjust');
    if (!Number.isSafeInteger(amountCents) || amountCents === 0) {
      throw new ValidationError('El ajuste debe ser un monto distinto de cero.');
    }
    const clean = reason.trim().slice(0, 300);
    if (clean.length < 5) throw new ValidationError('Indique el motivo del ajuste.');
    await this.insertEntry('adjustment', amountCents, date, `Ajuste: ${clean}`, 'treasury.adjust', {
      amountCents,
      date,
      reason: clean,
    });
  }

  /** Opening balance recorded during the setup wizard. */
  async setOpeningBalance(amountCents: number): Promise<void> {
    const actor = this.actor('treasury.adjust');
    if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
      throw new ValidationError('El saldo inicial no es válido.');
    }
    const existing = await this.driver.get<{ n: number }>("SELECT COUNT(*) AS n FROM cash_entries WHERE kind = 'opening'");
    if ((existing?.n ?? 0) > 0) throw new ConflictError('El saldo inicial ya fue registrado.');
    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO cash_entries (id, entry_date, kind, amount_cents, ref_type, ref_id, description, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [newId('cash'), this.today(), 'opening', amountCents, null, null, 'Saldo inicial de caja', this.nowIso(), actor.userId],
      );
      await this.audit(tx, 'treasury.opening', 'cash_entry', null, { amountCents });
    });
  }

  async entriesForRange(from: string, to: string) {
    this.actor('treasury.view');
    return loadCashEntries(this.driver, from, to);
  }
}
