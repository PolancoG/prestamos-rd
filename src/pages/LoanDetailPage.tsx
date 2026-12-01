import { useState } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { navigate } from '../app/navigation';
import { formatDateEs, todayLocalISO } from '../core/dates';
import { formatMoney } from '../core/money';
import { hasPermission } from '../core/rbac';
import type { InstallmentState } from '../core/mora';
import { deliverPdf, isAndroid, printViaRawBt } from '../print/transports';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  Modal,
  Money,
  PageHeader,
  Spinner,
  Textarea,
} from '../ui/components';
import {
  FREQUENCY_LABELS,
  FREQUENCY_PLURALS,
  INTEREST_METHOD_LABELS,
  LOAN_STATUS_LABELS,
  LOAN_STATUS_TONES,
  METHOD_LABELS,
  PAYMENT_STATUS_LABELS,
} from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';

function installmentStatus(inst: InstallmentState, asOf: string): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' } {
  const total = inst.principalCents + inst.interestCents + inst.feeCents;
  const paid = inst.paidPrincipalCents + inst.paidInterestCents + inst.paidFeeCents;
  if (paid >= total) return { label: 'Pagada', tone: 'success' };
  if (inst.dueDate < asOf) return { label: 'Vencida', tone: 'danger' };
  if (paid > 0) return { label: 'Parcial', tone: 'warning' };
  return { label: 'Pendiente', tone: 'neutral' };
}

