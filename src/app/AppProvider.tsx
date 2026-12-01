import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Capacitor } from '@capacitor/core';
import { openDatabase } from '../data/db';
import { SessionManager, type SessionActor } from '../services/session';
import { AuthService } from '../services/auth-service';
import { ClientService } from '../services/client-service';
import { ClientDocumentService } from '../services/client-document-service';
import { DocumentService } from '../services/document-service';
import { ExpenseService } from '../services/expense-service';
import { LoanService } from '../services/loan-service';
import { PaymentService } from '../services/payment-service';
import { PortfolioService } from '../services/portfolio-service';
import { ReportService } from '../services/report-service';
import { RouteService } from '../services/route-service';
import { SettingsService } from '../services/settings-service';
import { TreasuryService } from '../services/treasury-service';
import type { AppServices, AppState } from './services';
import { errorMessage } from './services';
import { loadSettings } from '../services/settings-store';
import type { AppSettings } from '../services/settings';

export type BootStatus = 'loading' | 'setup' | 'login' | 'ready' | 'error';

interface AppContextValue {
  status: BootStatus;
  error: string | null;
  services: AppServices | null;
  actor: SessionActor | null;
  settings: AppSettings | null;
  sessionMessage: string | null;
  setup(input: { businessName: string; username: string; displayName: string; password: string }): Promise<void>;
  signIn(username: string, password: string): Promise<void>;
  signOut(): void;
  refreshSettings(): Promise<void>;
  touch(): void;
}

const AppContext = createContext<AppContextValue | null>(null);

const IDLE_CHECK_MS = 20_000;

export function AppProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<BootStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [services, setServices] = useState<AppServices | null>(null);
  const [actor, setActor] = useState<SessionActor | null>(null);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);
  const sessionRef = useRef<SessionManager | null>(null);

  useEffect(() => {
    let cancelled = false;
    let db: Awaited<ReturnType<typeof openDatabase>> | null = null;
    (async () => {
      try {
        db = await openDatabase();
        const session = new SessionManager();
        sessionRef.current = session;
        const deps = { driver: db.driver, cipher: db.cipher, session };
        const built: AppServices = {
          db,
          auth: new AuthService(deps),
          clients: new ClientService(deps),
          clientDocuments: new ClientDocumentService(deps),
          loans: new LoanService(deps),
          payments: new PaymentService(deps),
          treasury: new TreasuryService(deps),
          expenses: new ExpenseService(deps),
          routes: new RouteService(deps),
          reports: new ReportService(deps),
          settings: new SettingsService(deps),
          portfolio: new PortfolioService(deps),
          documents: new DocumentService(deps),
        };
        const isSetUp = await built.auth.isSetUp();
        if (cancelled) return;
        setServices(built);
        setStatus(isSetUp ? 'login' : 'setup');
      } catch (bootError) {
        if (cancelled) return;
        setError(errorMessage(bootError));
        setStatus('error');
      }
    })();
    return () => {
      cancelled = true;
      if (db) void db.close();
    };
  }, []);

  const touch = useCallback(() => {
    sessionRef.current?.touch();
  }, []);

  /** Android hardware back button walks the hash history instead of exiting. */
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let remove: (() => Promise<void>) | null = null;
    void (async () => {
      const { App } = await import('@capacitor/app');
      const listener = await App.addListener('backButton', () => {
        if (window.history.length > 1) window.history.back();
        else void App.minimizeApp();
      });
      remove = () => listener.remove();
    })();
    return () => {
      void remove?.().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (status !== 'ready') return;
    const onActivity = () => touch();
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'touchstart'];
    for (const event of events) window.addEventListener(event, onActivity, { passive: true });
    const timer = setInterval(() => {
      const session = sessionRef.current;
      if (!session) return;
      if (session.isExpired()) {
        session.clear();
        setActor(null);
        setSettings(null);
        setSessionMessage('La sesión expiró por inactividad. Inicie sesión de nuevo.');
        setStatus('login');
      }
    }, IDLE_CHECK_MS);
    return () => {
      for (const event of events) window.removeEventListener(event, onActivity);
      clearInterval(timer);
    };
  }, [status, touch]);

  const refreshSettings = useCallback(async () => {
    if (!services) return;
    setSettings(await loadSettings(services.db.driver));
  }, [services]);

  const signIn = useCallback(
    async (username: string, password: string) => {
      if (!services) throw new Error('La aplicación todavía está cargando.');
      const logged = await services.auth.login(username, password);
      setActor(logged);
      setSessionMessage(null);
      setSettings(await loadSettings(services.db.driver));
      setStatus('ready');
    },
    [services],
  );

  const setup = useCallback(
    async (input: { businessName: string; username: string; displayName: string; password: string }) => {
      if (!services) throw new Error('La aplicación todavía está cargando.');
      const created = await services.auth.setup(input);
      setActor(created);
      setSettings(await loadSettings(services.db.driver));
      setStatus('ready');
    },
    [services],
  );

  const signOut = useCallback(() => {
    services?.auth.logout();
    sessionRef.current?.clear();
    setActor(null);
    setSettings(null);
    setSessionMessage(null);
    setStatus('login');
  }, [services]);

  const value = useMemo<AppContextValue>(
    () => ({
      status,
      error,
      services,
      actor,
      settings,
      sessionMessage,
      setup,
      signIn,
      signOut,
      refreshSettings,
      touch,
    }),
    [status, error, services, actor, settings, sessionMessage, setup, signIn, signOut, refreshSettings, touch],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp debe usarse dentro de AppProvider');
  return value;
}

/** Convenience hook for screens that only render once the app is ready. */
export function useReadyApp(): AppState & { signOut(): void; refreshSettings(): Promise<void> } {
  const app = useApp();
  if (app.status !== 'ready' || !app.services || !app.actor || !app.settings) {
    throw new Error('La aplicación no está lista.');
  }
  return {
    services: app.services,
    actor: app.actor,
    settings: app.settings,
    signOut: app.signOut,
    refreshSettings: app.refreshSettings,
  };
}
