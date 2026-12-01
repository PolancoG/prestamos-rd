import { useMemo, useState, type FormEvent } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { navigate } from '../app/navigation';
import { todayLocalISO } from '../core/dates';
import { formatMoney } from '../core/money';
import { hasPermission } from '../core/rbac';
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
} from '../ui/components';
import { ROUTE_STATUS_LABELS, STOP_STATUS_LABELS } from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';

export function RoutesPage() {
  const { services, actor } = useReadyApp();
  const [date, setDate] = useState(todayLocalISO());
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);

  const listState = useAsyncData(() => services.routes.list({ routeDate: date || undefined }), [date]);
  const usersState = useAsyncData(
    () => (hasPermission(actor.role, 'users.view') ? services.auth.listUsers() : Promise.resolve([])),
    [actor.role],
  );
  const collectors = useMemo(() => usersState.data?.filter((user) => user.role === 'collector' && user.active) ?? [], [usersState.data]);

  return (
    <div className="page">
      <PageHeader
        title="Rutas de cobro"
        subtitle="Asigne clientes por cobrador y fecha"
        actions={
          hasPermission(actor.role, 'routes.manage') ? (
            <Button onClick={() => setCreateOpen(true)}>Nueva ruta</Button>
          ) : null
        }
      />

      <Card className="filters">
        <Field label="Fecha">
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </Field>
      </Card>

      {listState.error ? <ErrorBanner message={listState.error} /> : null}
      {listState.loading && !listState.data ? (
        <Spinner />
      ) : listState.data && listState.data.length === 0 ? (
        <EmptyState title="Sin rutas para esta fecha" message="Cree una ruta para organizar el cobro del día." />
      ) : (
        <div className="list card-list">
          {listState.data?.map((route) => (
            <button key={route.id} type="button" className="list-row list-button" onClick={() => setSelectedRouteId(route.id)}>
              <div>
                <strong>
                  {route.collectorName} {route.name ? `· ${route.name}` : ''}
                </strong>
                <div className="muted small">
                  {route.routeDate} · {route.visitedCount}/{route.stopsCount} visitas · esperado {formatMoney(route.expectedCents)}
                </div>
              </div>
              <div className="right">
                <Badge tone={route.status === 'completed' ? 'success' : route.status === 'cancelled' ? 'danger' : 'info'}>
                  {ROUTE_STATUS_LABELS[route.status] ?? route.status}
                </Badge>
                <Money cents={route.collectedCents} />
              </div>
            </button>
          ))}
        </div>
      )}

      <RouteDetailModal routeId={selectedRouteId} onClose={() => setSelectedRouteId(null)} />
      <CreateRouteModal
        open={createOpen}
        collectors={collectors}
        defaultDate={date}
        onClose={() => setCreateOpen(false)}
        onCreated={(routeId) => {
          setCreateOpen(false);
          setSelectedRouteId(routeId);
          void listState.reload();
        }}
      />
    </div>
  );
}

function RouteDetailModal({ routeId, onClose }: { routeId: string | null; onClose(): void }) {
  const { services } = useReadyApp();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const state = useAsyncData(
    () => (routeId ? services.routes.get(routeId) : Promise.resolve(null)),
    [routeId],
  );

  async function updateStop(stopId: string, status: 'no_pay' | 'rescheduled' | 'skipped') {
    setError(null);
    setBusy(stopId);
    try {
      await services.routes.updateStop(stopId, { status });
      await state.reload();
    } catch (updateError) {
      setError(errorMessage(updateError));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open={routeId !== null} title="Detalle de la ruta" onClose={onClose}>
      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
      {state.loading && !state.data ? <Spinner /> : null}
      {state.data ? (
        <div className="stack">
          <div className="kv">
            <span>Cobrador</span>
            <span>{state.data.collectorName}</span>
          </div>
          <div className="kv">
            <span>Fecha</span>
            <span>{state.data.routeDate}</span>
          </div>
          <div className="kv">
            <span>Cobrado</span>
            <Money cents={state.data.collectedCents} />
          </div>
          {state.data.stops.length === 0 ? (
            <EmptyState title="Sin visitas" message="No hay clientes con cuotas vencidas para esta ruta." />
          ) : (
            <div className="list">
              {state.data.stops.map((stop) => (
                <div key={stop.id} className="stop-card">
                  <div className="row between">
                    <div>
                      <strong>
                        {stop.sortOrder}. {stop.clientName}
                      </strong>
                      <div className="muted small">
                        {stop.address}
                        {stop.sector ? ` · ${stop.sector}` : ''}
                      </div>
                      <div className="muted small">
                        Cuota: {formatMoney(stop.dueCents)} · {stop.overdueDays > 0 ? `${stop.overdueDays} día(s) de atraso` : 'al día'}
                      </div>
                    </div>
                    <Badge tone={stop.status === 'paid' ? 'success' : stop.status === 'pending' ? 'neutral' : 'warning'}>
                      {STOP_STATUS_LABELS[stop.status] ?? stop.status}
                    </Badge>
                  </div>
                  <div className="row wrap">
                    {stop.loanId ? (
                      <Button size="sm" onClick={() => navigate(`collect?loanId=${stop.loanId}`)}>
                        Cobrar
                      </Button>
                    ) : null}
                    {stop.status === 'pending' ? (
                      <>
                        <Button size="sm" variant="secondary" loading={busy === stop.id} onClick={() => void updateStop(stop.id, 'no_pay')}>
                          No pagó
                        </Button>
                        <Button size="sm" variant="ghost" loading={busy === stop.id} onClick={() => void updateStop(stop.id, 'rescheduled')}>
                          Reprogramar
                        </Button>
                        <Button size="sm" variant="ghost" loading={busy === stop.id} onClick={() => void updateStop(stop.id, 'skipped')}>
                          Omitir
                        </Button>
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}

function CreateRouteModal({
  open,
  collectors,
  defaultDate,
  onClose,
  onCreated,
}: {
  open: boolean;
  collectors: { id: string; displayName: string }[];
  defaultDate: string;
  onClose(): void;
  onCreated(routeId: string): void;
}) {
  const { services } = useReadyApp();
  const [collectorId, setCollectorId] = useState('');
  const [date, setDate] = useState(defaultDate);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (!collectorId) {
      setError('Seleccione un cobrador.');
      return;
    }
    setBusy(true);
    try {
      const route = await services.routes.create({ routeDate: date, collectorId, name });
      onCreated(route.id);
    } catch (createError) {
      setError(errorMessage(createError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Nueva ruta" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <Field label="Cobrador">
          <Select value={collectorId} onChange={(event) => setCollectorId(event.target.value)} required>
            <option value="">Seleccione…</option>
            {collectors.map((collector) => (
              <option key={collector.id} value={collector.id}>
                {collector.displayName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Fecha">
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
        </Field>
        <Field label="Nombre de la ruta (opcional)">
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Zona norte" />
        </Field>
        <Button type="submit" loading={busy}>
          Crear ruta
        </Button>
        <p className="fineprint">Se agregarán automáticamente los clientes con cuotas vencidas o del día.</p>
      </form>
    </Modal>
  );
}
