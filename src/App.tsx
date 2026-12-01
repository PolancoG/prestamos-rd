import { useMemo } from 'react';
import { useApp } from './app/AppProvider';
import { useRoute } from './app/router';
import { hasPermission, type Permission } from './core/rbac';
import { Button, Card, Spinner } from './ui/components';
import { LoginPage, SetupPage } from './pages/AuthPages';
import { Shell } from './pages/Shell';
import { DashboardPage } from './pages/DashboardPage';
import { ClientsPage } from './pages/ClientsPage';
import { ClientDetailPage } from './pages/ClientDetailPage';
import { LoansPage } from './pages/LoansPage';
import { LoanNewPage } from './pages/LoanNewPage';
import { LoanDetailPage } from './pages/LoanDetailPage';
import { CollectPage } from './pages/CollectPage';
import { RoutesPage } from './pages/RoutesPage';
import { TreasuryPage } from './pages/TreasuryPage';
import { ExpensesPage } from './pages/ExpensesPage';
import { ReportsPage } from './pages/ReportsPage';
import { UsersPage } from './pages/UsersPage';
import { AuditPage } from './pages/AuditPage';
import { SettingsPage } from './pages/SettingsPage';

const ROUTE_PERMISSIONS: Record<string, Permission> = {
  dashboard: 'dashboard.view',
  clients: 'clients.view',
  loans: 'loans.view',
  collect: 'payments.create',
  routes: 'routes.view',
  treasury: 'treasury.view',
  expenses: 'expenses.view',
  reports: 'reports.view',
  users: 'users.view',
  audit: 'audit.view',
  settings: 'settings.view',
};

export function App() {
  const app = useApp();
  const { route, navigate } = useRoute();

  const page = useMemo(() => {
    if (app.status !== 'ready' || !app.actor) return null;
    const [head, second] = route.segments;
    const key = head || 'dashboard';
    const required = ROUTE_PERMISSIONS[key];
    if (required && !hasPermission(app.actor.role, required)) {
      return (
        <Card>
          <h2>Sin acceso</h2>
          <p className="muted">Su rol no tiene permiso para esta sección.</p>
          <Button onClick={() => navigate('dashboard')}>Volver al panel</Button>
        </Card>
      );
    }

    switch (key) {
      case 'dashboard':
        return <DashboardPage navigate={navigate} />;
      case 'clients':
        return second ? <ClientDetailPage clientId={second} /> : <ClientsPage />;
      case 'loans':
        if (second === 'new') return <LoanNewPage presetClientId={route.query.get('clientId') ?? undefined} />;
        return second ? <LoanDetailPage loanId={second} /> : <LoansPage />;
      case 'collect':
        return <CollectPage presetLoanId={route.query.get('loanId') ?? undefined} />;
      case 'routes':
        return <RoutesPage />;
      case 'treasury':
        return <TreasuryPage />;
      case 'expenses':
        return <ExpensesPage />;
      case 'reports':
        return <ReportsPage />;
      case 'users':
        return <UsersPage />;
      case 'audit':
        return <AuditPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage navigate={navigate} />;
    }
  }, [app.status, app.actor, route, navigate]);

  if (app.status === 'loading') {
    return (
      <div className="boot">
        <Spinner label="Abriendo la base de datos cifrada…" />
      </div>
    );
  }

  if (app.status === 'error') {
    return (
      <div className="boot">
        <Card>
          <h2>No se pudo iniciar la aplicación</h2>
          <p className="muted">{app.error}</p>
          <Button onClick={() => window.location.reload()}>Reintentar</Button>
        </Card>
      </div>
    );
  }

  if (app.status === 'setup') return <SetupPage />;
  if (app.status === 'login') return <LoginPage />;

  return (
    <Shell active={route.segments[0] || 'dashboard'} navigate={navigate}>
      {page}
    </Shell>
  );
}
