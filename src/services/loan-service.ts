import { ConflictError, NotFoundError, ValidationError } from '../core/errors';
import { newId, newLoanCode } from '../core/ids';
import { buildSchedule, quoteLoan, type InterestMethod, type LoanQuote, type LoanTerms } from '../core/interest';
import { formatMoney } from '../core/money';
import { summarizeLoanMora, type InstallmentState, type MoraPolicy } from '../core/mora';
import { quotePayoff, type PayoffQuote } from '../core/allocation';
import { canAccessOwnedResource, hasGlobalScope } from '../core/rbac';
import { loanInputSchema, validateOrThrow, type LoanInput } from '../core/validation';
import { nextCounter } from '../data/driver';
import { BaseService, type ServiceDeps } from './base';
import { loadSettings } from './settings-store';

export type LoanStatus = 'draft' | 'active' | 'paid' | 'defaulted' | 'cancelled' | 'written_off';

interface LoanRow {
  id: string;
  code: string;
  client_id: string;
  principal_cents: number;
  interest_method: InterestMethod;
  rate_bps: number;
  rate_period: LoanTerms['ratePeriod'];
  frequency: LoanTerms['frequency'];
  term_periods: number;
  start_date: string;
  first_due_date: string;
  fee_cents: number;
  mora_daily_rate_bps: number;
  mora_grace_days: number;
  mora_cap_bps: number;
  late_fee_cents: number;
  total_interest_cents: number;
  total_fee_cents: number;
  total_cents: number;
  collector_id: string | null;
  purpose_enc: string | null;
  notes_enc: string | null;
  status: LoanStatus;
  disbursement_date: string | null;
  disbursed_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  cancel_reason_enc: string | null;
  contract_hash: string | null;
  contract_generated_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
}

interface InstallmentRow {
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
}

export interface LoanRecord {
  id: string;
  code: string;
  clientId: string;
  clientName: string;
  clientCode: string;
  clientPhone: string;
  principalCents: number;
  interestMethod: InterestMethod;
  rateBps: number;
  ratePeriod: LoanTerms['ratePeriod'];
  frequency: LoanTerms['frequency'];
  termPeriods: number;
  startDate: string;
  firstDueDate: string;
  feeCents: number;
  moraDailyRateBps: number;
  moraGraceDays: number;
  moraCapBps: number;
  lateFeeCents: number;
  totalInterestCents: number;
  totalFeeCents: number;
  totalCents: number;
  collectorId: string | null;
  purpose: string;
  notes: string;
  status: LoanStatus;
  disbursementDate: string | null;
  disbursedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  contractHash: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  installments: InstallmentState[];
}

export interface LoanSummary {
  id: string;
  code: string;
  clientId: string;
  clientName: string;
  clientCode: string;
  principalCents: number;
  totalCents: number;
  status: LoanStatus;
  frequency: LoanTerms['frequency'];
  termPeriods: number;
  startDate: string;
  firstDueDate: string;
  collectorId: string | null;
  disbursementDate: string | null;
  outstandingCents: number;
  paidCents: number;
  overdueDays: number;
  nextDueDate: string | null;
  installmentCents: number;
}

export interface LoanQuery {
  status?: LoanStatus;
  clientId?: string;
  collectorId?: string;
  overdueOnly?: boolean;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface LoanDetail {
  loan: LoanRecord;
  mora: ReturnType<typeof summarizeLoanMora>;
  payoff: PayoffQuote;
  balanceCents: number;
  paidCents: number;
}

export function loanMoraPolicy(loan: Pick<LoanRecord, 'moraDailyRateBps' | 'moraGraceDays' | 'moraCapBps' | 'lateFeeCents'>): MoraPolicy {
  return {
    dailyRateBps: loan.moraDailyRateBps,
    graceDays: loan.moraGraceDays,
    capBps: loan.moraCapBps,
    lateFeeCents: loan.lateFeeCents,
  };
}

function mapInstallment(row: InstallmentRow): InstallmentState {
  return {
    id: row.id,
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
  };
}

export class LoanService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  private async loadRow(loanId: string): Promise<LoanRow> {
    const row = await this.driver.get<LoanRow>('SELECT * FROM loans WHERE id = ?', [loanId]);
    if (!row) throw new NotFoundError('El préstamo');
    return row;
  }

