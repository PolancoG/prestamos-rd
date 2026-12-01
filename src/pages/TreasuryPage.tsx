import { useState, type FormEvent } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { todayLocalISO } from '../core/dates';
import { parseAmount } from '../core/money';
import { hasPermission } from '../core/rbac';
import {
  Button,
  Card,
  ErrorBanner,
  Field,
  Input,
  Modal,
  Money,
  PageHeader,
  Spinner,
  Stat,
  Textarea,
} from '../ui/components';
import { CASH_KIND_LABELS } from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';

type ActionKind = 'contribute' | 'withdraw' | 'adjust' | 'opening';

export function TreasuryPage() {
  const { services, actor } = useReadyApp();
  const [action, setAction] = useState<ActionKind | null>(null);
  const [error, setError] = useState<string | null>(null);

  const capitalState = useAsyncData(() => services.treasury.capital(), []);
  const entriesState = useAsyncData(() => services.treasury.entries({ limit: 100 }), []);

  const canAdjust = hasPermission(actor.role, 'treasury.adjust');
  const capital = capitalState.data;

  async function reload() {
    await Promise.all([capitalState.reload(), entriesState.reload()]);
  }

  if (capitalState.loading && !capital) return <Spinner />;

  return (
    <div className="page">
      <PageHeader
        title="Caja y capital"
        subtitle="Efectivo disponible frente al dinero en la calle"
        actions={
          canAdjust ? (
            <>
              <Button variant="secondary" onClick={() => setAction('contribute')}>
                Aporte
              </Button>
              <Button variant="secondary" onClick={() => setAction('withdraw')}>
                Retiro
              </Button>
              <Button variant="ghost" onClick={() => setAction('adjust')}>
                Ajuste
              </Button>
            </>
          ) : null
        }
      />

      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
      {capitalState.error ? <ErrorBanner message={capitalState.error} /> : null}

      {capital ? (
        <>
          <div className="grid grid-3">
            <Stat
              label="Caja disponible"
              value={<Money cents={capital.capital.availableCashCents} />}
              hint="Efectivo real en el negocio"
              tone={capital.capital.availableCashCents < 0 ? 'danger' : 'success'}
            />
            <Stat label="Dinero en la calle" value={<Money cents={capital.capital.moneyOnStreetCents} />} hint="Capital prestado pendiente" />
            <Stat label="Capital total" value={<Money cents={capital.capital.totalCapitalCents} />} hint="Caja + capital prestado" />
          </div>

          <div className="grid grid-4">
            <Stat label="Por cobrar" value={<Money cents={capital.capital.totalReceivableCents} />} hint="Capital + interés + mora" />
            <Stat label="Interés por cobrar" value={<Money cents={capital.capital.interestReceivableCents} />} />
            <Stat label="Mora por cobrar" value={<Money cents={capital.capital.moraReceivableCents} />} />
            <Stat label="Utilización" value={`${(capital.capital.utilizationRate * 100).toFixed(1)}%`} hint="Parte del capital prestada" />
          </div>

          <div className="grid grid-3">
            <Card>
              <div className="card-head">
                <h2>Movimientos de caja</h2>
              </div>
              <div className="stack">
                <div className="kv">
                  <span>Entradas</span>
                  <Money cents={capital.cash.inflowsCents} />
                </div>
                <div className="kv">
                  <span>Salidas</span>
                  <Money cents={capital.cash.outflowsCents} />
                </div>
                <div className="kv">
                  <span>Cobrado</span>
                  <Money cents={capital.cash.collectedCents} />
                </div>
                <div className="kv">
                  <span>Desembolsado</span>
                  <Money cents={capital.cash.disbursedCents} />
                </div>
                <div className="kv">
                  <span>Gastos</span>
                  <Money cents={capital.cash.expensesCents} />
                </div>
                <div className="kv">
                  <span>Aportes</span>
                  <Money cents={capital.cash.contributionsCents} />
                </div>
                <div className="kv">
                  <span>Retiros</span>
                  <Money cents={capital.cash.withdrawalsCents} />
                </div>
              </div>
            </Card>

            <Card className="span-2">
              <div className="card-head">
                <h2>Últimos movimientos</h2>
                {capital.cash.byKind.opening === 0 && canAdjust ? (
                  <Button size="sm" variant="secondary" onClick={() => setAction('opening')}>
                    Registrar saldo inicial
                  </Button>
                ) : null}
              </div>
              {entriesState.loading && !entriesState.data ? (
                <Spinner />
              ) : (
                <div className="list">
                  {entriesState.data?.rows.map((entry) => (
                    <div key={entry.id} className="list-row">
                      <div>
                        <strong>{CASH_KIND_LABELS[entry.kind] ?? entry.kind}</strong>
                        <div className="muted small">
                          {entry.entryDate} · {entry.description}
                        </div>
                      </div>
                      <Money cents={entry.amountCents} className={entry.amountCents < 0 ? 'negative' : 'positive'} />
                    </div>
                  ))}
                  {entriesState.data?.rows.length === 0 ? <p className="muted small">Sin movimientos registrados.</p> : null}
                </div>
              )}
            </Card>
          </div>
        </>
      ) : null}

      <TreasuryActionModal
        kind={action}
        onClose={() => setAction(null)}
        onDone={() => {
          setAction(null);
          void reload();
        }}
        onError={setError}
      />
    </div>
  );
}

function TreasuryActionModal({
  kind,
  onClose,
  onDone,
  onError,
}: {
  kind: ActionKind | null;
  onClose(): void;
  onDone(): void;
  onError(message: string): void;
}) {
  const { services } = useReadyApp();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [date, setDate] = useState(todayLocalISO());
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const cents = parseAmount(amount);
    if (!cents) {
      onError('Ingrese un monto válido.');
      return;
    }
    setBusy(true);
    try {
      if (kind === 'contribute') await services.treasury.contribute(cents, note, date);
      else if (kind === 'withdraw') await services.treasury.withdraw(cents, note, date);
      else if (kind === 'adjust') await services.treasury.adjust(cents, note, date);
      else if (kind === 'opening') await services.treasury.setOpeningBalance(cents);
      setAmount('');
      setNote('');
      onDone();
    } catch (actionError) {
      onError(errorMessage(actionError));
    } finally {
      setBusy(false);
    }
  }

  const title =
    kind === 'contribute' ? 'Aporte de capital' : kind === 'withdraw' ? 'Retiro de capital' : kind === 'adjust' ? 'Ajuste de caja' : 'Saldo inicial';

  return (
    <Modal open={kind !== null} title={title} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        <Field label="Monto (RD$)">
          <Input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" required />
        </Field>
        {kind !== 'opening' ? (
          <Field label="Fecha">
            <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
          </Field>
        ) : null}
        <Field label={kind === 'adjust' ? 'Motivo (obligatorio)' : 'Nota (opcional)'}>
          <Textarea rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        {kind === 'adjust' ? <span className="muted small">Use montos negativos para restar y positivos para sumar.</span> : null}
        <Button type="submit" loading={busy}>
          Guardar
        </Button>
        {kind === 'withdraw' ? <p className="fineprint">No se puede retirar más de lo disponible en caja.</p> : null}
        {kind === 'opening' ? <p className="fineprint">Solo puede registrarse una vez. Representa el efectivo inicial del negocio.</p> : null}
      </form>
    </Modal>
  );
}
