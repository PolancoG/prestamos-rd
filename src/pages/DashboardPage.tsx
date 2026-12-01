import { formatDateEs } from '../core/dates';
import { formatPercent } from '../core/money';
import { useReadyApp } from '../app/AppProvider';
import { Badge, Card, EmptyState, ErrorBanner, Money, PageHeader, Spinner, Stat } from '../ui/components';
import { useAsyncData } from '../ui/useAsyncData';
import { METHOD_LABELS } from '../ui/labels';

export function DashboardPage({ navigate }: { navigate(path: string): void }) {
  const { services, settings, actor } = useReadyApp();
  const state = useAsyncData(() => services.reports.dashboard(), []);

  if (state.loading && !state.data) return <Spinner />;
  if (state.error) return <ErrorBanner message={state.error} />;
  if (!state.data) return null;
  const data = state.data;

  return (
    <div className="page">
      <PageHeader
        title={`Hola, ${actor.displayName.split(' ')[0]}`}
        subtitle={`Resumen al ${formatDateEs(data.asOf)} · ${settings.businessName}`}
        actions={
          <>
            <button type="button" className="quick-action" onClick={() => navigate('collect')}>
              Registrar cobro
            </button>
            <button type="button" className="quick-action secondary" onClick={() => navigate('loans')}>
              Nuevo préstamo
            </button>
          </>
        }
      />

      {data.counts.pendingVerification > 0 ? (
        <div className="banner banner-warning">
          {data.counts.pendingVerification} cliente(s) con identidad pendiente de verificación.{' '}
          <button type="button" className="link" onClick={() => navigate('clients')}>
            Revisar
          </button>
        </div>
      ) : null}

      <div className="grid grid-3">
        <Stat
          label="Caja disponible"
          value={data.cash ? <Money cents={data.cash.balanceCents} /> : '—'}
          hint="Efectivo disponible para prestar o gastar"
          tone={data.cash && data.cash.balanceCents < 0 ? 'danger' : 'success'}
        />
        <Stat
          label="Dinero en la calle"
          value={<Money cents={data.capital?.moneyOnStreetCents ?? 0} />}
          hint="Capital pendiente de cobro"
        />
        <Stat
          label="Capital total"
          value={<Money cents={data.capital?.totalCapitalCents ?? 0} />}
          hint="Caja + capital prestado"
        />
      </div>

      <div className="grid grid-4">
        <Stat label="Cartera por cobrar" value={<Money cents={data.book.totalReceivableCents} />} hint={`${data.book.activeLoans} préstamos activos`} />
        <Stat label="Mora pendiente" value={<Money cents={data.book.moraOutstandingCents} />} tone={data.book.moraOutstandingCents > 0 ? 'warning' : undefined} />
        <Stat
          label="Cartera vencida"
          value={<Money cents={data.book.overdueTotalCents} />}
          hint={`${data.book.overdueLoans} préstamos · ${formatPercent(data.book.delinquencyRate * 100, 1)}`}
          tone={data.book.overdueTotalCents > 0 ? 'danger' : undefined}
        />
        <Stat
          label="Cobrado hoy"
          value={<Money cents={data.today.collectedCents} />}
          hint={`${data.today.paymentsCount} pago(s) · vence hoy ${data.today.dueCount}`}
          tone="success"
        />
      </div>

      <div className="grid grid-2">
        <Card>
          <div className="card-head">
            <h2>Vencimientos próximos</h2>
            <span className="muted small">Hoy y próximos 7 días</span>
          </div>
          <div className="stack">
            <div className="kv">
              <span>Vence hoy</span>
              <Money cents={data.book.dueTodayCents} />
            </div>
            <div className="kv">
              <span>Próximos 7 días</span>
              <Money cents={data.book.dueNext7DaysCents} />
            </div>
            <div className="kv">
              <span>Cuotas vencidas</span>
              <span>{data.book.installmentsOverdue}</span>
            </div>
          </div>
          <div className="aging">
            {(
              [
                ['Al día', data.book.aging.current],
                ['1-30 días', data.book.aging.d1to30],
                ['31-60', data.book.aging.d31to60],
                ['61-90', data.book.aging.d61to90],
                ['+90', data.book.aging.d90plus],
              ] as const
            ).map(([label, cents]) => (
              <div key={label} className="aging-row">
                <span className="muted small">{label}</span>
                <Money cents={cents} />
              </div>
            ))}
          </div>
        </Card>

        <Card>
          <div className="card-head">
            <h2>Últimos cobros</h2>
            <button type="button" className="link" onClick={() => navigate('collect')}>
              Ver todos
            </button>
          </div>
          {data.recentPayments.length === 0 ? (
            <EmptyState title="Sin cobros registrados" message="Los pagos aparecerán aquí." />
          ) : (
            <div className="list">
              {data.recentPayments.map((payment) => (
                <div key={payment.id} className="list-row">
                  <div>
                    <strong>{payment.clientName}</strong>
                    <div className="muted small">
                      {payment.receiptNumber} · {METHOD_LABELS[payment.method] ?? payment.method}
                    </div>
                  </div>
                  <div className="right">
                    <Money cents={payment.amountCents} />
                    <div className="muted small">{payment.collectorName}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <div className="grid grid-3">
        <Card>
          <span className="stat-label">Clientes</span>
          <div className="stat-value">{data.counts.clients}</div>
          <button type="button" className="link" onClick={() => navigate('clients')}>
            Gestionar clientes
          </button>
        </Card>
        <Card>
          <span className="stat-label">Préstamos en borrador</span>
          <div className="stat-value">{data.counts.draftLoans}</div>
          <Badge tone={data.counts.draftLoans > 0 ? 'warning' : 'neutral'}>
            {data.counts.draftLoans > 0 ? 'Requieren aprobación' : 'Sin pendientes'}
          </Badge>
        </Card>
        <Card>
          <span className="stat-label">Cobradores activos</span>
          <div className="stat-value">{data.counts.collectors}</div>
          <button type="button" className="link" onClick={() => navigate('routes')}>
            Ver rutas
          </button>
        </Card>
      </div>
    </div>
  );
}
