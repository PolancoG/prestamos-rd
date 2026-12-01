import { ConflictError, NotFoundError, ValidationError } from '../core/errors';
import { planPayment, quotePayoff } from '../core/allocation';
import { canonicalJson, sha256Hex } from '../core/crypto';
import { newId, newReceiptNumber } from '../core/ids';
import { todayLocalISO } from '../core/dates';
import { formatMoney } from '../core/money';
import { computeMora, type InstallmentState, type MoraPolicy } from '../core/mora';
import { canAccessOwnedResource, hasGlobalScope } from '../core/rbac';
import { paymentInputSchema, validateOrThrow, type PaymentInput } from '../core/validation';
import { nextCounter } from '../data/driver';
import { BaseService, type ServiceDeps } from './base';
import { loadSettings } from './settings-store';

type PaymentMethod = 'cash' | 'transfer' | 'card' | 'other';

interface PaymentRow {
  id: string;
  receipt_number: string;
  loan_id: string;
  client_id: string;
  amount_cents: number;
  mora_cents: number;
  interest_cents: number;
  fee_cents: number;
  principal_cents: number;
  balance_before_cents: number;
  balance_after_cents: number;
  paid_at: string;
  paid_date: string;
  method: PaymentMethod;
  reference_enc: string | null;
  collector_id: string;
  route_id: string | null;
  lat: number | null;
  lng: number | null;
  signature_enc: string | null;
  note_enc: string | null;
  status: 'posted' | 'voided';
  voided_by: string | null;
  voided_at: string | null;
  void_reason_enc: string | null;
  receipt_hash: string;
  idempotency_key: string | null;
  created_at: string;
  created_by: string;
}

interface AllocationRow {
  id: string;
  payment_id: string;
  installment_id: string;
  installment_number: number;
  mora_cents: number;
  interest_cents: number;
  fee_cents: number;
  principal_cents: number;
}

interface LoanRow {
  id: string;
  code: string;
  client_id: string;
  status: string;
  collector_id: string | null;
  disbursement_date: string | null;
  mora_daily_rate_bps: number;
  mora_grace_days: number;
  mora_cap_bps: number;
  late_fee_cents: number;
}

export interface PaymentAllocationRecord {
  installmentNumber: number;
  moraCents: number;
  interestCents: number;
  feeCents: number;
  principalCents: number;
  totalCents: number;
}

export interface PaymentRecord {
  id: string;
  receiptNumber: string;
  loanId: string;
  loanCode: string;
  clientId: string;
  clientName: string;
  clientCode: string;
  amountCents: number;
  moraCents: number;
  interestCents: number;
  feeCents: number;
  principalCents: number;
  balanceBeforeCents: number;
  balanceAfterCents: number;
  paidAt: string;
  paidDate: string;
  method: PaymentMethod;
  reference: string;
  collectorId: string;
  collectorName: string;
  routeId: string | null;
  lat: number | null;
  lng: number | null;
  note: string;
  status: 'posted' | 'voided';
  voidedBy: string | null;
  voidedAt: string | null;
  voidReason: string;
  receiptHash: string;
  createdAt: string;
  createdBy: string;
  signatureDataUrl?: string | null;
  allocations: PaymentAllocationRecord[];
}

export interface PaymentQuery {
  from?: string;
  to?: string;
  loanId?: string;
  clientId?: string;
  collectorId?: string;
  status?: 'posted' | 'voided';
  limit?: number;
  offset?: number;
}

