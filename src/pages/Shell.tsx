import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { hasPermission, ROLE_LABELS, type Permission } from '../core/rbac';
import { Button, ErrorBanner, Field, Input, Modal } from '../ui/components';

export interface NavItem {
  key: string;
  label: string;
  short: string;
  permission: Permission;
}

export const NAV_ITEMS: NavItem[] = [
  { key: 'dashboard', label: 'Panel', short: 'Inicio', permission: 'dashboard.view' },
  { key: 'collect', label: 'Cobrar', short: 'Cobrar', permission: 'payments.create' },
  { key: 'clients', label: 'Clientes', short: 'Clientes', permission: 'clients.view' },
  { key: 'loans', label: 'Préstamos', short: 'Préstamos', permission: 'loans.view' },
  { key: 'routes', label: 'Rutas', short: 'Rutas', permission: 'routes.view' },
  { key: 'treasury', label: 'Caja', short: 'Caja', permission: 'treasury.view' },
  { key: 'expenses', label: 'Gastos', short: 'Gastos', permission: 'expenses.view' },
  { key: 'reports', label: 'Reportes', short: 'Reportes', permission: 'reports.view' },
  { key: 'users', label: 'Usuarios', short: 'Usuarios', permission: 'users.view' },
  { key: 'audit', label: 'Auditoría', short: 'Auditoría', permission: 'audit.view' },
  { key: 'settings', label: 'Ajustes', short: 'Ajustes', permission: 'settings.view' },
];

const MOBILE_KEYS = ['dashboard', 'collect', 'clients', 'loans'];

export function Shell({
  active,
  navigate,
  children,
}: {
  active: string;
  navigate(path: string): void;
  children: ReactNode;
}) {
  const app = useApp();
  const actor = app.actor!;
  const [moreOpen, setMoreOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);

  const items = useMemo(() => NAV_ITEMS.filter((item) => hasPermission(actor.role, item.permission)), [actor.role]);
  const mobileItems = items.filter((item) => MOBILE_KEYS.includes(item.key));
  const hasMore = items.length > mobileItems.length;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand brand-compact">
          <span className="brand-mark">RD</span>
          <div>
            <strong>{app.settings?.businessName ?? 'Préstamos RD'}</strong>
            <span className="muted small">{ROLE_LABELS[actor.role]}</span>
          </div>
        </div>
        <nav className="side-nav">
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`nav-link ${active === item.key ? 'active' : ''}`.trim()}
              onClick={() => navigate(item.key)}
            >
              {item.label}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="muted small">{actor.displayName}</span>
          <Button variant="ghost" size="sm" onClick={() => setPasswordOpen(true)}>
            Cambiar contraseña
          </Button>
          <Button variant="ghost" size="sm" onClick={app.signOut}>
            Cerrar sesión
          </Button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div>
            <strong>{app.settings?.businessName ?? 'Préstamos RD'}</strong>
            <span className="muted small"> · {actor.displayName}</span>
          </div>
          <div className="row">
            <Button variant="ghost" size="sm" onClick={() => setPasswordOpen(true)}>
              Contraseña
            </Button>
            <Button variant="secondary" size="sm" onClick={app.signOut}>
              Salir
            </Button>
          </div>
        </header>
        <main className="content">{children}</main>
        <nav className="bottom-nav">
          {mobileItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`bottom-link ${active === item.key ? 'active' : ''}`.trim()}
              onClick={() => navigate(item.key)}
            >
              {item.short}
            </button>
          ))}
          {hasMore ? (
            <button type="button" className="bottom-link" onClick={() => setMoreOpen(true)}>
              Más
            </button>
          ) : null}
        </nav>
      </div>

      <Modal open={moreOpen} title="Más opciones" onClose={() => setMoreOpen(false)}>
        <div className="stack">
          {items
            .filter((item) => !MOBILE_KEYS.includes(item.key))
            .map((item) => (
              <Button
                key={item.key}
                variant="secondary"
                onClick={() => {
                  setMoreOpen(false);
                  navigate(item.key);
                }}
              >
                {item.label}
              </Button>
            ))}
        </div>
      </Modal>

      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </div>
  );
}

function ChangePasswordModal({ open, onClose }: { open: boolean; onClose(): void }) {
  const app = useApp();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (next !== confirm) {
      setError('Las contraseñas nuevas no coinciden.');
      return;
    }
    setBusy(true);
    try {
      await app.services!.auth.changePassword(current, next);
      setDone(true);
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (changeError) {
      setError(errorMessage(changeError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Cambiar contraseña"
      onClose={() => {
        setDone(false);
        setError(null);
        onClose();
      }}
    >
      {done ? (
        <div className="stack">
          <div className="banner banner-success">Contraseña actualizada.</div>
          <Button onClick={() => {
            setDone(false);
            onClose();
          }}>
            Listo
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="stack">
          {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
          <Field label="Contraseña actual">
            <Input type="password" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} required />
          </Field>
          <Field label="Nueva contraseña" hint="Mínimo 10 caracteres, con mayúscula, minúscula y número.">
            <Input type="password" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} required />
          </Field>
          <Field label="Repetir nueva contraseña">
            <Input type="password" autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} required />
          </Field>
          <Button type="submit" loading={busy}>
            Actualizar
          </Button>
        </form>
      )}
    </Modal>
  );
}
