import { useRef, useState } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { mapLink, readFileBytes } from '../app/device';
import { navigate } from '../app/navigation';
import { formatDateEs, localDateOf } from '../core/dates';
import { formatMoney } from '../core/money';
import { hasPermission } from '../core/rbac';
import type { IdentityCheckInput } from '../services/client-service';
import {
  DOCUMENT_KINDS,
  DOCUMENT_KIND_LABELS,
  MAX_DOCUMENT_BYTES,
  type DocumentKind,
} from '../services/client-document-service';
import { downloadFile, openPdf } from '../print/transports';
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
import {
  CLIENT_STATUS_LABELS,
  LOAN_STATUS_LABELS,
  LOAN_STATUS_TONES,
  VERIFICATION_LABELS,
  VERIFICATION_TONES,
} from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';
import { ClientFormModal } from './ClientsPage';

export function ClientDetailPage({ clientId }: { clientId: string }) {
  const { services, actor } = useReadyApp();
  const [editOpen, setEditOpen] = useState(false);
  const [verifyOpen, setVerifyOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const clientState = useAsyncData(() => services.clients.get(clientId), [clientId]);
  const checksState = useAsyncData(() => services.clients.listIdentityChecks(clientId), [clientId]);
  const documentsState = useAsyncData(() => services.clientDocuments.list(clientId), [clientId]);
  const loansState = useAsyncData(() => services.loans.list({ clientId, limit: 50 }), [clientId]);

  if (clientState.loading && !clientState.data) return <Spinner />;
  if (clientState.error) return <ErrorBanner message={clientState.error} />;
  if (!clientState.data) return null;
  const client = clientState.data;

  async function openDocument(documentId: string) {
    setActionError(null);
    try {
      const { record, bytes } = await services.clientDocuments.getData(documentId);
      if (record.mime === 'application/pdf') {
        openPdf({ bytes, fileName: record.fileName, mime: record.mime });
      } else {
        downloadFile({ bytes, fileName: record.fileName, mime: record.mime });
      }
    } catch (documentError) {
      setActionError(errorMessage(documentError));
    }
  }

  const canEdit = hasPermission(actor.role, 'clients.edit');
  const canVerify = hasPermission(actor.role, 'clients.verify');
  const canDocuments = hasPermission(actor.role, 'clients.documents');

  return (
    <div className="page">
      <PageHeader
        title={client.fullName}
        subtitle={`${client.code} · ${client.docNumber}`}
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => navigate('clients')}>
              Volver
            </Button>
            {canEdit ? (
              <Button variant="secondary" size="sm" onClick={() => setEditOpen(true)}>
                Editar
              </Button>
            ) : null}
          </>
        }
      />

      {actionError ? <ErrorBanner message={actionError} onClose={() => setActionError(null)} /> : null}

      <div className="grid grid-3">
        <Card>
          <div className="card-head">
            <h2>Identidad</h2>
            <Badge tone={VERIFICATION_TONES[client.idVerificationStatus] ?? 'neutral'}>
              {VERIFICATION_LABELS[client.idVerificationStatus] ?? client.idVerificationStatus}
            </Badge>
          </div>
          <p className="muted small">
            {client.idVerifiedAt
              ? `Verificado el ${formatDateEs(localDateOf(client.idVerifiedAt))}.`
              : 'Aún no se ha verificado la identidad de este cliente.'}
          </p>
          {canVerify ? (
            <Button size="sm" onClick={() => setVerifyOpen(true)}>
              Registrar verificación
            </Button>
          ) : null}
          {checksState.data && checksState.data.length > 0 ? (
            <div className="stack-tight">
              {checksState.data.slice(0, 3).map((check) => (
                <div key={check.id} className="list-row">
                  <div>
                    <strong>{check.checkType.replaceAll('_', ' ')}</strong>
                    <div className="muted small">{formatDateEs(localDateOf(check.checkedAt))}</div>
                  </div>
                  <Badge tone={check.result === 'pass' ? 'success' : check.result === 'fail' ? 'danger' : 'warning'}>
                    {check.result === 'pass' ? 'Aprobado' : check.result === 'fail' ? 'Rechazado' : 'Inconcluso'}
                  </Badge>
                </div>
              ))}
            </div>
          ) : null}
        </Card>

        <Card>
          <div className="card-head">
            <h2>Contacto</h2>
            <span className="muted small">{CLIENT_STATUS_LABELS[client.status] ?? client.status}</span>
          </div>
          <div className="stack">
            <div className="kv">
              <span>Teléfono</span>
              <a className="link" href={`tel:${client.phone}`}>
                {client.phone}
              </a>
            </div>
            {client.phoneAlt ? (
              <div className="kv">
                <span>Alternativo</span>
                <a className="link" href={`tel:${client.phoneAlt}`}>
                  {client.phoneAlt}
                </a>
              </div>
            ) : null}
            {client.email ? (
              <div className="kv">
                <span>Correo</span>
                <span>{client.email}</span>
              </div>
            ) : null}
            <div className="kv">
              <span>Dirección</span>
              <span className="right-text">{client.address}</span>
            </div>
            {client.sector ? (
              <div className="kv">
                <span>Sector</span>
                <span>{client.sector}</span>
              </div>
            ) : null}
            {client.occupation ? (
              <div className="kv">
                <span>Ocupación</span>
                <span>{client.occupation}</span>
              </div>
            ) : null}
            {client.lat != null && client.lng != null ? (
              <a className="link" href={mapLink(client.lat, client.lng)} target="_blank" rel="noreferrer">
                Abrir ubicación en el mapa
              </a>
            ) : (
              <span className="muted small">Sin ubicación registrada.</span>
            )}
          </div>
        </Card>

        <Card>
          <div className="card-head">
            <h2>Resumen</h2>
          </div>
          <div className="stack">
            <div className="kv">
              <span>Préstamos</span>
              <span>{loansState.data?.total ?? 0}</span>
            </div>
            <div className="kv">
              <span>Referencias</span>
              <span>{client.references.length}</span>
            </div>
            <div className="kv">
              <span>Documentos</span>
              <span>{documentsState.data?.length ?? 0}</span>
            </div>
            <Button
              size="sm"
              onClick={() => navigate(`loans/new?clientId=${client.id}`)}
              disabled={!hasPermission(actor.role, 'loans.create')}
            >
              Nuevo préstamo
            </Button>
          </div>
        </Card>
      </div>

      <Card>
        <div className="card-head">
          <h2>Documentos</h2>
          {canDocuments ? (
            <Button size="sm" variant="secondary" onClick={() => setUploadOpen(true)}>
              Subir documento
            </Button>
          ) : null}
        </div>
        {documentsState.data && documentsState.data.length > 0 ? (
          <div className="list">
            {documentsState.data.map((document) => (
              <div key={document.id} className="list-row">
                <div>
                  <strong>{DOCUMENT_KIND_LABELS[document.kind] ?? document.kind}</strong>
                  <div className="muted small">
                    {document.fileName} · {(document.sizeBytes / 1024).toFixed(0)} KB · {formatDateEs(localDateOf(document.createdAt))}
                  </div>
                </div>
                <div className="row">
                  <Button size="sm" variant="ghost" onClick={() => void openDocument(document.id)}>
                    Abrir
                  </Button>
                  {canDocuments ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        setActionError(null);
                        try {
                          await services.clientDocuments.remove(document.id);
                          await documentsState.reload();
                        } catch (removeError) {
                          setActionError(errorMessage(removeError));
                        }
                      }}
                    >
                      Eliminar
                    </Button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="Sin documentos" message="Cargue la cédula, selfie o comprobante de domicilio." />
        )}
      </Card>

      <Card>
        <div className="card-head">
          <h2>Préstamos del cliente</h2>
        </div>
        {loansState.data && loansState.data.rows.length > 0 ? (
          <div className="list">
            {loansState.data.rows.map((loan) => (
              <button key={loan.id} type="button" className="list-row list-button" onClick={() => navigate(`loans/${loan.id}`)}>
                <div>
                  <strong>{loan.code}</strong>
                  <div className="muted small">
                    {formatMoney(loan.principalCents)} · {loan.termPeriods} cuotas · {loan.firstDueDate}
                  </div>
                </div>
                <div className="right">
                  <Badge tone={LOAN_STATUS_TONES[loan.status] ?? 'neutral'}>{LOAN_STATUS_LABELS[loan.status] ?? loan.status}</Badge>
                  <Money cents={loan.outstandingCents} />
                </div>
              </button>
            ))}
          </div>
        ) : (
          <EmptyState title="Sin préstamos" />
        )}
      </Card>

      <ClientFormModal
        open={editOpen}
        client={client}
        onClose={() => setEditOpen(false)}
        onSaved={() => void clientState.reload()}
      />
      <VerifyIdentityModal
        open={verifyOpen}
        clientId={client.id}
        onClose={() => setVerifyOpen(false)}
        onSaved={() => {
          void clientState.reload();
          void checksState.reload();
        }}
      />
      <UploadDocumentModal
        open={uploadOpen}
        clientId={client.id}
        onClose={() => setUploadOpen(false)}
        onSaved={() => void documentsState.reload()}
      />
    </div>
  );
}

function VerifyIdentityModal({
  open,
  clientId,
  onClose,
  onSaved,
}: {
  open: boolean;
  clientId: string;
  onClose(): void;
  onSaved(): void;
}) {
  const { services } = useReadyApp();
  const [result, setResult] = useState<IdentityCheckInput['result']>('pass');
  const [checkType, setCheckType] = useState<NonNullable<IdentityCheckInput['checkType']>>('document_review');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await services.clients.verifyIdentity(clientId, { result, checkType, notes });
      onSaved();
      onClose();
      setNotes('');
    } catch (verifyError) {
      setError(errorMessage(verifyError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Verificación de identidad" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <Field label="Tipo de verificación">
          <Select value={checkType} onChange={(event) => setCheckType(event.target.value as typeof checkType)}>
            <option value="document_review">Revisión de documento</option>
            <option value="selfie_match">Coincidencia con selfie</option>
            <option value="address_visit">Visita al domicilio</option>
            <option value="phone_call">Llamada telefónica</option>
            <option value="other">Otra</option>
          </Select>
        </Field>
        <Field label="Resultado">
          <Select value={result} onChange={(event) => setResult(event.target.value as typeof result)}>
            <option value="pass">Aprobado</option>
            <option value="fail">Rechazado</option>
            <option value="inconclusive">Inconcluso</option>
          </Select>
        </Field>
        <Field label="Notas (opcional)">
          <Textarea rows={3} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </Field>
        <Button type="submit" loading={busy}>
          Guardar verificación
        </Button>
      </form>
    </Modal>
  );
}

function UploadDocumentModal({
  open,
  clientId,
  onClose,
  onSaved,
}: {
  open: boolean;
  clientId: string;
  onClose(): void;
  onSaved(): void;
}) {
  const { services } = useReadyApp();
  const [kind, setKind] = useState<DocumentKind>('cedula_front');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (!file) {
      setError('Seleccione un archivo.');
      return;
    }
    setBusy(true);
    try {
      const bytes = await readFileBytes(file, MAX_DOCUMENT_BYTES);
      const mime = file.type || 'application/octet-stream';
      await services.clientDocuments.upload(clientId, { kind, fileName: file.name, mime, bytes });
      onSaved();
      onClose();
      setFile(null);
      if (inputRef.current) inputRef.current.value = '';
    } catch (uploadError) {
      setError(errorMessage(uploadError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Subir documento" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <Field label="Tipo de documento">
          <Select value={kind} onChange={(event) => setKind(event.target.value as DocumentKind)}>
            {DOCUMENT_KINDS.map((value) => (
              <option key={value} value={value}>
                {DOCUMENT_KIND_LABELS[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Archivo" hint="JPG, PNG, WEBP o PDF. Máximo 2 MB.">
          <Input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
        </Field>
        <Button type="submit" loading={busy}>
          Subir
        </Button>
      </form>
    </Modal>
  );
}
