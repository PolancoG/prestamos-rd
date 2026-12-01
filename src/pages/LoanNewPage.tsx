import { useMemo, useState, type FormEvent } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { navigate } from '../app/navigation';
import { todayLocalISO } from '../core/dates';
import { parseAmount, percentToBps, bpsToPercent } from '../core/money';import type { LoanInput } from '../core/validation';
import type { ClientRecord } from '../services/client-service';
import type { LoanQuote } from '../core/interest';
import { Button, Card, ErrorBanner, Field, Input, Money, PageHeader, Select, Textarea } from '../ui/components';
import { useAsyncData } from '../ui/useAsyncData';

export function LoanNewPage({ presetClientId }: { presetClientId?: string }) {
  const { services, settings } = useReadyApp();
  const today = todayLocalISO();
  const [clientSearch, setClientSearch] = useState('');
  const [selectedClient, setSelectedClient] = useState<ClientRecord | null>(null);
  const [principal, setPrincipal] = useState('');
  const [rate, setRate] = useState('5');
  const [method, setMethod] = useState<LoanInput['method']>('flat');
  const [frequency, setFrequency] = useState<LoanInput['frequency']>('monthly');
  const [term, setTerm] = useState('4');
  const [startDate, setStartDate] = useState(today);
  const [firstDueDate, setFirstDueDate] = useState(today);
  const [fee, setFee] = useState('0');
  const [moraRate, setMoraRate] = useState(String(bpsToPercent(settings.defaultMoraDailyRateBps)));
  const [moraGrace, setMoraGrace] = useState(String(settings.defaultMoraGraceDays));
  const [moraCap, setMoraCap] = useState(String(bpsToPercent(settings.defaultMoraCapBps)));
  const [lateFee, setLateFee] = useState(String(settings.defaultLateFeeCents / 100));
  const [purpose, setPurpose] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<LoanQuote | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const clientState = useAsyncData(
    () => services.clients.list({ search: clientSearch.trim() || undefined, limit: 20 }),
    [clientSearch],
  );

  const presetState = useAsyncData(async () => (presetClientId ? services.clients.get(presetClientId) : null), [presetClientId]);

  const activeClient = selectedClient ?? presetState.data ?? null;

  const payload = useMemo<LoanInput | null>(() => {
    const principalCents = parseAmount(principal);
    const feeCents = parseAmount(fee || '0');
    const lateFeeCents = parseAmount(lateFee || '0');
    if (!activeClient || !principalCents || principalCents <= 0) return null;
    const termPeriods = Number(term);
    if (!Number.isInteger(termPeriods) || termPeriods < 1) return null;
    return {
      clientId: activeClient.id,
      principalCents,
      rateBps: percentToBps(Number(rate)),
      method,
      frequency,
      termPeriods,
      startDate,
      firstDueDate,
      feeCents: feeCents ?? 0,
      moraDailyRateBps: percentToBps(Number(moraRate)),
      moraGraceDays: Number(moraGrace) || 0,
      moraCapBps: percentToBps(Number(moraCap)),
      lateFeeCents: lateFeeCents ?? 0,
      purpose,
      notes,
    };
  }, [
    activeClient,
    principal,
    rate,
    method,
    frequency,
    term,
    startDate,
    firstDueDate,
    fee,
    moraRate,
    moraGrace,
    moraCap,
    lateFee,
    purpose,
    notes,
  ]);

  async function calculate() {
    if (!payload) {
      setQuote(null);
      setQuoteError('Complete el cliente, el capital y el plazo.');
      return;
    }
    setQuoteError(null);
    try {
      setQuote(await services.loans.quote(payload));
    } catch (quoteFailure) {
      setQuote(null);
      setQuoteError(errorMessage(quoteFailure));
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!payload) {
      setError('Complete los datos del préstamo.');
      return;
    }
    setBusy(true);
    try {
      const loan = await services.loans.create(payload);
      navigate(`loans/${loan.id}`);
    } catch (createError) {
      setError(errorMessage(createError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Nuevo préstamo"
        subtitle="El préstamo se crea en borrador y se desembolsa al aprobarlo"
        actions={
          <Button variant="ghost" size="sm" onClick={() => navigate('loans')}>
            Volver
          </Button>
        }
      />
      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}

      <form onSubmit={submit} className="grid grid-2 form-grid">
        <Card className="stack">
          <h2>Cliente</h2>
          {activeClient ? (
            <div className="selected-client">
              <div>
                <strong>{activeClient.fullName}</strong>
                <div className="muted small">
                  {activeClient.docNumber} · {activeClient.phone}
                </div>
              </div>
              {!presetClientId ? (
                <Button type="button" variant="ghost" size="sm" onClick={() => setSelectedClient(null)}>
                  Cambiar
                </Button>
              ) : null}
            </div>
          ) : (
            <>
              <Field label="Buscar cliente">
                <Input value={clientSearch} onChange={(event) => setClientSearch(event.target.value)} placeholder="Nombre o documento" />
              </Field>
              <div className="stack-tight">
                {clientState.data?.rows.map((client) => (
                  <button key={client.id} type="button" className="list-row list-button" onClick={() => setSelectedClient(client)}>
                    <div>
                      <strong>{client.fullName}</strong>
                      <div className="muted small">{client.docNumber}</div>
                    </div>
                    <span className="muted small">{client.idVerificationStatus === 'verified' ? 'Verificado' : 'Sin verificar'}</span>
                  </button>
                ))}
                {clientState.data && clientState.data.rows.length === 0 ? <span className="muted small">Sin resultados.</span> : null}
              </div>
            </>
          )}

          <h2>Condiciones</h2>
          <div className="grid grid-2">
            <Field label="Capital (RD$)">
              <Input value={principal} onChange={(event) => setPrincipal(event.target.value)} inputMode="decimal" placeholder="10,000.00" required />
            </Field>
            <Field label="Tasa de interés (%)">
              <Input value={rate} onChange={(event) => setRate(event.target.value)} inputMode="decimal" required />
            </Field>
          </div>
          <div className="grid grid-2">
            <Field label="Método">
              <Select value={method} onChange={(event) => setMethod(event.target.value as LoanInput['method'])}>
                <option value="flat">Interés fijo</option>
                <option value="simple_balance">Sobre saldo insoluto</option>
                <option value="declining">Cuota fija (francesa)</option>
              </Select>
            </Field>
            <Field label="Frecuencia de pago">
              <Select value={frequency} onChange={(event) => setFrequency(event.target.value as LoanInput['frequency'])}>
                <option value="daily">Diaria</option>
                <option value="weekly">Semanal</option>
                <option value="biweekly">Quincenal</option>
                <option value="monthly">Mensual</option>
              </Select>
            </Field>
          </div>
          <div className="grid grid-2">
            <Field label="Número de cuotas">
              <Input value={term} onChange={(event) => setTerm(event.target.value)} inputMode="numeric" required />
            </Field>
            <Field label="Cargo adicional (RD$)">
              <Input value={fee} onChange={(event) => setFee(event.target.value)} inputMode="decimal" />
            </Field>
          </div>
          <div className="grid grid-2">
            <Field label="Fecha de desembolso">
              <Input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} required />
            </Field>
            <Field label="Primera cuota">
              <Input type="date" value={firstDueDate} onChange={(event) => setFirstDueDate(event.target.value)} required />
            </Field>
          </div>
          <Field label="Motivo del préstamo (opcional)">
            <Input value={purpose} onChange={(event) => setPurpose(event.target.value)} />
          </Field>
          <Field label="Notas (opcional)">
            <Textarea rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </Field>
        </Card>

        <Card className="stack">
          <h2>Mora y recargos</h2>
          <div className="grid grid-2">
            <Field label="Mora diaria (%)">
              <Input value={moraRate} onChange={(event) => setMoraRate(event.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Días de gracia">
              <Input value={moraGrace} onChange={(event) => setMoraGrace(event.target.value)} inputMode="numeric" />
            </Field>
          </div>
          <div className="grid grid-2">
            <Field label="Tope de mora (% de la cuota)" hint="0 = sin tope">
              <Input value={moraCap} onChange={(event) => setMoraCap(event.target.value)} inputMode="decimal" />
            </Field>
            <Field label="Cargo por atraso (RD$)">
              <Input value={lateFee} onChange={(event) => setLateFee(event.target.value)} inputMode="decimal" />
            </Field>
          </div>

          <div className="quote-box">
            <div className="row between">
              <h2>Vista previa</h2>
              <Button type="button" variant="secondary" size="sm" onClick={() => void calculate()}>
                Calcular
              </Button>
            </div>
            {quoteError ? <ErrorBanner message={quoteError} /> : null}
            {quote ? (
              <div className="stack">
                <div className="kv">
                  <span>Total a pagar</span>
                  <Money cents={quote.totalCents} />
                </div>
                <div className="kv">
                  <span>Intereses</span>
                  <Money cents={quote.totalInterestCents} />
                </div>
                <div className="kv">
                  <span>Cuota estimada</span>
                  <Money cents={quote.installmentCents} />
                </div>
                <div className="kv">
                  <span>Cuotas</span>
                  <span>{quote.schedule.rows.length}</span>
                </div>
              </div>
            ) : (
              <p className="muted small">Calcule para ver el total, los intereses y la cuota.</p>
            )}
          </div>

          <div className="banner banner-info">
            El desembolso requiere permiso de aprobación y verificación de identidad del cliente. La caja debe tener fondos
            suficientes.
          </div>

          <Button type="submit" size="lg" loading={busy} disabled={!payload}>
            Crear préstamo en borrador
          </Button>
          <p className="fineprint">Se generará un código único y una tabla de amortización inalterable.</p>
        </Card>
      </form>
    </div>
  );
}