  private assertAccess(row: LoanRow): void {
    const actor = this.actor();
    if (!canAccessOwnedResource(actor.role, actor.userId, row.collector_id)) {
      throw new NotFoundError('El préstamo');
    }
  }

  private async installmentsOf(loanId: string): Promise<InstallmentState[]> {
    const rows = await this.driver.all<InstallmentRow>(
      'SELECT * FROM installments WHERE loan_id = ? ORDER BY number ASC',
      [loanId],
    );
    return rows.map(mapInstallment);
  }

  private async toRecord(row: LoanRow): Promise<LoanRecord> {
    const client = await this.driver.get<{ first_name: string; last_name: string; code: string; phone_enc: string }>(
      'SELECT first_name, last_name, code, phone_enc FROM clients WHERE id = ?',
      [row.client_id],
    );
    const [purpose, notes] = await Promise.all([
      this.cipher.decryptOptional(row.purpose_enc),
      this.cipher.decryptOptional(row.notes_enc),
    ]);
    const installments = await this.installmentsOf(row.id);
    return {
      id: row.id,
      code: row.code,
      clientId: row.client_id,
      clientName: client ? `${client.first_name} ${client.last_name}`.trim() : '',
      clientCode: client?.code ?? '',
      clientPhone: client ? await this.cipher.decrypt(client.phone_enc) : '',
      principalCents: row.principal_cents,
      interestMethod: row.interest_method,
      rateBps: row.rate_bps,
      ratePeriod: row.rate_period,
      frequency: row.frequency,
      termPeriods: row.term_periods,
      startDate: row.start_date,
      firstDueDate: row.first_due_date,
      feeCents: row.fee_cents,
      moraDailyRateBps: row.mora_daily_rate_bps,
      moraGraceDays: row.mora_grace_days,
      moraCapBps: row.mora_cap_bps,
      lateFeeCents: row.late_fee_cents,
      totalInterestCents: row.total_interest_cents,
      totalFeeCents: row.total_fee_cents,
      totalCents: row.total_cents,
      collectorId: row.collector_id,
      purpose: purpose ?? '',
      notes: notes ?? '',
      status: row.status,
      disbursementDate: row.disbursement_date,
      disbursedBy: row.disbursed_by,
      approvedBy: row.approved_by,
      approvedAt: row.approved_at,
      contractHash: row.contract_hash,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      createdBy: row.created_by,
      installments,
    };
  }

  /** Pure quote for the loan form. No rows are written. */
  async quote(input: LoanInput): Promise<LoanQuote> {
    this.actor('loans.view');
    const data = validateOrThrow(loanInputSchema, input, 'Préstamo');
    return quoteLoan({
      principalCents: data.principalCents,
      rateBps: data.rateBps,
      ratePeriod: data.frequency,
      method: data.method,
      termPeriods: data.termPeriods,
      firstDueDate: data.firstDueDate,
      frequency: data.frequency,
      feeCents: data.feeCents,
    });
  }

