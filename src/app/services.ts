import type { AppDatabase } from '../data/db';
import type { SessionActor } from '../services/session';
import type { AppSettings } from '../services/settings';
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

export interface AppServices {
  db: AppDatabase;
  auth: AuthService;
  clients: ClientService;
  clientDocuments: ClientDocumentService;
  loans: LoanService;
  payments: PaymentService;
  treasury: TreasuryService;
  expenses: ExpenseService;
  routes: RouteService;
  reports: ReportService;
  settings: SettingsService;
  portfolio: PortfolioService;
  documents: DocumentService;
}

export interface AppState {
  services: AppServices;
  actor: SessionActor;
  settings: AppSettings;
}

/** Service errors are shown verbatim: they are written for the end user. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Ocurrió un error inesperado.';
}
