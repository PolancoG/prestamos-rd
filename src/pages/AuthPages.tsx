import { useState, type FormEvent } from 'react';
import { useApp } from '../app/AppProvider';
import { errorMessage } from '../app/services';
import { Button, ErrorBanner, Field, Input } from '../ui/components';

export function LoginPage() {
  const app = useApp();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await app.signIn(username.trim(), password);
      setPassword('');
    } catch (signInError) {
      setError(errorMessage(signInError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-card">
        <div className="brand">
          <span className="brand-mark">RD</span>
          <div>
            <h1>Préstamos RD</h1>
            <p className="muted">Cartera, cobros y caja en un solo lugar</p>
          </div>
        </div>
        {app.sessionMessage ? <div className="banner banner-info">{app.sessionMessage}</div> : null}
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <form onSubmit={submit} className="stack">
          <Field label="Usuario" htmlFor="login-user">
            <Input
              id="login-user"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
            />
          </Field>
          <Field label="Contraseña" htmlFor="login-pass">
            <Input
              id="login-pass"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </Field>
          <Button type="submit" size="lg" loading={busy} disabled={!username || !password}>
            Entrar
          </Button>
        </form>
        <p className="fineprint">
          Los datos se guardan cifrados en este dispositivo. La sesión se bloquea automáticamente por inactividad.
        </p>
      </div>
    </div>
  );
}

export function SetupPage() {
  const app = useApp();
  const [businessName, setBusinessName] = useState('');
  const [username, setUsername] = useState('admin');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError('Las contraseñas no coinciden.');
      return;
    }
    setBusy(true);
    try {
      await app.setup({ businessName: businessName.trim(), username: username.trim(), displayName: displayName.trim(), password });
    } catch (setupError) {
      setError(errorMessage(setupError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth">
      <div className="auth-card">
        <div className="brand">
          <span className="brand-mark">RD</span>
          <div>
            <h1>Configuración inicial</h1>
            <p className="muted">Cree el administrador de su negocio</p>
          </div>
        </div>
        {error ? <ErrorBanner message={error} onClose={() => setError(null)} /> : null}
        <form onSubmit={submit} className="stack">
          <Field label="Nombre del negocio" htmlFor="setup-business">
            <Input id="setup-business" value={businessName} onChange={(event) => setBusinessName(event.target.value)} required />
          </Field>
          <Field label="Usuario administrador" htmlFor="setup-user" hint="Solo letras, números, punto, guion y guion bajo.">
            <Input
              id="setup-user"
              autoCapitalize="none"
              spellCheck={false}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
            />
          </Field>
          <Field label="Nombre completo" htmlFor="setup-name">
            <Input id="setup-name" value={displayName} onChange={(event) => setDisplayName(event.target.value)} required />
          </Field>
          <Field label="Contraseña" htmlFor="setup-pass" hint="Mínimo 10 caracteres, con mayúscula, minúscula y número.">
            <Input
              id="setup-pass"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </Field>
          <Field label="Repetir contraseña" htmlFor="setup-confirm">
            <Input
              id="setup-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              required
            />
          </Field>
          <Button type="submit" size="lg" loading={busy}>
            Crear administrador
          </Button>
        </form>
        <p className="fineprint">
          Esta contraseña protege todos los datos del negocio. No se puede recuperar: si se pierde, la información cifrada no
          podrá abrirse.
        </p>
      </div>
    </div>
  );
}
