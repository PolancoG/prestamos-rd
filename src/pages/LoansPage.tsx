import { useState } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { navigate } from '../app/navigation';
import { formatMoney } from '../core/money';
import { Badge, Button, Card, EmptyState, ErrorBanner, Input, Money, PageHeader, Select, Spinner } from '../ui/components';
import { LOAN_STATUS_LABELS, LOAN_STATUS_TONES } from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';
import type { LoanStatus } from '../services/loan-service';

export function LoansPage() {
  const { services } = useReadyApp();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);

  const state = useAsyncData(
    () =>
      services.loans.list({
        status: (status || undefined) as LoanStatus | undefined,
        search: search.trim() || undefined,
        overdueOnly,
        limit: 100,
      }),
    [status, search, overdueOnly],
  );

  return (
    <div className="page">
      <PageHeader
        title="Préstamos"
        subtitle="Cartera, cuotas y estado de cada préstamo"
        actions={<Button onClick={() => navigate('loans/new')}>Nuevo préstamo</Button>}
      />

      <Card className="filters">
        <Input placeholder="Buscar por código o cliente…" value={search} onChange={(event) => setSearch(event.target.value)} />
        <Select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">Todos</option>
          <option value="draft">Borradores</option>
          <option value="active">Activos</option>
          <option value="defaulted">En mora</option>
          <option value="paid">Pagados</option>
          <option value="cancelled">Cancelados</option>
          <option value="written_off">Castigados</option>
        </Select>
        <label className="checkbox">
          <input type="checkbox" checked={overdueOnly} onChange={(event) => setOverdueOnly(event.target.checked)} />
          Solo vencidos
        </label>
      </Card>

      {state.error ? <ErrorBanner message={state.error} /> : null}
      {state.loading && !state.data ? (
        <Spinner />
      ) : state.data && state.data.rows.length === 0 ? (
        <EmptyState title="Sin préstamos" message="Cree un préstamo para comenzar a cobrar." action={<Button onClick={() => navigate('loans/new')}>Nuevo préstamo</Button>} />
      ) : (
        <div className="list card-list">
          {state.data?.rows.map((loan) => (
            <button key={loan.id} type="button" className="list-row list-button" onClick={() => navigate(`loans/${loan.id}`)}>
              <div>
                <strong>{loan.clientName}</strong>
                <div className="muted small">
                  {loan.code} · {formatMoney(loan.principalCents)} · {loan.termPeriods} cuotas
                </div>
                <div className="muted small">
                  {loan.nextDueDate ? `Próxima cuota: ${loan.nextDueDate}` : 'Sin cuotas pendientes'}
                  {loan.overdueDays > 0 ? ` · ${loan.overdueDays} día(s) de atraso` : ''}
                </div>
              </div>
              <div className="right">
                <Badge tone={LOAN_STATUS_TONES[loan.status] ?? 'neutral'}>{LOAN_STATUS_LABELS[loan.status] ?? loan.status}</Badge>
                <Money cents={loan.outstandingCents} />
                <span className="muted small">pendiente</span>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
