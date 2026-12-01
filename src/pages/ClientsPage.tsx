import { useState, type FormEvent } from 'react';
import { useNavigate } from '../app/navigation';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { getCurrentPosition, mapLink } from '../app/device';
import type { ClientRecord } from '../services/client-service';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  Textarea,
} from '../ui/components';
import { CLIENT_STATUS_LABELS, VERIFICATION_LABELS, VERIFICATION_TONES } from '../ui/labels';
import { useAsyncData } from '../ui/useAsyncData';

const DOC_TYPES = [
  { value: 'cedula', label: 'Cédula' },
  { value: 'passport', label: 'Pasaporte' },
  { value: 'rnc', label: 'RNC' },
  { value: 'other', label: 'Otro' },
] as const;

interface ReferenceForm {
  name: string;
  relationship: string;
  phone: string;
  address: string;
}

const emptyForm = {
  firstName: '',
  lastName: '',
  docType: 'cedula' as (typeof DOC_TYPES)[number]['value'],
  docNumber: '',
  phone: '',
  phoneAlt: '',
  email: '',
  address: '',
  sector: '',
  occupation: '',
  notes: '',
  lat: '' as string,
  lng: '' as string,
};

export function ClientsPage() {
  const { services } = useReadyApp();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [formOpen, setFormOpen] = useState(false);

  const state = useAsyncData(
    () => services.clients.list({ search: search.trim() || undefined, status: (status || undefined) as never, limit: 100 }),
    [search, status],
  );

  return (
    <div className="page">
      <PageHeader
        title="Clientes"
        subtitle="Expedientes, documentos y verificación de identidad"
        actions={<Button onClick={() => setFormOpen(true)}>Nuevo cliente</Button>}
      />

      <Card className="filters">
        <Input
          placeholder="Buscar por nombre o documento…"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          aria-label="Buscar clientes"
        />
        <Select value={status} onChange={(event) => setStatus(event.target.value)} aria-label="Filtrar por estado">
          <option value="">Todos los estados</option>
          <option value="active">Activos</option>
          <option value="inactive">Inactivos</option>
          <option value="blocked">Bloqueados</option>
        </Select>
      </Card>

      {state.error ? <ErrorBanner message={state.error} /> : null}
      {state.loading && !state.data ? (
        <Spinner />
      ) : state.data && state.data.rows.length === 0 ? (
        <EmptyState
          title="No hay clientes"
          message={search ? 'Ningún cliente coincide con la búsqueda.' : 'Registre su primer cliente para comenzar.'}
          action={<Button onClick={() => setFormOpen(true)}>Registrar cliente</Button>}
        />
      ) : (
        <div className="client-grid">
          {state.data?.rows.map((client) => (
            <button key={client.id} type="button" className="client-card" onClick={() => navigate(`clients/${client.id}`)}>
              <div className="client-card-head">
                <div>
                  <strong>{client.fullName}</strong>
                  <div className="muted small">
                    {client.code} · {client.docNumber}
                  </div>
                </div>
                <Badge tone={VERIFICATION_TONES[client.idVerificationStatus] ?? 'neutral'}>
                  {VERIFICATION_LABELS[client.idVerificationStatus] ?? client.idVerificationStatus}
                </Badge>
              </div>
              <div className="muted small">{client.phone}</div>
              <div className="muted small truncate">{client.address}</div>
              <div className="row between">
                <span className="muted small">{CLIENT_STATUS_LABELS[client.status] ?? client.status}</span>
                {client.lat != null && client.lng != null ? (
                  <a
                    className="link"
                    href={mapLink(client.lat, client.lng)}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => event.stopPropagation()}
                  >
                    Ver mapa
                  </a>
                ) : null}
              </div>
            </button>
          ))}
        </div>
      )}

      <ClientFormModal open={formOpen} onClose={() => setFormOpen(false)} onSaved={() => state.reload()} />
    </div>
  );
}