export function LoanDetailPage({ loanId }: { loanId: string }) {
  const { services, actor, settings } = useReadyApp();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [reasonAction, setReasonAction] = useState<'cancel' | 'write_off' | 'void' | null>(null);
  const [reasonTarget, setReasonTarget] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [receipt, setReceipt] = useState<{ paymentId: string; pdf: Uint8Array; fileName: string; escpos: Uint8Array } | null>(null);

  const detailState = useAsyncData(() => services.loans.get(loanId), [loanId]);
  const paymentsState = useAsyncData(() => services.payments.list({ loanId, limit: 100 }), [loanId]);

  if (detailState.loading && !detailState.data) return <Spinner />;
  if (detailState.error) return <ErrorBanner message={detailState.error} />;
  if (!detailState.data) return null;
  const { loan, mora, payoff, balanceCents, paidCents } = detailState.data;
  const asOf = todayLocalISO();

  async function disburse() {
    setError(null);
    setBusy('disburse');
    try {
      await services.loans.disburse(loan.id);
      await detailState.reload();
    } catch (disburseError) {
      setError(errorMessage(disburseError));
    } finally {
      setBusy(null);
    }
  }

  async function generateContract() {
    setError(null);
    setBusy('contract');
    try {
      const contract = await services.documents.contract(loan.id);
      await deliverPdf({ bytes: contract.bytes, fileName: contract.fileName, mime: 'application/pdf' }, `Contrato ${contract.contractNumber}`);
    } catch (contractError) {
      setError(errorMessage(contractError));
    } finally {
      setBusy(null);
    }
  }

  async function openReceipt(paymentId: string) {
    setError(null);
    setBusy(paymentId);
    try {
      const document = await services.documents.receipt(paymentId);
      setReceipt({ paymentId, pdf: document.bytes, fileName: document.fileName, escpos: document.escpos });
    } catch (receiptError) {
      setError(errorMessage(receiptError));
    } finally {
      setBusy(null);
    }
  }

  async function submitReason() {
    if (!reasonAction || !reasonTarget) return;
    setError(null);
    setBusy('reason');
    try {
      if (reasonAction === 'void') await services.payments.void(reasonTarget, reason);
      else if (reasonAction === 'cancel') await services.loans.cancel(reasonTarget, reason);
      else await services.loans.writeOff(reasonTarget, reason);
      setReasonAction(null);
      setReason('');
      setReasonTarget(null);
      await Promise.all([detailState.reload(), paymentsState.reload()]);
    } catch (reasonError) {
      setError(errorMessage(reasonError));
    } finally {
      setBusy(null);
    }
  }

  const canApprove = hasPermission(actor.role, 'loans.approve');
  const canCollect = hasPermission(actor.role, 'payments.create');
  const canVoid = hasPermission(actor.role, 'payments.void');
  const canCancel = hasPermission(actor.role, 'loans.cancel');

  return (
    <div className="page">
      <PageHeader
        title={`Préstamo ${loan.code}`}
        subtitle={`${loan.clientName} · ${loan.clientCode}`}
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => navigate('loans')}>
              Volver
            </Button>
            <Button variant="secondary" size="sm" loading={busy === 'contract'} onClick={() => void generateContract()}>
              Contrato PDF
            </Button>
            {canCollect && ['active', 'defaulted'].includes(loan.status) ? (
              <Button size="sm" onClick={() => navigate(`collect?loanId=${loan.id}`)}>
                Cobrar
              </Button>
            ) : null}
          </>
        }
      />

      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}

      <div className="grid grid-4">
        <Card className="stat">
          <span className="stat-label">Estado</span>
          <Badge tone={LOAN_STATUS_TONES[loan.status] ?? 'neutral'}>{LOAN_STATUS_LABELS[loan.status] ?? loan.status}</Badge>
          <span className="stat-hint">
            {loan.status === 'draft' ? 'Pendiente de desembolso' : loan.disbursementDate ? `Desembolsado ${formatDateEs(loan.disbursementDate)}` : ''}
          </span>
        </Card>
        <Card className="stat">
          <span className="stat-label">Capital</span>
          <span className="stat-value">
            <Money cents={loan.principalCents} />
          </span>
          <span className="stat-hint">
            {loan.termPeriods} cuotas {FREQUENCY_PLURALS[loan.frequency] ?? FREQUENCY_LABELS[loan.frequency].toLowerCase()}
          </span>
        </Card>
        <Card className="stat">
          <span className="stat-label">Saldo pendiente</span>
          <span className="stat-value">
            <Money cents={balanceCents} />
          </span>
          <span className="stat-hint">
            Mora incluida: <Money cents={mora.moraOutstandingCents} />
          </span>
        </Card>
        <Card className="stat">
          <span className="stat-label">Total pagado</span>
          <span className="stat-value">
            <Money cents={paidCents} />
          </span>
          <span className="stat-hint">de {formatMoney(loan.totalCents)}</span>
        </Card>
      </div>

      {loan.status === 'draft' && canApprove ? (
        <Card className="action-bar">
          <div>
            <strong>Préstamo en borrador</strong>
            <p className="muted small">Al desembolsar se registra la salida de caja y comienza a generar cuotas.</p>
          </div>
          <Button loading={busy === 'disburse'} onClick={() => void disburse()}>
            Aprobar y desembolsar
          </Button>
        </Card>
      ) : null}

      <div className="grid grid-2">
        <Card>
          <div className="card-head">
            <h2>Condiciones</h2>
            {canCancel && !['paid', 'cancelled', 'written_off'].includes(loan.status) ? (
              <div className="row">
                {loan.status === 'draft' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setReasonAction('cancel');
                      setReasonTarget(loan.id);
                    }}
                  >
                    Cancelar
                  </Button>
                ) : null}
                {['active', 'defaulted'].includes(loan.status) ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setReasonAction('write_off');
                      setReasonTarget(loan.id);
                    }}
                  >
                    Castigar
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
          <div className="stack">
            <div className="kv">
              <span>Tasa</span>
              <span>
                {(loan.rateBps / 100).toFixed(2)}% {FREQUENCY_LABELS[loan.frequency].toLowerCase()}
              </span>
            </div>
            <div className="kv">
              <span>Método</span>
              <span>{INTEREST_METHOD_LABELS[loan.interestMethod] ?? loan.interestMethod}</span>
            </div>
            <div className="kv">
              <span>Intereses</span>
              <Money cents={loan.totalInterestCents} />
            </div>
            <div className="kv">
              <span>Cargos</span>
              <Money cents={loan.totalFeeCents} />
            </div>
            <div className="kv">
              <span>Total a pagar</span>
              <Money cents={loan.totalCents} />
            </div>
            <div className="kv">
              <span>Primera cuota</span>
              <span>{formatDateEs(loan.firstDueDate)}</span>
            </div>
            <div className="kv">
              <span>Mora diaria</span>
              <span>
                {(loan.moraDailyRateBps / 100).toFixed(2)}% · gracia {loan.moraGraceDays} día(s)
              </span>
            </div>
            {loan.purpose ? (
              <div className="kv">
                <span>Motivo</span>
                <span className="right-text">{loan.purpose}</span>
              </div>
            ) : null}
            {loan.notes ? (
              <div className="kv">
                <span>Notas</span>
                <span className="right-text">{loan.notes}</span>
              </div>
            ) : null}
          </div>
        </Card>

        <Card>
          <div className="card-head">
            <h2>Mora y saldo</h2>
            <span className="muted small">Al {formatDateEs(asOf)}</span>
          </div>
          <div className="stack">
            <div className="kv">
              <span>Capital pendiente</span>
              <Money cents={payoff.principalCents} />
            </div>
            <div className="kv">
              <span>Interés pendiente</span>
              <Money cents={payoff.interestCents} />
            </div>
            <div className="kv">
              <span>Cargos pendientes</span>
              <Money cents={payoff.feeCents} />
            </div>
            <div className="kv">
              <span>Mora acumulada</span>
              <Money cents={mora.moraOutstandingCents} />
            </div>
            <div className="kv strong">
              <span>Total para saldar</span>
              <Money cents={payoff.totalCents} />
            </div>
            <p className="muted small">
              La mora se calcula por día sobre el saldo vencido y se congela al registrar cada pago.
            </p>
          </div>
        </Card>
      </div>

      <Card>
        <div className="card-head">
          <h2>Tabla de amortización</h2>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>#</th>
                <th>Vence</th>
                <th className="num">Capital</th>
                <th className="num">Interés</th>
                <th className="num">Cargo</th>
                <th className="num">Total</th>
                <th className="num">Pagado</th>
                <th>Estado</th>
              </tr>
            </thead>
            <tbody>
              {loan.installments.map((inst) => {
                const status = installmentStatus(inst, asOf);
                const total = inst.principalCents + inst.interestCents + inst.feeCents;
                const paid = inst.paidPrincipalCents + inst.paidInterestCents + inst.paidFeeCents;
                return (
                  <tr key={inst.id}>
                    <td>{inst.number}</td>
                    <td>{formatDateEs(inst.dueDate)}</td>
                    <td className="num">{formatMoney(inst.principalCents)}</td>
                    <td className="num">{formatMoney(inst.interestCents)}</td>
                    <td className="num">{formatMoney(inst.feeCents)}</td>
                    <td className="num">{formatMoney(total)}</td>
                    <td className="num">{formatMoney(paid)}</td>
                    <td>
                      <Badge tone={status.tone}>{status.label}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card>
        <div className="card-head">
          <h2>Pagos del préstamo</h2>
          <span className="muted small">{paymentsState.data?.total ?? 0} registro(s)</span>
        </div>
        {paymentsState.data && paymentsState.data.rows.length > 0 ? (
          <div className="list">
            {paymentsState.data.rows.map((payment) => (
              <div key={payment.id} className="list-row">
                <div>
                  <strong>{payment.receiptNumber}</strong>
                  <div className="muted small">
                    {formatDateEs(payment.paidDate)} · {METHOD_LABELS[payment.method] ?? payment.method} · {payment.collectorName}
                  </div>
                  <Badge tone={payment.status === 'posted' ? 'success' : 'danger'}>
                    {PAYMENT_STATUS_LABELS[payment.status] ?? payment.status}
                  </Badge>
                </div>
                <div className="right">
                  <Money cents={payment.amountCents} />
                  <div className="row">
                    <Button size="sm" variant="ghost" loading={busy === payment.id} onClick={() => void openReceipt(payment.id)}>
                      Recibo
                    </Button>
                    {canVoid && payment.status === 'posted' ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setReasonAction('void');
                          setReasonTarget(payment.id);
                        }}
                      >
                        Anular
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="Sin pagos" message="Los cobros aparecerán aquí." />
        )}
      </Card>

      <Modal
        open={reasonAction !== null}
        title={reasonAction === 'void' ? 'Anular pago' : reasonAction === 'cancel' ? 'Cancelar préstamo' : 'Castigar préstamo'}
        onClose={() => {
          setReasonAction(null);
          setReason('');
          setReasonTarget(null);
        }}
      >
        <div className="stack">
          <p className="muted small">
            {reasonAction === 'void'
              ? 'La anulación revierte el pago y registra un movimiento de caja compensatorio. No se borra el historial.'
              : reasonAction === 'cancel'
                ? 'El préstamo quedará cancelado y no podrá desembolsarse.'
                : 'El saldo se marca como pérdida. Esta acción queda en la auditoría.'}
          </p>
          <Field label="Motivo (mínimo 5 caracteres)">
            <Textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <Button variant="danger" loading={busy === 'reason'} disabled={reason.trim().length < 5} onClick={() => void submitReason()}>
            Confirmar
          </Button>
        </div>
      </Modal>

      <Modal open={receipt !== null} title="Recibo" onClose={() => setReceipt(null)}>
        <div className="stack">
          <p className="muted small">Descargue el PDF o envíelo a la impresora POS del dispositivo.</p>
          <Button
            onClick={() => {
              if (!receipt) return;
              void deliverPdf({ bytes: receipt.pdf, fileName: receipt.fileName, mime: 'application/pdf' }, receipt.fileName);
            }}
          >
            Descargar / compartir PDF
          </Button>
          {isAndroid() ? (
            <Button
              variant="secondary"
              onClick={() => {
                if (receipt) printViaRawBt(receipt.escpos);
              }}
            >
              Imprimir en POS (RawBT)
            </Button>
          ) : null}
          <p className="fineprint">La impresión POS requiere la aplicación RawBT configurada con su impresora.</p>
          {settings.requireSignature ? <p className="fineprint">La firma del cliente quedó guardada con el pago.</p> : null}
        </div>
      </Modal>
    </div>
  );
}
