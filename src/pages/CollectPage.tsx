import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { getCurrentPosition } from '../app/device';
import { navigate } from '../app/navigation';
import { formatDateEs } from '../core/dates';
import { formatMoney, parseAmount } from '../core/money';
import { deliverPdf, isAndroid, printViaRawBt } from '../print/transports';
import type { PaymentRecord } from '../services/payment-service';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  Money,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from '../ui/components';
import { SignaturePad } from '../ui/SignaturePad';
import { METHOD_LABELS } from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';

export function CollectPage({ presetLoanId }: { presetLoanId?: string }) {
  const { services, settings } = useReadyApp();
  const [selectedLoanId, setSelectedLoanId] = useState<string | null>(presetLoanId ?? null);
  const [search, setSearch] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<'cash' | 'transfer' | 'card' | 'other'>('cash');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [signature, setSignature] = useState<string | null>(null);
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [result, setResult] = useState<PaymentRecord | null>(null);
  const [receipt, setReceipt] = useState<{ pdf: Uint8Array; escpos: Uint8Array; fileName: string } | null>(null);

  const loansState = useAsyncData(
    () => services.loans.list({ search: search.trim() || undefined, limit: 50 }),
    [search],
  );
  const openLoans = useMemo(
    () => loansState.data?.rows.filter((loan) => loan.status === 'active' || loan.status === 'defaulted') ?? [],
    [loansState.data],
  );

  const detailState = useAsyncData(
    () => (selectedLoanId ? services.loans.get(selectedLoanId) : Promise.resolve(null)),
    [selectedLoanId],
  );
  const routeState = useAsyncData(() => services.routes.todayForCollector(), []);
  const balanceState = useAsyncData(
    () => (selectedLoanId ? services.payments.balance(selectedLoanId) : Promise.resolve(null)),
    [selectedLoanId],
  );

  const amountCents = parseAmount(amount) ?? 0;
  const previewState = useAsyncData(
    () => (selectedLoanId && amountCents > 0 ? services.payments.preview(selectedLoanId, amountCents) : Promise.resolve(null)),
    [selectedLoanId, amountCents],
  );

  const detail = detailState.data;
  const loan = detail?.loan ?? null;
  const balance = balanceState.data;

  const routeStop = useMemo(() => {
    if (!routeState.data || !loan) return null;
    return routeState.data.stops.find((stop) => stop.clientId === loan.clientId && stop.status === 'pending') ?? null;
  }, [routeState.data, loan]);

  useEffect(() => {
    setAmount('');
    setSignature(null);
    setResult(null);
    setReceipt(null);
  }, [selectedLoanId]);

  async function captureLocation() {
    setError(null);
    setLocating(true);
    try {
      const position = await getCurrentPosition();
      setLocation({ lat: position.lat, lng: position.lng });
    } catch (locationError) {
      setError(errorMessage(locationError));
    } finally {
      setLocating(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!loan) {
      setError('Seleccione un préstamo.');
      return;
    }
    if (amountCents <= 0) {
      setError('Ingrese un monto válido.');
      return;
    }
    if (settings.requireSignature && !signature) {
      setError('Capture la firma del cliente antes de guardar el pago.');
      return;
    }
    setBusy(true);
    try {
      const payment = await services.payments.register({
        loanId: loan.id,
        amountCents,
        method,
        reference,
        note,
        signatureDataUrl: signature ?? undefined,
        lat: location?.lat ?? null,
        lng: location?.lng ?? null,
        idempotencyKey,
        routeId: routeStop ? routeState.data?.id : undefined,
      });
      setResult(payment);
      const document = await services.documents.receipt(payment.id);
      setReceipt({ pdf: document.bytes, escpos: document.escpos, fileName: document.fileName });
      setIdempotencyKey(crypto.randomUUID());
      setAmount('');
      setSignature(null);
      setReference('');
      setNote('');
      setLocation(null);
      await Promise.all([detailState.reload(), balanceState.reload(), loansState.reload(), routeState.reload()]);
    } catch (paymentError) {
      setError(errorMessage(paymentError));
    } finally {
      setBusy(false);
    }
  }

  if (!selectedLoanId) {
    return (
      <div className="page">
        <PageHeader title="Cobrar" subtitle="Seleccione el préstamo a cobrar" />
        <Card className="filters">
          <Input placeholder="Buscar cliente o código de préstamo…" value={search} onChange={(event) => setSearch(event.target.value)} />
        </Card>
        {loansState.error ? <ErrorBanner message={loansState.error} /> : null}
        {loansState.loading && !loansState.data ? (
          <Spinner />
        ) : openLoans.length === 0 ? (
          <EmptyState title="Sin préstamos activos" message="No hay préstamos pendientes de cobro." />
        ) : (
          <div className="list card-list">
            {openLoans.map((item) => (
              <button key={item.id} type="button" className="list-row list-button" onClick={() => setSelectedLoanId(item.id)}>
                <div>
                  <strong>{item.clientName}</strong>
                  <div className="muted small">
                    {item.code} · cuota {formatMoney(item.installmentCents)}
                    {item.overdueDays > 0 ? ` · ${item.overdueDays} día(s) de atraso` : ''}
                  </div>
                </div>
                <div className="right">
                  <Money cents={item.outstandingCents} />
                  <span className="muted small">pendiente</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title="Registrar cobro"
        subtitle={loan ? `${loan.clientName} · ${loan.code}` : 'Cargando préstamo…'}
        actions={
          <Button variant="ghost" size="sm" onClick={() => setSelectedLoanId(null)}>
            Cambiar préstamo
          </Button>
        }
      />

      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
      {detailState.loading && !detail ? <Spinner /> : null}

      {loan && balance ? (
        <>
          <div className="grid grid-3">
            <Card className="stat">
              <span className="stat-label">Saldo para saldar</span>
              <span className="stat-value">
                <Money cents={balance.totalCents} />
              </span>
              <span className="stat-hint">{balance.installmentCount} cuota(s) pendiente(s)</span>
            </Card>
            <Card className="stat">
              <span className="stat-label">Mora acumulada</span>
              <span className="stat-value">
                <Money cents={balance.moraCents} />
              </span>
              <span className="stat-hint">Se cobra primero según el orden configurado</span>
            </Card>
            <Card className="stat">
              <span className="stat-label">Cliente</span>
              <button type="button" className="link" onClick={() => navigate(`clients/${loan.clientId}`)}>
                {loan.clientName}
              </button>
              <span className="stat-hint">
                {loan.clientPhone} · {routeStop ? 'En ruta de hoy' : 'Sin visita pendiente hoy'}
              </span>
            </Card>
          </div>

          <form onSubmit={submit} className="grid grid-2 form-grid">
            <Card className="stack">
              <h2>Datos del pago</h2>
              <Field label="Monto a cobrar (RD$)">
                <Input
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  inputMode="decimal"
                  placeholder="0.00"
                  required
                  autoFocus
                />
              </Field>
              <div className="row wrap">
                <Button type="button" size="sm" variant="secondary" onClick={() => setAmount(String(loan.installments[0] ? (loan.installments[0].principalCents + loan.installments[0].interestCents + loan.installments[0].feeCents) / 100 : 0))}>
                  Cuota
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => setAmount(String(balance.totalCents / 100))}>
                  Saldo total
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => setAmount(String((balance.totalCents - balance.moraCents) / 100))}>
                  Sin mora
                </Button>
              </div>
              <div className="grid grid-2">
                <Field label="Forma de pago">
                  <Select value={method} onChange={(event) => setMethod(event.target.value as typeof method)}>
                    {Object.entries(METHOD_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Referencia (opcional)">
                  <Input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="No. transferencia" />
                </Field>
              </div>
              <Field label="Nota (opcional)">
                <Textarea rows={2} value={note} onChange={(event) => setNote(event.target.value)} />
              </Field>

              <div className="preview">
                <span className="field-label">Aplicación del pago</span>
                {previewState.error ? <span className="field-hint error">{previewState.error}</span> : null}
                {previewState.data ? (
                  <div className="stack-tight">
                    <div className="kv">
                      <span>Mora</span>
                      <Money cents={previewState.data.totals.mora} />
                    </div>
                    <div className="kv">
                      <span>Interés</span>
                      <Money cents={previewState.data.totals.interest} />
                    </div>
                    <div className="kv">
                      <span>Cargo</span>
                      <Money cents={previewState.data.totals.fee} />
                    </div>
                    <div className="kv">
                      <span>Capital</span>
                      <Money cents={previewState.data.totals.principal} />
                    </div>
                    <div className="kv strong">
                      <span>Nuevo saldo</span>
                      <Money cents={previewState.data.balanceAfterCents} />
                    </div>
                    {previewState.data.unappliedCents > 0 ? (
                      <span className="field-hint error">
                        El monto excede el saldo en {formatMoney(previewState.data.unappliedCents)}. Ajuste el pago.
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <span className="muted small">Ingrese un monto para ver cómo se aplicará.</span>
                )}
              </div>
            </Card>

            <Card className="stack">
              <h2>Firma y ubicación</h2>
              <SignaturePad onChange={setSignature} disabled={busy} />
              {!settings.requireSignature ? <span className="muted small">La firma es opcional según la configuración.</span> : null}
              <div className="row between">
                <span className="field-label">Ubicación del cobro</span>
                <Button type="button" variant="secondary" size="sm" onClick={() => void captureLocation()} loading={locating}>
                  {location ? 'Actualizar' : 'Capturar GPS'}
                </Button>
              </div>
              {location ? (
                <span className="muted small">
                  {location.lat.toFixed(6)}, {location.lng.toFixed(6)}
                </span>
              ) : (
                <span className="muted small">Opcional, pero recomendada para validar la visita.</span>
              )}

              {routeStop ? (
                <div className="banner banner-info">
                  Este cobro se vinculará a la visita de hoy en la ruta. Visita #{routeStop.sortOrder}.
                </div>
              ) : null}

              <Button type="submit" size="lg" loading={busy} disabled={!previewState.data || (previewState.data?.unappliedCents ?? 1) > 0}>
                Guardar pago
              </Button>
              <p className="fineprint">
                Se emite un recibo con número único y hash de verificación. Un doble toque no duplica el pago.
              </p>
            </Card>
          </form>
        </>
      ) : null}

      <Modal
        open={result !== null}
        title="Pago registrado"
        onClose={() => {
          setResult(null);
          setReceipt(null);
        }}
      >
        {result ? (
          <div className="stack">
            <div className="banner banner-success">
              Recibo {result.receiptNumber} por {formatMoney(result.amountCents)}.
            </div>
            <div className="kv">
              <span>Cliente</span>
              <span>{result.clientName}</span>
            </div>
            <div className="kv">
              <span>Nuevo saldo</span>
              <Money cents={result.balanceAfterCents} />
            </div>
            <div className="kv">
              <span>Fecha</span>
              <span>{formatDateEs(result.paidDate)}</span>
            </div>
            <Button
              onClick={() => {
                if (!receipt) return;
                void deliverPdf({ bytes: receipt.pdf, fileName: receipt.fileName, mime: 'application/pdf' }, receipt.fileName);
              }}
            >
              Descargar / compartir recibo
            </Button>
            {isAndroid() ? (
              <Button variant="secondary" onClick={() => receipt && printViaRawBt(receipt.escpos)}>
                Imprimir en POS (RawBT)
              </Button>
            ) : null}
            <Button variant="ghost" onClick={() => {
              setResult(null);
              setReceipt(null);
            }}>
              Nuevo cobro
            </Button>
          </div>
        ) : null}
      </Modal>

      <div className="row" style={{ justifyContent: 'center' }}>
        <Badge tone="neutral">Los cobros anulados conservan su historial y generan un movimiento de caja inverso.</Badge>
      </div>
    </div>
  );
}