  async create(input: LoanInput): Promise<LoanRecord> {
    const actor = this.actor('loans.create');
    const data = validateOrThrow(loanInputSchema, input, 'Préstamo');

    const client = await this.driver.get<{
      id: string;
      status: string;
      collector_id: string | null;
      id_verification_status: string;
      code: string;
    }>('SELECT id, status, collector_id, id_verification_status, code FROM clients WHERE id = ?', [data.clientId]);
    if (!client) throw new NotFoundError('El cliente');
    if (client.status !== 'active') throw new ValidationError('El cliente no está activo.');
    if (!canAccessOwnedResource(actor.role, actor.userId, client.collector_id)) {
      throw new NotFoundError('El cliente');
    }

    const settings = await loadSettings(this.driver);
    if (settings.requireIdVerification && client.id_verification_status !== 'verified') {
      throw new ValidationError('El cliente debe tener la identidad verificada antes de otorgar un préstamo.');
    }

    const collectorId = hasGlobalScope(actor.role) ? data.collectorId ?? client.collector_id : actor.userId;
    const terms: LoanTerms = {
      principalCents: data.principalCents,
      rateBps: data.rateBps,
      ratePeriod: data.frequency,
      method: data.method,
      termPeriods: data.termPeriods,
      firstDueDate: data.firstDueDate,
      frequency: data.frequency,
      feeCents: data.feeCents,
    };
    const schedule = buildSchedule(terms);
    const now = this.nowIso();
    const id = newId('loan');
    const year = Number(data.startDate.slice(0, 4));
    const [purposeEnc, notesEnc] = await Promise.all([
      this.cipher.encryptOptional(data.purpose),
      this.cipher.encryptOptional(data.notes),
    ]);

    await this.driver.transaction(async (tx) => {
      const sequence = await nextCounter(tx, 'loan');
      const code = newLoanCode(sequence, year);
      await tx.run(
        `INSERT INTO loans (
           id, code, client_id, principal_cents, interest_method, rate_bps, rate_period, frequency,
           term_periods, start_date, first_due_date, fee_cents, mora_daily_rate_bps, mora_grace_days,
           mora_cap_bps, late_fee_cents, total_interest_cents, total_fee_cents, total_cents,
           collector_id, purpose_enc, notes_enc, status, created_at, updated_at, created_by
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, code, data.clientId, data.principalCents, data.method, data.rateBps, data.frequency, data.frequency,
          data.termPeriods, data.startDate, data.firstDueDate, data.feeCents, data.moraDailyRateBps,
          data.moraGraceDays, data.moraCapBps, data.lateFeeCents, schedule.totalInterestCents,
          schedule.totalFeeCents, schedule.totalCents, collectorId, purposeEnc, notesEnc, 'draft', now, now, actor.userId,
        ],
      );
      for (const row of schedule.rows) {
        await tx.run(
          `INSERT INTO installments (id, loan_id, number, due_date, principal_cents, interest_cents, fee_cents)
           VALUES (?,?,?,?,?,?,?)`,
          [newId('ins'), id, row.number, row.dueDate, row.principalCents, row.interestCents, row.feeCents],
        );
      }
      await this.audit(tx, 'loan.create', 'loan', id, {
        code,
        clientId: data.clientId,
        principalCents: data.principalCents,
        termPeriods: data.termPeriods,
        totalCents: schedule.totalCents,
      });
    });

    return this.toRecord(await this.loadRow(id));
  }

  /**
   * Approves and disburses in one auditable step: the cash leaves the drawer
   * only when the loan becomes active, and never below zero unless an
   * administrator explicitly overrides it.
   */
  async disburse(
    loanId: string,
    options: { date?: string; overrideIdCheck?: boolean; allowNegativeCash?: boolean } = {},
  ): Promise<LoanRecord> {
    const actor = this.actor('loans.approve');
    const row = await this.loadRow(loanId);
    this.assertAccess(row);
    if (row.status !== 'draft') throw new ConflictError('Solo se puede desembolsar un préstamo en borrador.');

    const settings = await loadSettings(this.driver);
    const client = await this.driver.get<{ id_verification_status: string; status: string }>(
      'SELECT id_verification_status, status FROM clients WHERE id = ?',
      [row.client_id],
    );
    if (!client) throw new NotFoundError('El cliente');
    if (client.status !== 'active') throw new ValidationError('El cliente no está activo.');
    if (settings.requireIdVerification && client.id_verification_status !== 'verified') {
      if (!options.overrideIdCheck || actor.role !== 'admin') {
        throw new ValidationError('La identidad del cliente no está verificada.');
      }
    }

    const date = options.date ?? this.today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ValidationError('Fecha de desembolso inválida.');

    await this.driver.transaction(async (tx) => {
      const balanceRow = await tx.get<{ n: number }>('SELECT COALESCE(SUM(amount_cents), 0) AS n FROM cash_entries');
      const balance = balanceRow?.n ?? 0;
      if (balance < row.principal_cents) {
        const allow = options.allowNegativeCash && actor.role === 'admin';
        if (!allow) {
          throw new ConflictError(
            `Caja insuficiente: disponible ${formatMoney(balance)}, requerido ${formatMoney(row.principal_cents)}.`,
          );
        }
      }
      await tx.run(
        `UPDATE loans SET status = 'active', disbursement_date = ?, disbursed_by = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?`,
        [date, actor.userId, actor.userId, this.nowIso(), this.nowIso(), loanId],
      );
      await tx.run(
        `INSERT INTO cash_entries (id, entry_date, kind, amount_cents, ref_type, ref_id, description, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          newId('cash'),
          date,
          'disbursement',
          -row.principal_cents,
          'loan',
          loanId,
          `Desembolso ${row.code}`,
          this.nowIso(),
          actor.userId,
        ],
      );
      await this.audit(tx, 'loan.disburse', 'loan', loanId, {
        code: row.code,
        principalCents: row.principal_cents,
        date,
        negativeCashOverride: balance < row.principal_cents,
      });
    });

    return this.toRecord(await this.loadRow(loanId));
  }

