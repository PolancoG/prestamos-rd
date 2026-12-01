/**
 * Database schema (SQLite). Version 1.
 *
 * Design notes:
 * - Money is stored as INTEGER cents, never REAL.
 * - PII (documents, phones, addresses, references, notes) is encrypted at the
 *   application layer with AES-GCM. Exact lookups use an HMAC column.
 * - Financial history is append-only: payments are voided with a reversal,
 *   cash entries are never edited.
 * - The audit log is a hash chain (see core/audit.ts).
 */

export const SCHEMA_VERSION = 1;

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS counters (
  name TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','supervisor','collector','cashier','auditor')),
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT
);

CREATE TABLE IF NOT EXISTS clients (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  doc_type TEXT NOT NULL CHECK (doc_type IN ('cedula','passport','rnc','other')),
  doc_number_enc TEXT NOT NULL,
  doc_number_hash TEXT NOT NULL,
  phone_enc TEXT NOT NULL,
  phone_hash TEXT NOT NULL,
  phone_alt_enc TEXT,
  email_enc TEXT,
  address_enc TEXT NOT NULL,
  sector_enc TEXT,
  lat REAL,
  lng REAL,
  birth_date TEXT,
  occupation_enc TEXT,
  monthly_income_cents INTEGER,
  references_enc TEXT,
  notes_enc TEXT,
  collector_id TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','blocked')),
  id_verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (id_verification_status IN ('pending','verified','rejected')),
  id_verified_by TEXT,
  id_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_doc_hash ON clients(doc_number_hash);
CREATE INDEX IF NOT EXISTS idx_clients_collector ON clients(collector_id);
CREATE INDEX IF NOT EXISTS idx_clients_status ON clients(status);
CREATE INDEX IF NOT EXISTS idx_clients_phone_hash ON clients(phone_hash);

CREATE TABLE IF NOT EXISTS client_documents (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('cedula_front','cedula_back','selfie','proof_address','income','other')),
  file_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  data_enc TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_client ON client_documents(client_id);

CREATE TABLE IF NOT EXISTS identity_checks (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  check_type TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('pass','fail','inconclusive')),
  notes_enc TEXT,
  document_id TEXT,
  checked_by TEXT NOT NULL,
  checked_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_identity_client ON identity_checks(client_id);

CREATE TABLE IF NOT EXISTS loans (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL REFERENCES clients(id),
  principal_cents INTEGER NOT NULL CHECK (principal_cents > 0),
  interest_method TEXT NOT NULL CHECK (interest_method IN ('flat','simple_balance','declining')),
  rate_bps INTEGER NOT NULL CHECK (rate_bps >= 0),
  rate_period TEXT NOT NULL,
  frequency TEXT NOT NULL CHECK (frequency IN ('daily','weekly','biweekly','monthly')),
  term_periods INTEGER NOT NULL CHECK (term_periods > 0),
  start_date TEXT NOT NULL,
  first_due_date TEXT NOT NULL,
  fee_cents INTEGER NOT NULL DEFAULT 0,
  mora_daily_rate_bps INTEGER NOT NULL DEFAULT 0,
  mora_grace_days INTEGER NOT NULL DEFAULT 0,
  mora_cap_bps INTEGER NOT NULL DEFAULT 0,
  late_fee_cents INTEGER NOT NULL DEFAULT 0,
  total_interest_cents INTEGER NOT NULL,
  total_fee_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  collector_id TEXT,
  purpose_enc TEXT,
  notes_enc TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paid','defaulted','cancelled','written_off')),
  disbursement_date TEXT,
  disbursed_by TEXT,
  approved_by TEXT,
  approved_at TEXT,
  cancelled_by TEXT,
  cancelled_at TEXT,
  cancel_reason_enc TEXT,
  contract_hash TEXT,
  contract_generated_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_loans_client ON loans(client_id);
CREATE INDEX IF NOT EXISTS idx_loans_status ON loans(status);
CREATE INDEX IF NOT EXISTS idx_loans_collector ON loans(collector_id);

CREATE TABLE IF NOT EXISTS installments (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  principal_cents INTEGER NOT NULL,
  interest_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL DEFAULT 0,
  paid_principal_cents INTEGER NOT NULL DEFAULT 0,
  paid_interest_cents INTEGER NOT NULL DEFAULT 0,
  paid_fee_cents INTEGER NOT NULL DEFAULT 0,
  paid_mora_cents INTEGER NOT NULL DEFAULT 0,
  accrued_mora_cents INTEGER NOT NULL DEFAULT 0,
  mora_accrued_through TEXT,
  late_fee_applied INTEGER NOT NULL DEFAULT 0,
  UNIQUE (loan_id, number)
);
CREATE INDEX IF NOT EXISTS idx_installments_loan ON installments(loan_id);
CREATE INDEX IF NOT EXISTS idx_installments_due ON installments(due_date);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  loan_id TEXT NOT NULL REFERENCES loans(id),
  client_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  mora_cents INTEGER NOT NULL DEFAULT 0,
  interest_cents INTEGER NOT NULL DEFAULT 0,
  fee_cents INTEGER NOT NULL DEFAULT 0,
  principal_cents INTEGER NOT NULL DEFAULT 0,
  balance_before_cents INTEGER NOT NULL,
  balance_after_cents INTEGER NOT NULL,
  paid_at TEXT NOT NULL,
  paid_date TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('cash','transfer','card','other')),
  reference_enc TEXT,
  collector_id TEXT NOT NULL,
  route_id TEXT,
  lat REAL,
  lng REAL,
  signature_enc TEXT,
  note_enc TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','voided')),
  voided_by TEXT,
  voided_at TEXT,
  void_reason_enc TEXT,
  receipt_hash TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payments_loan ON payments(loan_id);
CREATE INDEX IF NOT EXISTS idx_payments_date ON payments(paid_date);
CREATE INDEX IF NOT EXISTS idx_payments_collector ON payments(collector_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  installment_id TEXT NOT NULL REFERENCES installments(id),
  installment_number INTEGER NOT NULL,
  mora_cents INTEGER NOT NULL DEFAULT 0,
  interest_cents INTEGER NOT NULL DEFAULT 0,
  fee_cents INTEGER NOT NULL DEFAULT 0,
  principal_cents INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_allocations_payment ON payment_allocations(payment_id);
CREATE INDEX IF NOT EXISTS idx_allocations_installment ON payment_allocations(installment_id);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  expense_date TEXT NOT NULL,
  category TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  description_enc TEXT NOT NULL,
  receipt_enc TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','voided')),
  voided_by TEXT,
  voided_at TEXT,
  void_reason_enc TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date);

CREATE TABLE IF NOT EXISTS cash_entries (
  id TEXT PRIMARY KEY,
  entry_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opening','contribution','withdrawal','disbursement','collection','expense','adjustment','reversal')),
  amount_cents INTEGER NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cash_date ON cash_entries(entry_date);
CREATE INDEX IF NOT EXISTS idx_cash_ref ON cash_entries(ref_type, ref_id);

CREATE TABLE IF NOT EXISTS routes (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  route_date TEXT NOT NULL,
  collector_id TEXT NOT NULL,
  name TEXT,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','completed','cancelled')),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  UNIQUE (route_date, collector_id)
);
CREATE INDEX IF NOT EXISTS idx_routes_date ON routes(route_date);
CREATE INDEX IF NOT EXISTS idx_routes_collector ON routes(collector_id);

CREATE TABLE IF NOT EXISTS route_stops (
  id TEXT PRIMARY KEY,
  route_id TEXT NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  loan_id TEXT,
  sort_order INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','partial','no_pay','rescheduled','skipped')),
  notes_enc TEXT,
  visited_at TEXT,
  lat REAL,
  lng REAL,
  collected_cents INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_stops_route ON route_stops(route_id);

CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  at TEXT NOT NULL,
  actor_id TEXT,
  actor_name TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  detail_json TEXT,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_at ON audit_log(at);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_log(action);
`;

export const REQUIRED_TABLES = [
  'meta',
  'settings',
  'counters',
  'users',
  'clients',
  'client_documents',
  'identity_checks',
  'loans',
  'installments',
  'payments',
  'payment_allocations',
  'expenses',
  'cash_entries',
  'routes',
  'route_stops',
  'audit_log',
] as const;
