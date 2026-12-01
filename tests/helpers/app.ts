import { SqlJsDriver } from '../../src/data/sqljs-driver';
import { MemorySecretStore } from '../../src/data/secret-store';
import { openDatabase } from '../../src/data/db';
import { SessionManager } from '../../src/services/session';
import { AuthService } from '../../src/services/auth-service';
import { ClientService } from '../../src/services/client-service';
import { LoanService } from '../../src/services/loan-service';
import { PaymentService } from '../../src/services/payment-service';
import { TreasuryService } from '../../src/services/treasury-service';
import { ExpenseService } from '../../src/services/expense-service';
import { RouteService } from '../../src/services/route-service';
import { ReportService } from '../../src/services/report-service';
import { SettingsService } from '../../src/services/settings-service';
import { PortfolioService } from '../../src/services/portfolio-service';
import { DocumentService } from '../../src/services/document-service';
import { ClientDocumentService } from '../../src/services/client-document-service';

export const ADMIN_USERNAME = 'admin';
export const ADMIN_PASSWORD = 'Admin12345!';

/** Builds a syntactically valid Dominican cédula from ten digits. */
export function cedula(base10: string): string {
  let sum = 0;
  for (let index = 0; index < 10; index++) {
    let product = Number(base10[index]) * (index % 2 === 0 ? 1 : 2);
    if (product > 9) product -= 9;
    sum += product;
  }
  const check = (10 - (sum % 10)) % 10;
  const digits = `${base10}${check}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 10)}-${digits.slice(10)}`;
}

export interface TestApp {
  driver: SqlJsDriver;
  session: SessionManager;
  auth: AuthService;
  clients: ClientService;
  loans: LoanService;
  payments: PaymentService;
  treasury: TreasuryService;
  expenses: ExpenseService;
  routes: RouteService;
  reports: ReportService;
  settings: SettingsService;
  portfolio: PortfolioService;
  documentService: DocumentService;
  clientDocumentService: ClientDocumentService;
  setDate(year: number, month: number, day: number, hour?: number): void;
  close(): Promise<void>;
}

export async function createTestApp(): Promise<TestApp> {
  const db = await openDatabase({
    driver: await SqlJsDriver.open(),
    secretStore: new MemorySecretStore(),
    persist: false,
  });

  let current = new Date(2026, 1, 1, 9, 0, 0);
  const session = new SessionManager();
  const deps = { driver: db.driver, cipher: db.cipher, session, now: () => new Date(current) };

  const app: TestApp = {
    driver: db.driver as SqlJsDriver,
    session,
    auth: new AuthService(deps),
    clients: new ClientService(deps),
    loans: new LoanService(deps),
    payments: new PaymentService(deps),
    treasury: new TreasuryService(deps),
    expenses: new ExpenseService(deps),
    routes: new RouteService(deps),
    reports: new ReportService(deps),
    settings: new SettingsService(deps),
    portfolio: new PortfolioService(deps),
    documentService: new DocumentService(deps),
    clientDocumentService: new ClientDocumentService(deps),
    setDate(year, month, day, hour = 9) {
      current = new Date(year, month - 1, day, hour, 0, 0);
    },
    async close() {
      await db.close();
    },
  };
  return app;
}

/** Configures the app and returns it with an active admin session. */
export async function setupApp(): Promise<TestApp> {
  const app = await createTestApp();
  await app.auth.setup({
    businessName: 'Préstamos del Este',
    username: ADMIN_USERNAME,
    displayName: 'Administrador',
    password: ADMIN_PASSWORD,
  });
  return app;
}

export const validClient = (overrides: Record<string, unknown> = {}) => ({
  firstName: 'José',
  lastName: 'Núñez',
  docType: 'cedula' as const,
  docNumber: cedula('4021234567'),
  phone: '809-555-1234',
  address: 'Calle Duarte 45, Santo Domingo',
  lat: 18.4861,
  lng: -69.9312,
  references: [{ name: 'María Pérez', relationship: 'Madre', phone: '829-555-0000' }],
  ...overrides,
});

export const SIGNATURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