  async cancel(loanId: string, reason: string): Promise<void> {
    const actor = this.actor('loans.cancel');
    const row = await this.loadRow(loanId);
    this.assertAccess(row);
    const cleanReason = (reason ?? '').trim().slice(0, 300);
    if (cleanReason.length < 5) throw new ValidationError('Indique el motivo de la cancelación.');

    const payments = await this.driver.get<{ n: number }>(
      "SELECT COUNT(*) AS n FROM payments WHERE loan_id = ? AND status = 'posted'",
      [loanId],
    );
    if ((payments?.n ?? 0) > 0) {
      throw new ConflictError('El préstamo tiene pagos registrados. Use una anulación o castigo contable.');
    }

    await this.driver.transaction(async (tx) => {
      if (row.status === 'active' && row.disbursement_date) {
        await tx.run(
          `INSERT INTO cash_entries (id, entry_date, kind, amount_cents, ref_type, ref_id, description, created_at, created_by)
           VALUES (?,?,?,?,?,?,?,?,?)`,
          [
            newId('cash'),
            this.today(),
            'reversal',
            row.principal_cents,
            'loan',
            loanId,
            `Reverso desembolso ${row.code}`,
            this.nowIso(),
            actor.userId,
          ],
        );
      }
      const reasonEnc = await this.cipher.encrypt(cleanReason);
      await tx.run(
        `UPDATE loans SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, cancel_reason_enc = ?, updated_at = ? WHERE id = ?`,
        [actor.userId, this.nowIso(), reasonEnc, this.nowIso(), loanId],
      );
      await this.audit(tx, 'loan.cancel', 'loan', loanId, { code: row.code, previousStatus: row.status, reason: cleanReason });
    });
  }

  /** Accounting write-off for an uncollectible loan. No cash movement. */
  async writeOff(loanId: string, reason: string): Promise<void> {
    const actor = this.actor('loans.cancel');
    const row = await this.loadRow(loanId);
    this.assertAccess(row);
    if (!['active', 'defaulted'].includes(row.status)) {
      throw new ConflictError('Solo se pueden castigar préstamos activos o en mora.');
    }
    const cleanReason = (reason ?? '').trim().slice(0, 300);
    if (cleanReason.length < 5) throw new ValidationError('Indique el motivo del castigo.');
    const reasonEnc = await this.cipher.encrypt(cleanReason);
    await this.driver.transaction(async (tx) => {
      await tx.run(
        `UPDATE loans SET status = 'written_off', cancel_reason_enc = ?, cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ?`,
        [reasonEnc, actor.userId, this.nowIso(), this.nowIso(), loanId],
      );
      await this.audit(tx, 'loan.write_off', 'loan', loanId, { code: row.code, reason: cleanReason });
    });
  }

  async get(loanId: string): Promise<LoanDetail> {
    this.actor('loans.view');
    const row = await this.loadRow(loanId);
    this.assertAccess(row);
    const loan = await this.toRecord(row);
    const policy = loanMoraPolicy(loan);
    const asOf = this.today();
    const mora = summarizeLoanMora(loan.installments, policy, asOf);
    const payoff = quotePayoff(loan.installments, policy, asOf);
    const paidCents = loan.installments.reduce(
      (acc, inst) =>
        acc + inst.paidPrincipalCents + inst.paidInterestCents + inst.paidFeeCents + inst.paidMoraCents,
      0,
    );
    return { loan, mora, payoff, balanceCents: payoff.totalCents, paidCents };
  }