export function ClientFormModal({
  open,
  onClose,
  onSaved,
  client,
}: {
  open: boolean;
  onClose(): void;
  onSaved(client: ClientRecord): void;
  client?: ClientRecord;
}) {
  const { services } = useReadyApp();
  const [form, setForm] = useState(() =>
    client
      ? {
          firstName: client.firstName,
          lastName: client.lastName,
          docType: client.docType,
          docNumber: client.docNumber,
          phone: client.phone,
          phoneAlt: client.phoneAlt ?? '',
          email: client.email ?? '',
          address: client.address,
          sector: client.sector ?? '',
          occupation: client.occupation ?? '',
          notes: client.notes ?? '',
          lat: client.lat != null ? String(client.lat) : '',
          lng: client.lng != null ? String(client.lng) : '',
        }
      : emptyForm,
  );
  const [references, setReferences] = useState<ReferenceForm[]>(() =>
    client?.references.map((reference) => ({
      name: reference.name,
      relationship: reference.relationship,
      phone: reference.phone,
      address: reference.address ?? '',
    })) ?? [],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);

  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  async function locate() {
    setError(null);
    setLocating(true);
    try {
      const position = await getCurrentPosition();
      setForm((current) => ({ ...current, lat: String(position.lat), lng: String(position.lng) }));
    } catch (locationError) {
      setError(errorMessage(locationError));
    } finally {
      setLocating(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload = {
        ...form,
        lat: form.lat ? Number(form.lat) : null,
        lng: form.lng ? Number(form.lng) : null,
        references: references.filter((reference) => reference.name.trim() && reference.relationship.trim() && reference.phone.trim()),
      };
      const saved = client
        ? await services.clients.update(client.id, payload)
        : await services.clients.create(payload);
      onSaved(saved);
      onClose();
      if (!client) setForm(emptyForm);
    } catch (saveError) {
      setError(errorMessage(saveError));
    } finally {
      setBusy(false);
    }
  }

  const hasLocation = Boolean(form.lat && form.lng);

  return (
    <Modal open={open} title={client ? 'Editar cliente' : 'Nuevo cliente'} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <div className="grid grid-2">
          <Field label="Nombre">
            <Input value={form.firstName} onChange={set('firstName')} required />
          </Field>
          <Field label="Apellido">
            <Input value={form.lastName} onChange={set('lastName')} required />
          </Field>
        </div>
        <div className="grid grid-2">
          <Field label="Tipo de documento">
            <Select value={form.docType} onChange={set('docType')}>
              {DOC_TYPES.map((type) => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Número de documento" hint={form.docType === 'cedula' ? 'Se valida el dígito verificador.' : undefined}>
            <Input value={form.docNumber} onChange={set('docNumber')} required />
          </Field>
        </div>
        <div className="grid grid-2">
          <Field label="Teléfono">
            <Input value={form.phone} onChange={set('phone')} inputMode="tel" placeholder="809-555-1234" required />
          </Field>
          <Field label="Teléfono alternativo (opcional)">
            <Input value={form.phoneAlt} onChange={set('phoneAlt')} inputMode="tel" />
          </Field>
        </div>
        <Field label="Correo (opcional)">
          <Input type="email" value={form.email} onChange={set('email')} />
        </Field>
        <Field label="Dirección">
          <Input value={form.address} onChange={set('address')} required />
        </Field>
        <div className="grid grid-2">
          <Field label="Sector (opcional)">
            <Input value={form.sector} onChange={set('sector')} />
          </Field>
          <Field label="Ocupación (opcional)">
            <Input value={form.occupation} onChange={set('occupation')} />
          </Field>
        </div>
        <Field label="Notas internas (opcional)">
          <Textarea rows={2} value={form.notes} onChange={set('notes')} />
        </Field>

        <div className="stack-tight">
          <div className="row between">
            <span className="field-label">Ubicación</span>
            <Button type="button" variant="secondary" size="sm" onClick={locate} loading={locating}>
              {hasLocation ? 'Actualizar ubicación' : 'Capturar ubicación'}
            </Button>
          </div>
          {hasLocation ? (
            <div className="muted small">
              {Number(form.lat).toFixed(6)}, {Number(form.lng).toFixed(6)} ·{' '}
              <a className="link" href={mapLink(Number(form.lat), Number(form.lng))} target="_blank" rel="noreferrer">
                Ver en mapa
              </a>
            </div>
          ) : (
            <span className="muted small">Opcional. Se usa para la ruta de cobro.</span>
          )}
        </div>

        <div className="stack-tight">
          <div className="row between">
            <span className="field-label">Referencias</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setReferences((current) => [...current, { name: '', relationship: '', phone: '', address: '' }])}
              disabled={references.length >= 3}
            >
              Agregar referencia
            </Button>
          </div>
          {references.length === 0 ? <span className="muted small">Sin referencias registradas.</span> : null}
          {references.map((reference, index) => (
            <Card key={index} className="subcard">
              <div className="grid grid-2">
                <Field label="Nombre">
                  <Input
                    value={reference.name}
                    onChange={(event) =>
                      setReferences((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, name: event.target.value } : item)))
                    }
                  />
                </Field>
                <Field label="Parentesco">
                  <Input
                    value={reference.relationship}
                    onChange={(event) =>
                      setReferences((current) =>
                        current.map((item, itemIndex) => (itemIndex === index ? { ...item, relationship: event.target.value } : item)),
                      )
                    }
                  />
                </Field>
              </div>
              <div className="grid grid-2">
                <Field label="Teléfono">
                  <Input
                    value={reference.phone}
                    inputMode="tel"
                    onChange={(event) =>
                      setReferences((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, phone: event.target.value } : item)))
                    }
                  />
                </Field>
                <Field label="Dirección (opcional)">
                  <Input
                    value={reference.address}
                    onChange={(event) =>
                      setReferences((current) => current.map((item, itemIndex) => (itemIndex === index ? { ...item, address: event.target.value } : item)))
                    }
                  />
                </Field>
              </div>
              <Button type="button" variant="ghost" size="sm" onClick={() => setReferences((current) => current.filter((_, itemIndex) => itemIndex !== index))}>
                Quitar
              </Button>
            </Card>
          ))}
        </div>

        <Button type="submit" size="lg" loading={busy}>
          {client ? 'Guardar cambios' : 'Registrar cliente'}
        </Button>
      </form>
    </Modal>
  );
}