export class PaymentService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  private async loadLoan(loanId: string): Promise<LoanRow> {
    const row = await this.driver.get<LoanRow>(
      `SELECT id, code, client_id, status, collector_id, disbursement_date,
              mora_daily_rate_bps, mora_grace_days, mora_cap_bps, late_fee_cents
       FROM loans WHERE id = ?`,
      [loanId],
    );
    if (!row) throw new NotFoundError('El préstamo');
    return row;
  }

  private assertLoanAccess(row: LoanRow): void {
    const actor = this.actor();
    if (!canAccessOwnedResource(actor.role, actor.userId, row.collector_id)) {
      throw new NotFoundError('El préstamo');
    }
  }

  private policyOf(row: LoanRow): MoraPolicy {
    return {
      dailyRateBps: row.mora_daily_rate_bps,
      graceDays: row.mora_grace_days,
      capBps: row.mora_cap_bps,
      lateFeeCents: row.late_fee_cents,
    };
  }

  private async loadInstallments(loanId: string): Promise<InstallmentState[]> {
    const rows = await this.driver.all<{
      id: string;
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
    }>('SELECT * FROM installments WHERE loan_id = ? ORDER BY number ASC', [loanId]);
    return rows.map((row) => ({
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
    }));
  }

  /** Payment plan preview without writing anything (used by the collect screen). */
  async preview(loanId: string, amountCents: number, asOfDate?: string) {
    this.actor('payments.create');
    const loan = await this.loadLoan(loanId);
    this.assertLoanAccess(loan);
    const installments = await this.loadInstallments(loanId);
    const policy = this.policyOf(loan);
    const asOf = asOfDate ?? this.today();
    const plan = planPayment({ amountCents, installments, policy, asOf });
    return {
      appliedCents: plan.appliedCents,
      unappliedCents: plan.unappliedCents,
      totals: plan.totals,
      allocations: plan.allocations,
      balanceBeforeCents: quotePayoff(installments, policy, asOf).totalCents,
      balanceAfterCents: quotePayoff(plan.installmentsAfter, policy, asOf).totalCents,
      maxApplicableCents: quotePayoff(installments, policy, asOf).totalCents,
    };
  }

  async register(input: PaymentInput): Promise<PaymentRecord> {
    const actor = this.actor('payments.create');
    const data = validateOrThrow(paymentInputSchema, input, 'Pago');
    if ((data.lat == null) !== (data.lng == null)) throw new ValidationError('Ubicación incompleta.');

    const settings = await loadSettings(this.driver);
    if (settings.requireSignature && !data.signatureDataUrl) {
      throw new ValidationError('La firma del cliente es obligatoria.');
    }

    const loan = await this.loadLoan(data.loanId);
    this.assertLoanAccess(loan);
    if (!['active', 'defaulted'].includes(loan.status)) {
      throw new ConflictError('Este préstamo no admite pagos en su estado actual.');
    }

    if (data.idempotencyKey) {
      const existing = await this.driver.get<{ id: string }>('SELECT id FROM payments WHERE idempotency_key = ?', [
        data.idempotencyKey,
      ]);
      if (existing) return this.get(existing.id, { withSignature: true });
    }

    const paidAt = data.paidAt ?? this.nowIso();
    if (Number.isNaN(Date.parse(paidAt))) throw new ValidationError('Fecha de pago inválida.');
    if (Date.parse(paidAt) > this.now().getTime() + 5 * 60_000) {
      throw new ValidationError('No se pueden registrar pagos con fecha futura.');
    }
    // Business date is the local calendar day, never the UTC day: a payment at
    // 21:00 in Santo Domingo must not be booked on tomorrow's date.
    const paidDate = data.paidAt ? todayLocalISO(new Date(data.paidAt)) : this.today();
    if (loan.disbursement_date && paidDate < loan.disbursement_date) {
      throw new ValidationError('La fecha del pago es anterior al desembolso.');
    }

    const installments = await this.loadInstallments(loan.id);
    const policy = this.policyOf(loan);
    const plan = planPayment({
      amountCents: data.amountCents,
      installments,
      policy,
      asOf: paidDate,
      order: settings.allocationOrder,
    });

    if (plan.unappliedCents > 0) {
      throw new ValidationError(
        `El monto excede el saldo pendiente (${formatMoney(plan.appliedCents)}). Ajuste el pago.`,
      );
    }
    if (plan.appliedCents <= 0) throw new ValidationError('No hay saldo pendiente para aplicar este pago.');

    const before = quotePayoff(installments, policy, paidDate);
    const after = quotePayoff(plan.installmentsAfter, policy, paidDate);

    if (data.routeId) {
      const route = await this.driver.get<{ id: string; collector_id: string }>(
        'SELECT id, collector_id FROM routes WHERE id = ?',
        [data.routeId],
      );
      if (!route) throw new NotFoundError('La ruta');
      if (!hasGlobalScope(actor.role) && route.collector_id !== actor.userId) {
        throw new NotFoundError('La ruta');
      }
    }

    const year = Number(paidDate.slice(0, 4));
    const id = newId('pay');
    const now = this.nowIso();
    const [referenceEnc, noteEnc, signatureEnc] = await Promise.all([
      this.cipher.encryptOptional(data.reference),
      this.cipher.encryptOptional(data.note),
      this.cipher.encryptOptional(data.signatureDataUrl),
    ]);

    const receiptNumber = await this.driver.transaction(async (tx) => {
      const sequence = await nextCounter(tx, `receipt_${year}`);
      const number = newReceiptNumber(sequence, year);
      const receiptHash = await sha256Hex(
        canonicalJson({
          receiptNumber: number,
          loanId: loan.id,
          clientId: loan.client_id,
          amountCents: data.amountCents,
          moraCents: plan.totals.mora,
          interestCents: plan.totals.interest,
          feeCents: plan.totals.fee,
          principalCents: plan.totals.principal,
          balanceBeforeCents: before.totalCents,
          balanceAfterCents: after.totalCents,
          paidAt,
          collectorId: actor.userId,
          method: data.method,
        }),
      );

      await tx.run(
        `INSERT INTO payments (
           id, receipt_number, loan_id, client_id, amount_cents, mora_cents, interest_cents, fee_cents,
           principal_cents, balance_before_cents, balance_after_cents, paid_at, paid_date, method,
           reference_enc, collector_id, route_id, lat, lng, signature_enc, note_enc, status,
           receipt_hash, idempotency_key, created_at, created_by
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, number, loan.id, loan.client_id, plan.appliedCents, plan.totals.mora, plan.totals.interest,
          plan.totals.fee, plan.totals.principal, before.totalCents, after.totalCents, paidAt, paidDate,
          data.method, referenceEnc, actor.userId, data.routeId ?? null, data.lat ?? null, data.lng ?? null,
          signatureEnc, noteEnc, 'posted', receiptHash, data.idempotencyKey ?? null, now, actor.userId,
        ],
      );

      for (const allocation of plan.allocations) {
        const installmentId =
          allocation.installmentId ??
          installments.find((inst) => inst.number === allocation.installmentNumber)?.id;
        if (!installmentId) throw new Error('error interno: cuota de pago no encontrada');
        await tx.run(
          `INSERT INTO payment_allocations (id, payment_id, installment_id, installment_number, mora_cents, interest_cents, fee_cents, principal_cents)
           VALUES (?,?,?,?,?,?,?,?)`,
          [
            newId('alc'), id, installmentId, allocation.installmentNumber,
            allocation.moraCents, allocation.interestCents, allocation.feeCents, allocation.principalCents,
          ],
        );
      }

      for (const inst of plan.installmentsAfter) {
        if (!inst.id) continue;
        await tx.run(
          `UPDATE installments SET
             paid_principal_cents = ?, paid_interest_cents = ?, paid_fee_cents = ?, paid_mora_cents = ?,
             accrued_mora_cents = ?, mora_accrued_through = ?, late_fee_applied = ?
           WHERE id = ?`,
          [
            inst.paidPrincipalCents, inst.paidInterestCents, inst.paidFeeCents, inst.paidMoraCents,
            inst.accruedMoraCents, inst.moraAccruedThrough, inst.lateFeeApplied ? 1 : 0, inst.id,
          ],
        );
      }

      await tx.run(
        `INSERT INTO cash_entries (id, entry_date, kind, amount_cents, ref_type, ref_id, description, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          newId('cash'), paidDate, 'collection', plan.appliedCents, 'payment', id,
          `Cobro ${number}`, now, actor.userId,
        ],
      );

      if (after.totalCents === 0) {
        await tx.run("UPDATE loans SET status = 'paid', updated_at = ? WHERE id = ?", [now, loan.id]);
      }

      if (data.routeId) {
        await tx.run(
          `UPDATE route_stops SET status = 'paid', collected_cents = collected_cents + ?, visited_at = ?, lat = ?, lng = ?
           WHERE route_id = ? AND client_id = ? AND status = 'pending'`,
          [plan.appliedCents, now, data.lat ?? null, data.lng ?? null, data.routeId, loan.client_id],
        );
      }

      await this.audit(tx, 'payment.create', 'payment', id, {
        receiptNumber: number,
        loanId: loan.id,
        amountCents: plan.appliedCents,
        totals: plan.totals,
        balanceAfterCents: after.totalCents,
        method: data.method,
      });

      return number;
    });

    void receiptNumber;
    return this.get(id, { withSignature: true });
  }

  async get(paymentId: string, options: { withSignature?: boolean } = {}): Promise<PaymentRecord> {
    const actor = this.actor('payments.view');
    const row = await this.driver.get<PaymentRow>('SELECT * FROM payments WHERE id = ?', [paymentId]);
    if (!row) throw new NotFoundError('El pago');
    if (!hasGlobalScope(actor.role) && row.collector_id !== actor.userId) {
      throw new NotFoundError('El pago');
    }
    return this.toRecord(row, options.withSignature === true);
  }

  private async toRecord(row: PaymentRow, withSignature: boolean): Promise<PaymentRecord> {
    const [loan, client, collector, allocations, reference, note, signature, voidReason] = await Promise.all([
      this.driver.get<{ code: string }>('SELECT code FROM loans WHERE id = ?', [row.loan_id]),
      this.driver.get<{ first_name: string; last_name: string; code: string }>(
        'SELECT first_name, last_name, code FROM clients WHERE id = ?',
        [row.client_id],
      ),
      this.driver.get<{ display_name: string }>('SELECT display_name FROM users WHERE id = ?', [row.collector_id]),
      this.driver.all<AllocationRow>('SELECT * FROM payment_allocations WHERE payment_id = ? ORDER BY installment_number', [
        row.id,
      ]),
      this.cipher.decryptOptional(row.reference_enc),
      this.cipher.decryptOptional(row.note_enc),
      withSignature ? this.cipher.decryptOptional(row.signature_enc) : Promise.resolve(null),
      this.cipher.decryptOptional(row.void_reason_enc),
    ]);

    return {
      id: row.id,
      receiptNumber: row.receipt_number,
      loanId: row.loan_id,
      loanCode: loan?.code ?? '',
      clientId: row.client_id,
      clientName: client ? `${client.first_name} ${client.last_name}`.trim() : '',
      clientCode: client?.code ?? '',
      amountCents: row.amount_cents,
      moraCents: row.mora_cents,
      interestCents: row.interest_cents,
      feeCents: row.fee_cents,
      principalCents: row.principal_cents,
      balanceBeforeCents: row.balance_before_cents,
      balanceAfterCents: row.balance_after_cents,
      paidAt: row.paid_at,
      paidDate: row.paid_date,
      method: row.method,
      reference: reference ?? '',
      collectorId: row.collector_id,
      collectorName: collector?.display_name ?? '',
      routeId: row.route_id,
      lat: row.lat,
      lng: row.lng,
      note: note ?? '',
      status: row.status,
      voidedBy: row.voided_by,
      voidedAt: row.voided_at,
      voidReason: voidReason ?? '',
      receiptHash: row.receipt_hash,
      createdAt: row.created_at,
      createdBy: row.created_by,
      signatureDataUrl: withSignature ? signature : undefined,
      allocations: allocations.map((allocation) => ({
        installmentNumber: allocation.installment_number,
        moraCents: allocation.mora_cents,
        interestCents: allocation.interest_cents,
        feeCents: allocation.fee_cents,
        principalCents: allocation.principal_cents,
        totalCents:
          allocation.mora_cents + allocation.interest_cents + allocation.fee_cents + allocation.principal_cents,
      })),
    };
  }

  async list(query: PaymentQuery = {}): Promise<{ rows: PaymentRecord[]; total: number }> {
    const actor = this.actor('payments.view');
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (!hasGlobalScope(actor.role)) {
      where.push('collector_id = ?');
      params.push(actor.userId);
    } else if (query.collectorId) {
      where.push('collector_id = ?');
      params.push(query.collectorId);
    }
    if (query.from) {
      where.push('paid_date >= ?');
      params.push(query.from);
    }
    if (query.to) {
      where.push('paid_date <= ?');
      params.push(query.to);
    }
    if (query.loanId) {
      where.push('loan_id = ?');
      params.push(query.loanId);
    }
    if (query.clientId) {
      where.push('client_id = ?');
      params.push(query.clientId);
    }
    if (query.status) {
      where.push('status = ?');
      params.push(query.status);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = await this.driver.get<{ n: number }>(`SELECT COUNT(*) AS n FROM payments ${clause}`, params);
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);
    const rows = await this.driver.all<PaymentRow>(
      `SELECT * FROM payments ${clause} ORDER BY paid_at DESC, created_at DESC LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );
    return { rows: await Promise.all(rows.map((row) => this.toRecord(row, false))), total: total?.n ?? 0 };
  }

  /**
   * Voids a payment and reverses its effect.
   *
   * Financial history is never rewritten: the payment stays with status
   * `voided`, a compensating cash entry is added, and the installment paid
   * amounts are reduced by exactly what this payment had allocated.
   */
  async void(paymentId: string, reason: string): Promise<void> {
    const actor = this.actor('payments.void');
    const cleanReason = (reason ?? '').trim().slice(0, 300);
    if (cleanReason.length < 5) throw new ValidationError('Indique el motivo de la anulación.');

    const row = await this.driver.get<PaymentRow>('SELECT * FROM payments WHERE id = ?', [paymentId]);
    if (!row) throw new NotFoundError('El pago');
    if (!hasGlobalScope(actor.role) && row.collector_id !== actor.userId) throw new NotFoundError('El pago');
    if (row.status === 'voided') throw new ConflictError('Este pago ya fue anulado.');

    const allocations = await this.driver.all<AllocationRow>(
      'SELECT * FROM payment_allocations WHERE payment_id = ?',
      [paymentId],
    );
    const reasonEnc = await this.cipher.encrypt(cleanReason);
    const now = this.nowIso();

    await this.driver.transaction(async (tx) => {
      for (const allocation of allocations) {
        await tx.run(
          `UPDATE installments SET
             paid_principal_cents = MAX(0, paid_principal_cents - ?),
             paid_interest_cents = MAX(0, paid_interest_cents - ?),
             paid_fee_cents = MAX(0, paid_fee_cents - ?),
             paid_mora_cents = MAX(0, paid_mora_cents - ?)
           WHERE id = ?`,
          [
            allocation.principal_cents, allocation.interest_cents, allocation.fee_cents,
            allocation.mora_cents, allocation.installment_id,
          ],
        );
      }
      await tx.run(
        `INSERT INTO cash_entries (id, entry_date, kind, amount_cents, ref_type, ref_id, description, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?)`,
        [
          newId('cash'), this.today(), 'reversal', -row.amount_cents, 'payment', paymentId,
          `Anulación ${row.receipt_number}`, now, actor.userId,
        ],
      );
      await tx.run(
        `UPDATE payments SET status = 'voided', voided_by = ?, voided_at = ?, void_reason_enc = ? WHERE id = ?`,
        [actor.userId, now, reasonEnc, paymentId],
      );
      await tx.run("UPDATE loans SET status = 'active', updated_at = ? WHERE id = ? AND status = 'paid'", [
        now,
        row.loan_id,
      ]);
      await this.audit(tx, 'payment.void', 'payment', paymentId, {
        receiptNumber: row.receipt_number,
        amountCents: row.amount_cents,
        reason: cleanReason,
      });
    });
  }

  /** Outstanding balance and mora right now, for the collect screen. */
  async balance(loanId: string): Promise<{ totalCents: number; moraCents: number; installmentCount: number }> {
    this.actor('payments.view');
    const loan = await this.loadLoan(loanId);
    this.assertLoanAccess(loan);
    const installments = await this.loadInstallments(loanId);
    const policy = this.policyOf(loan);
    const asOf = this.today();
    const payoff = quotePayoff(installments, policy, asOf);
    let moraCents = 0;
    for (const inst of installments) moraCents += computeMora(inst, policy, asOf).outstandingMoraCents;
    return { totalCents: payoff.totalCents, moraCents, installmentCount: payoff.installments };
  }
}