  async list(query: LoanQuery = {}): Promise<{ rows: LoanSummary[]; total: number }> {
    const actor = this.actor('loans.view');
    const where: string[] = [];
    const params: (string | number)[] = [];

    if (!hasGlobalScope(actor.role)) {
      where.push('l.collector_id = ?');
      params.push(actor.userId);
    } else if (query.collectorId) {
      where.push('l.collector_id = ?');
      params.push(query.collectorId);
    }
    if (query.status) {
      where.push('l.status = ?');
      params.push(query.status);
    }
    if (query.clientId) {
      where.push('l.client_id = ?');
      params.push(query.clientId);
    }
    if (query.overdueOnly) {
      where.push(
        `EXISTS (SELECT 1 FROM installments i WHERE i.loan_id = l.id AND i.due_date < ?
           AND (i.principal_cents + i.interest_cents + i.fee_cents)
             > (i.paid_principal_cents + i.paid_interest_cents + i.paid_fee_cents))`,
      );
      params.push(this.today());
    }
    if (query.search) {
      const like = `%${query.search.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      where.push("(l.code LIKE ? ESCAPE '\\' OR c.first_name LIKE ? ESCAPE '\\' OR c.last_name LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }

    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const from = 'FROM loans l JOIN clients c ON c.id = l.client_id';
    const total = await this.driver.get<{ n: number }>(`SELECT COUNT(*) AS n ${from} ${clause}`, params);
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);
    const rows = await this.driver.all<LoanRow & { first_name: string; last_name: string; client_code: string }>(
      `SELECT l.*, c.first_name, c.last_name, c.code AS client_code ${from} ${clause} ORDER BY l.created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );

    const asOf = this.today();
    const summaries: LoanSummary[] = [];
    for (const row of rows) {
      const installments = await this.installmentsOf(row.id);
      const policy = {
        dailyRateBps: row.mora_daily_rate_bps,
        graceDays: row.mora_grace_days,
        capBps: row.mora_cap_bps,
        lateFeeCents: row.late_fee_cents,
      };
      const payoff = quotePayoff(installments, policy, asOf);
      const mora = summarizeLoanMora(installments, policy, asOf);
      const paidCents = installments.reduce(
        (acc, inst) =>
          acc + inst.paidPrincipalCents + inst.paidInterestCents + inst.paidFeeCents + inst.paidMoraCents,
        0,
      );
      const next = installments.find(
        (inst) => inst.principalCents + inst.interestCents + inst.feeCents >
          inst.paidPrincipalCents + inst.paidInterestCents + inst.paidFeeCents,
      );
      summaries.push({
        id: row.id,
        code: row.code,
        clientId: row.client_id,
        clientName: `${row.first_name} ${row.last_name}`.trim(),
        clientCode: row.client_code,
        principalCents: row.principal_cents,
        totalCents: row.total_cents,
        status: row.status,
        frequency: row.frequency,
        termPeriods: row.term_periods,
        startDate: row.start_date,
        firstDueDate: row.first_due_date,
        collectorId: row.collector_id,
        disbursementDate: row.disbursement_date,
        outstandingCents: payoff.totalCents,
        paidCents,
        overdueDays: mora.overdueDaysMax,
        nextDueDate: next?.dueDate ?? null,
        installmentCents: Math.round(row.total_cents / row.term_periods),
      });
    }
    return { rows: summaries, total: total?.n ?? 0 };
  }

  /** Stores the hash of the generated contract for later tamper checks. */
  async recordContract(loanId: string, contractHash: string): Promise<void> {
    this.actor('loans.view');
    const row = await this.loadRow(loanId);
    this.assertAccess(row);
    await this.driver.transaction(async (tx) => {
      await tx.run('UPDATE loans SET contract_hash = ?, contract_generated_at = ?, updated_at = ? WHERE id = ?', [
        contractHash,
        this.nowIso(),
        this.nowIso(),
        loanId,
      ]);
      await this.audit(tx, 'loan.contract_generated', 'loan', loanId, { hash: contractHash });
    });
  }
}
