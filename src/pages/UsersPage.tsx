import { useState, type FormEvent } from 'react';
import { useReadyApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { formatTimeEs } from '../core/dates';
import { ROLES, ROLE_DESCRIPTIONS, ROLE_LABELS, type Role } from '../core/rbac';
import type { UserSummary } from '../services/auth-service';
import {
  Badge,
  Button,
  Card,
  ErrorBanner,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
} from '../ui/components';
import { useAsyncData } from '../ui/useAsyncData';

export function UsersPage() {
  const { services, actor } = useReadyApp();
  const [createOpen, setCreateOpen] = useState(false);
  const [editUser, setEditUser] = useState<UserSummary | null>(null);
  const [resetUser, setResetUser] = useState<UserSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const state = useAsyncData(() => services.auth.listUsers(), []);

  async function unlock(user: UserSummary) {
    setError(null);
    setBusy(user.id);
    try {
      await services.auth.unlockUser(user.id);
      await state.reload();
    } catch (unlockError) {
      setError(errorMessage(unlockError));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="page">
      <PageHeader
        title="Usuarios y roles"
        subtitle="Cada rol tiene permisos verificados en el servidor local"
        actions={<Button onClick={() => setCreateOpen(true)}>Nuevo usuario</Button>}
      />

      {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
      {state.error ? <ErrorBanner message={state.error} /> : null}

      <div className="grid grid-3 role-cards">
        {ROLES.map((role) => (
          <Card key={role}>
            <strong>{ROLE_LABELS[role]}</strong>
            <p className="muted small">{ROLE_DESCRIPTIONS[role]}</p>
          </Card>
        ))}
      </div>

      {state.loading && !state.data ? (
        <Spinner />
      ) : (
        <div className="list card-list">
          {state.data?.map((user) => {
            const locked = user.lockedUntil != null && user.lockedUntil > new Date().toISOString();
            return (
              <div key={user.id} className="list-row">
                <div>
                  <strong>
                    {user.displayName} {user.id === actor.userId ? '(usted)' : ''}
                  </strong>
                  <div className="muted small">
                    @{user.username} · {ROLE_LABELS[user.role]}
                  </div>
                  <div className="row wrap">
                    <Badge tone={user.active ? 'success' : 'neutral'}>{user.active ? 'Activo' : 'Inactivo'}</Badge>
                    {locked ? <Badge tone="danger">Bloqueado hasta {formatTimeEs(user.lockedUntil!)}</Badge> : null}
                    {user.mustChangePassword ? <Badge tone="warning">Debe cambiar contraseña</Badge> : null}
                  </div>
                </div>
                <div className="row wrap">
                  {locked ? (
                    <Button size="sm" variant="secondary" loading={busy === user.id} onClick={() => void unlock(user)}>
                      Desbloquear
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" onClick={() => setEditUser(user)}>
                    Editar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setResetUser(user)}>
                    Contraseña
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <UserFormModal open={createOpen} onClose={() => setCreateOpen(false)} onSaved={() => void state.reload()} />
      <EditUserModal
        user={editUser}
        onClose={() => setEditUser(null)}
        onSaved={() => {
          setEditUser(null);
          void state.reload();
        }}
      />
      <ResetPasswordModal
        user={resetUser}
        onClose={() => setResetUser(null)}
        onSaved={() => setResetUser(null)}
      />
    </div>
  );
}

function UserFormModal({ open, onClose, onSaved }: { open: boolean; onClose(): void; onSaved(): void }) {
  const { services } = useReadyApp();
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<Role>('collector');
  const [password, setPassword] = useState('');
  const [mustChange, setMustChange] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await services.auth.createUser({ username, displayName, role, password, mustChangePassword: mustChange });
      setUsername('');
      setDisplayName('');
      setPassword('');
      onSaved();
      onClose();
    } catch (createError) {
      setError(errorMessage(createError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title="Nuevo usuario" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <Field label="Usuario" hint="Letras, números, punto, guion y guion bajo.">
          <Input value={username} onChange={(event) => setUsername(event.target.value)} autoCapitalize="none" required />
        </Field>
        <Field label="Nombre completo">
          <Input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
        </Field>
        <Field label="Rol">
          <Select value={role} onChange={(event) => setRole(event.target.value as Role)}>
            {ROLES.map((value) => (
              <option key={value} value={value}>
                {ROLE_LABELS[value]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Contraseña temporal" hint="Mínimo 10 caracteres, con mayúscula, minúscula y número.">
          <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required />
        </Field>
        <label className="checkbox">
          <input type="checkbox" checked={mustChange} onChange={(event) => setMustChange(event.target.checked)} />
          Exigir cambio de contraseña al entrar
        </label>
        <Button type="submit" loading={busy}>
          Crear usuario
        </Button>
      </form>
    </Modal>
  );
}

function EditUserModal({ user, onClose, onSaved }: { user: UserSummary | null; onClose(): void; onSaved(): void }) {
  const { services, actor } = useReadyApp();
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'collector');
  const [active, setActive] = useState(user?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!user) return;
    setError(null);
    setBusy(true);
    try {
      await services.auth.updateUser(user.id, { displayName, role, active });
      onSaved();
    } catch (updateError) {
      setError(errorMessage(updateError));
    } finally {
      setBusy(false);
    }
  }

  const self = user?.id === actor.userId;

  return (
    <Modal open={user !== null} title="Editar usuario" onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <Field label="Nombre completo">
          <Input value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
        </Field>
        <Field label="Rol">
          <Select value={role} onChange={(event) => setRole(event.target.value as Role)} disabled={self}>
            {ROLES.map((value) => (
              <option key={value} value={value}>
                {ROLE_LABELS[value]}
              </option>
            ))}
          </Select>
        </Field>
        <label className="checkbox">
          <input type="checkbox" checked={active} disabled={self} onChange={(event) => setActive(event.target.checked)} />
          Usuario activo
        </label>
        {self ? <p className="fineprint">No puede cambiar su propio rol ni desactivar su cuenta.</p> : null}
        <Button type="submit" loading={busy}>
          Guardar
        </Button>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose, onSaved }: { user: UserSummary | null; onClose(): void; onSaved(): void }) {
  const { services } = useReadyApp();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!user) return;
    setError(null);
    setBusy(true);
    try {
      await services.auth.resetPassword(user.id, password);
      setPassword('');
      onSaved();
    } catch (resetError) {
      setError(errorMessage(resetError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={user !== null} title={`Restablecer contraseña de ${user?.username ?? ''}`} onClose={onClose}>
      <form onSubmit={submit} className="stack">
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <p className="muted small">El usuario deberá cambiarla en el próximo inicio de sesión.</p>
        <Field label="Nueva contraseña temporal">
          <Input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required />
        </Field>
        <Button type="submit" loading={busy}>
          Restablecer
        </Button>
      </form>
    </Modal>
  );
}
