import { useState } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { formatDateTimeEs } from '../core/dates';
import { listAudit, verifyAudit, type AuditQuery } from '../services/audit-service';
import { Badge, Button, Card, ErrorBanner, Input, PageHeader, Select, Spinner } from '../ui/components';
import { useAsyncData } from '../ui/useAsyncData';

export function AuditPage() {
  const { services, actor } = useReadyApp();
  const [action, setAction] = useState('');
  const [entity, setEntity] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [verification, setVerification] = useState<{ ok: boolean; checked: number; brokenAtSeq?: number; reason?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const query: AuditQuery = {
    action: action || undefined,
    entity: entity || undefined,
    from: from || undefined,
    to: to || undefined,
    limit: 200,
  };

  const state = useAsyncData(() => listAudit(services.db.driver, actor, query), [action, entity, from, to]);

  async function verify() {
    setError(null);
    setBusy(true);
    try {
      setVerification(await verifyAudit(services.db.driver, actor));
    } catch (verifyError) {
      setError(errorMessage(verifyError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Auditoría"
        subtitle="Registro encadenado de cada acción sensible"
        actions={
          <Button loading={busy} onClick={() => void verify()}>
            Verificar integridad
          </Button>
        }
      />

      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
      {verification ? (
        <div className={`banner ${verification.ok ? 'banner-success' : 'banner-error'}`}>
          {verification.ok
            ? `Cadena íntegra: ${verification.checked} registro(s) verificados.`
            : `Cadena alterada en la secuencia ${verification.brokenAtSeq} (${verification.reason}).`}
        </div>
      ) : null}

      <Card className="filters">
        <Input placeholder="Acción (ej. payment.create)" value={action} onChange={(event) => setAction(event.target.value)} />
        <Select value={entity} onChange={(event) => setEntity(event.target.value)}>
          <option value="">Todas las entidades</option>
          <option value="client">Cliente</option>
          <option value="loan">Préstamo</option>
          <option value="payment">Pago</option>
          <option value="expense">Gasto</option>
          <option value="route">Ruta</option>
          <option value="cash_entry">Caja</option>
          <option value="user">Usuario</option>
          <option value="settings">Configuración</option>
        </Select>
        <Input type="date" value={from} onChange={(event) => setFrom(event.target.value)} aria-label="Desde" />
        <Input type="date" value={to} onChange={(event) => setTo(event.target.value)} aria-label="Hasta" />
      </Card>

      {state.error ? <ErrorBanner message={state.error} /> : null}
      {state.loading && !state.data ? (
        <Spinner />
      ) : (
        <Card>
          <div className="card-head">
            <h2>Registros</h2>
            <span className="muted small">{state.data?.total ?? 0} en total</span>
          </div>
          <div className="list audit-list">
            {state.data?.rows.map((row) => (
              <div key={row.seq} className="audit-row">
                <div className="audit-seq">#{row.seq}</div>
                <div className="audit-body">
                  <div className="row between">
                    <strong>{row.action}</strong>
                    <span className="muted small">{formatDateTimeEs(row.at)}</span>
                  </div>
                  <div className="muted small">
                    {row.entity}
                    {row.entityId ? ` · ${row.entityId}` : ''} · {row.actorName ?? 'sistema'}
                  </div>
                  {row.detail ? <pre className="audit-detail">{JSON.stringify(row.detail, null, 2)}</pre> : null}
                  <div className="audit-hash muted small">hash {row.hash.slice(0, 16)}…</div>
                </div>
              </div>
            ))}
            {state.data?.rows.length === 0 ? <p className="muted small">Sin registros para el filtro.</p> : null}
          </div>
        </Card>
      )}

      <div className="row">
        <Badge tone="info">Cada fila incluye el hash de la anterior; cualquier edición rompe la cadena.</Badge>
      </div>
    </div>
  );
}
