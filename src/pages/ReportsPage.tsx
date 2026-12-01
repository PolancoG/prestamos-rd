import { useState } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { startOfMonthISO, todayLocalISO } from '../core/dates';
import { formatMoney } from '../core/money';
import { downloadFile } from '../print/transports';
import {
  Button,
  Card,
  ErrorBanner,
  Field,
  Input,
  Money,
  PageHeader,
  Spinner,
  Stat,
} from '../ui/components';
import { EXPENSE_CATEGORY_LABELS } from '../core/validation';
import { METHOD_LABELS } from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';

export function ReportsPage() {
  const { services } = useReadyApp();
  const [from, setFrom] = useState(startOfMonthISO(todayLocalISO()));
  const [to, setTo] = useState(todayLocalISO());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const state = useAsyncData(() => services.reports.bundle(from, to), [from, to]);
  const bundle = state.data;

  async function exportCsv(kind: 'payments' | 'expenses' | 'collectors' | 'portfolio') {
    setError(null);
    setBusy(kind);
    try {
      const file = kind === 'portfolio' ? await services.reports.portfolioCsv() : await services.reports.exportCsv(kind, from, to);
      downloadFile({
        bytes: new TextEncoder().encode(file.content),
        fileName: file.filename,
        mime: 'text/csv;charset=utf-8',
      });
    } catch (exportError) {
      setError(errorMessage(exportError));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page">
      <PageHeader title="Reportes" subtitle="Ingresos, gastos, cobros y desempeño" />

      <Card className="filters">
        <Field label="Desde">
          <Input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field label="Hasta">
          <Input type="date" value={to} min={from} max={todayLocalISO()} onChange={(event) => setTo(event.target.value)} />
        </Field>
        <div className="row wrap">
          <Button size="sm" variant="secondary" loading={busy === 'payments'} onClick={() => void exportCsv('payments')}>
            CSV cobros
          </Button>
          <Button size="sm" variant="secondary" loading={busy === 'expenses'} onClick={() => void exportCsv('expenses')}>
            CSV gastos
          </Button>
          <Button size="sm" variant="secondary" loading={busy === 'collectors'} onClick={() => void exportCsv('collectors')}>
            CSV cobradores
          </Button>
          <Button size="sm" variant="secondary" loading={busy === 'portfolio'} onClick={() => void exportCsv('portfolio')}>
            CSV cartera
          </Button>
        </div>
      </Card>

      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
      {state.error ? <ErrorBanner message={state.error} /> : null}
      {state.loading && !bundle ? <Spinner /> : null}

      {bundle ? (
        <>
          <div className="grid grid-4">
            <Stat label="Intereses cobrados" value={<Money cents={bundle.statement.interestCents} />} />
            <Stat label="Mora cobrada" value={<Money cents={bundle.statement.moraCents} />} />
            <Stat label="Gastos" value={<Money cents={bundle.statement.expensesCents} />} tone="danger" />
            <Stat label="Ingreso neto" value={<Money cents={bundle.statement.netIncomeCents} />} tone="success" />
          </div>

          <div className="grid grid-2">
            <Card>
              <div className="card-head">
                <h2>Estado de resultados</h2>
                <span className="muted small">
                  {bundle.from} a {bundle.to}
                </span>
              </div>
              <div className="stack">
                <div className="kv">
                  <span>Intereses</span>
                  <Money cents={bundle.statement.interestCents} />
                </div>
                <div className="kv">
                  <span>Mora</span>
                  <Money cents={bundle.statement.moraCents} />
                </div>
                <div className="kv">
                  <span>Cargos</span>
                  <Money cents={bundle.statement.feeCents} />
                </div>
                <div className="kv strong">
                  <span>Ingresos brutos</span>
                  <Money cents={bundle.statement.grossIncomeCents} />
                </div>
                <div className="kv">
                  <span>Capital recuperado</span>
                  <Money cents={bundle.statement.principalCollectedCents} />
                </div>
                <div className="kv">
                  <span>Total cobrado</span>
                  <Money cents={bundle.statement.totalCollectedCents} />
                </div>
                <div className="kv">
                  <span>Gastos</span>
                  <Money cents={bundle.statement.expensesCents} />
                </div>
                <div className="kv strong">
                  <span>Ingreso neto</span>
                  <Money cents={bundle.statement.netIncomeCents} />
                </div>
                <div className="kv">
                  <span>Pagos registrados</span>
                  <span>{bundle.statement.paymentsCount}</span>
                </div>
              </div>
            </Card>

            <Card>
              <div className="card-head">
                <h2>Comparación</h2>
                <span className="muted small">Período anterior</span>
              </div>
              <div className="stack">
                <div className="kv">
                  <span>Cobrado antes</span>
                  <Money cents={bundle.previous.totalCollectedCents} />
                </div>
                <div className="kv">
                  <span>Cobrado ahora</span>
                  <Money cents={bundle.statement.totalCollectedCents} />
                </div>
                <div className="kv">
                  <span>Ingreso neto antes</span>
                  <Money cents={bundle.previous.netIncomeCents} />
                </div>
                <div className="kv strong">
                  <span>Ingreso neto ahora</span>
                  <Money cents={bundle.statement.netIncomeCents} />
                </div>
                <div className="kv">
                  <span>Gastos antes</span>
                  <Money cents={bundle.previous.expensesCents} />
                </div>
                <div className="kv">
                  <span>Gastos ahora</span>
                  <Money cents={bundle.statement.expensesCents} />
                </div>
              </div>
            </Card>
          </div>

          <Card>
            <div className="card-head">
              <h2>Desempeño por cobrador</h2>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Cobrador</th>
                    <th className="num">Pagos</th>
                    <th className="num">Total</th>
                    <th className="num">Capital</th>
                    <th className="num">Interés</th>
                    <th className="num">Mora</th>
                  </tr>
                </thead>
                <tbody>
                  {bundle.collectors.map((row) => (
                    <tr key={row.collectorId}>
                      <td>{row.collectorName}</td>
                      <td className="num">{row.paymentsCount}</td>
                      <td className="num">{formatMoney(row.totalCents)}</td>
                      <td className="num">{formatMoney(row.principalCents)}</td>
                      <td className="num">{formatMoney(row.interestCents)}</td>
                      <td className="num">{formatMoney(row.moraCents)}</td>
                    </tr>
                  ))}
                  {bundle.collectors.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="muted">
                        Sin cobros en el período.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid grid-2">
            <Card>
              <div className="card-head">
                <h2>Gastos por categoría</h2>
              </div>
              <div className="stack">
                {bundle.categories.length === 0 ? <p className="muted small">Sin gastos.</p> : null}
                {bundle.categories.map((row) => (
                  <div key={row.category} className="kv">
                    <span>{EXPENSE_CATEGORY_LABELS[row.category as keyof typeof EXPENSE_CATEGORY_LABELS] ?? row.category}</span>
                    <Money cents={row.totalCents} />
                  </div>
                ))}
              </div>
            </Card>
            <Card>
              <div className="card-head">
                <h2>Cobros por método</h2>
              </div>
              <div className="stack">
                {bundle.methods.length === 0 ? <p className="muted small">Sin cobros.</p> : null}
                {bundle.methods.map((row) => (
                  <div key={row.method} className="kv">
                    <span>{METHOD_LABELS[row.method] ?? row.method}</span>
                    <Money cents={row.totalCents} />
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card>
            <div className="card-head">
              <h2>Detalle diario</h2>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th className="num">Cobros</th>
                    <th className="num">Gastos</th>
                    <th className="num">Neto</th>
                  </tr>
                </thead>
                <tbody>
                  {bundle.daily.map((row) => (
                    <tr key={row.date}>
                      <td>{row.date}</td>
                      <td className="num">{formatMoney(row.collectedCents)}</td>
                      <td className="num">{formatMoney(row.expensesCents)}</td>
                      <td className="num">{formatMoney(row.netCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}
    </div>
  );
}
