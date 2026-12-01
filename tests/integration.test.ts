import { describe, expect, it } from 'vitest';
import {
  ADMIN_PASSWORD,
  ADMIN_USERNAME,
  cedula,
  createTestApp,
  setupApp,
  SIGNATURE,
  validClient,
  type TestApp,
} from './helpers/app';
import { AuthError, ConflictError, LockedError, NotFoundError, SessionError, ValidationError } from '../src/core/errors';
import { ForbiddenError } from '../src/core/rbac';
import { SessionManager } from '../src/services/session';
import { verifyAudit } from '../src/services/audit-service';

const NEW_PASSWORD = 'Cobrador123!';

async function addUser(app: TestApp, username: string, role: 'collector' | 'cashier' | 'auditor' | 'supervisor') {
  return app.auth.createUser({
    username,
    displayName: `${username} prueba`,
    role,
    password: NEW_PASSWORD,
    mustChangePassword: false,
  });
}

async function verifiedClient(app: TestApp, overrides: Record<string, unknown> = {}) {
  const client = await app.clients.create(validClient(overrides));
  await app.clients.verifyIdentity(client.id, { result: 'pass' });
  return client;
}

function loanInput(clientId: string, overrides: Record<string, unknown> = {}) {
  return {
    clientId,
    principalCents: 1_000_000,
    rateBps: 1000,
    method: 'flat' as const,
    frequency: 'monthly' as const,
    termPeriods: 2,
    startDate: '2026-02-01',
    firstDueDate: '2026-02-01',
    moraDailyRateBps: 100,
    moraGraceDays: 0,
    moraCapBps: 0,
    lateFeeCents: 0,
    feeCents: 0,
    ...overrides,
  };
}

describe('setup and authentication', () => {
  it('creates the administrator and refuses to run setup twice', async () => {
    const app = await setupApp();
    expect(await app.auth.isSetUp()).toBe(true);
    expect(app.session.peek()?.role).toBe('admin');
    await expect(
      app.auth.setup({
        businessName: 'Otro',
        username: 'root',
        displayName: 'Root',
        password: 'OtraClave123!',
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await app.close();
  });

  it('rejects a weak administrator password', async () => {
    const app = await createTestApp();
    await expect(
      app.auth.setup({ businessName: 'X Negocio', username: 'admin', displayName: 'Admin', password: '123456' }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await app.auth.isSetUp()).toBe(false);
    await app.close();
  });

  it('does not reveal whether the user exists', async () => {
    const app = await setupApp();
    const unknown = await app.auth.login('nadie', 'Whatever123!').catch((error) => error);
    const wrong = await app.auth.login(ADMIN_USERNAME, 'Whatever123!').catch((error) => error);
    expect(unknown).toBeInstanceOf(AuthError);
    expect(wrong).toBeInstanceOf(AuthError);
    expect((unknown as AuthError).message).toBe((wrong as AuthError).message);
    await app.close();
  });

  it('locks the account after five failures and unlocks after the window', async () => {
    const app = await setupApp();
    for (let attempt = 1; attempt <= 4; attempt++) {
      await expect(app.auth.login(ADMIN_USERNAME, 'WrongPass123!')).rejects.toBeInstanceOf(AuthError);
    }
    await expect(app.auth.login(ADMIN_USERNAME, 'WrongPass123!')).rejects.toBeInstanceOf(LockedError);
    // Even the right password is refused while locked.
    await expect(app.auth.login(ADMIN_USERNAME, ADMIN_PASSWORD)).rejects.toBeInstanceOf(LockedError);
    app.setDate(2026, 2, 1, 10);
    const actor = await app.auth.login(ADMIN_USERNAME, ADMIN_PASSWORD);
    expect(actor.role).toBe('admin');
    await app.close();
  });

  it('expires idle sessions and clears them', () => {
    let clock = 0;
    const session = new SessionManager({ idleTimeoutMs: 1000, now: () => clock });
    session.start({ userId: 'u1', username: 'ana', displayName: 'Ana', role: 'admin' });
    clock = 500;
    expect(session.require().userId).toBe('u1');
    clock = 2000;
    expect(() => session.require()).toThrow(SessionError);
    expect(session.peek()).toBeNull();
  });
});

describe('clients', () => {
  it('encrypts documents, phones and addresses at rest', async () => {
    const app = await setupApp();
    const client = await verifiedClient(app);
    const raw = await app.driver.get<{
      doc_number_enc: string;
      doc_number_hash: string;
      phone_enc: string;
      address_enc: string;
    }>('SELECT doc_number_enc, doc_number_hash, phone_enc, address_enc FROM clients WHERE id = ?', [client.id]);
    expect(raw?.doc_number_enc).not.toContain('402');
    expect(raw?.doc_number_enc.startsWith('v1.')).toBe(true);
    expect(raw?.phone_enc).not.toContain('809');
    expect(raw?.address_enc).not.toContain('Duarte');
    expect(raw?.doc_number_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(client.docNumber).toBe(cedula('4021234567'));
    await app.close();
  });

  it('rejects a duplicate document and keeps names searchable', async () => {
    const app = await setupApp();
    await verifiedClient(app);
    await expect(app.clients.create(validClient({ firstName: 'Otro' }))).rejects.toBeInstanceOf(ConflictError);
    const found = await app.clients.findByDocument('cedula', cedula('4021234567'));
    expect(found?.firstName).toBe('José');
    await app.close();
  });

  it('stores hostile strings as inert text', async () => {
    const app = await setupApp();
    const hostile = "Robert'); DROP TABLE clients;--";
    const client = await app.clients.create(validClient({ firstName: hostile, docNumber: cedula('0011234567') }));
    expect(client.firstName).toBe(hostile);
    const list = await app.clients.list({ search: 'Robert' });
    expect(list.total).toBe(1);
    const table = await app.driver.get("SELECT name FROM sqlite_master WHERE name = 'clients'");
    expect(table).toBeTruthy();
    await app.close();
  });
});

describe('loan lifecycle', () => {
  it('quotes, disburses, collects mora and closes the loan with exact cash', async () => {
    const app = await setupApp();
    const client = await verifiedClient(app);
    await app.treasury.setOpeningBalance(10_000_000);

    const quote = await app.loans.quote(loanInput(client.id));
    expect(quote.totalInterestCents).toBe(200_000);
    expect(quote.totalCents).toBe(1_200_000);
    expect(quote.installmentCents).toBe(600_000);

    const loan = await app.loans.create(loanInput(client.id));
    expect(loan.status).toBe('draft');
    expect(loan.code).toBe('PRE-2026-00001');
    expect(loan.installments).toHaveLength(2);

    const active = await app.loans.disburse(loan.id);
    expect(active.status).toBe('active');
    expect((await app.treasury.position()).balanceCents).toBe(9_000_000);

    const first = await app.payments.register({
      loanId: loan.id,
      amountCents: 600_000,
      method: 'cash',
      signatureDataUrl: SIGNATURE,
    });
    expect(first.receiptNumber).toBe('REC-2026-000001');
    expect(first.moraCents).toBe(0);
    expect(first.interestCents).toBe(100_000);
    expect(first.principalCents).toBe(500_000);
    expect(first.balanceAfterCents).toBe(600_000);

    app.setDate(2026, 3, 3);
    const second = await app.payments.register({
      loanId: loan.id,
      amountCents: 612_000,
      method: 'transfer',
      reference: 'TRF-99',
      signatureDataUrl: SIGNATURE,
    });
    expect(second.receiptNumber).toBe('REC-2026-000002');
    expect(second.moraCents).toBe(12_000);
    expect(second.balanceAfterCents).toBe(0);

    const detail = await app.loans.get(loan.id);
    expect(detail.loan.status).toBe('paid');
    expect(detail.balanceCents).toBe(0);
    expect(detail.mora.moraOutstandingCents).toBe(0);

    const cash = await app.treasury.position();
    expect(cash.balanceCents).toBe(10_212_000);
    expect(cash.collectedCents).toBe(1_212_000);
    expect(cash.disbursedCents).toBe(1_000_000);

    const capital = await app.treasury.capital();
    expect(capital.capital.availableCashCents).toBe(10_212_000);
    expect(capital.capital.moneyOnStreetCents).toBe(0);
    expect(capital.capital.totalCapitalCents).toBe(10_212_000);

    const statement = await app.reports.incomeStatement('2026-02-01', '2026-03-31');
    expect(statement.statement.interestCents).toBe(200_000);
    expect(statement.statement.moraCents).toBe(12_000);
    expect(statement.statement.netIncomeCents).toBe(212_000);
    expect(statement.statement.paymentsCount).toBe(2);

    await app.close();
  });

  it('blocks disbursement without cash', async () => {
    const app = await setupApp();
    const client = await verifiedClient(app);
    const loan = await app.loans.create(loanInput(client.id));
    await expect(app.loans.disburse(loan.id)).rejects.toBeInstanceOf(ConflictError);
    const stillDraft = await app.loans.get(loan.id);
    expect(stillDraft.loan.status).toBe('draft');
    await app.close();
  });

  it('requires identity verification before lending', async () => {
    const app = await setupApp();
    const client = await app.clients.create(validClient());
    await expect(app.loans.create(loanInput(client.id))).rejects.toBeInstanceOf(ValidationError);
    await app.close();
  });

  it('rejects overpayment and applies idempotency keys', async () => {
    const app = await setupApp();
    const client = await verifiedClient(app);
    await app.treasury.setOpeningBalance(10_000_000);
    const loan = await app.loans.create(loanInput(client.id));
    await app.loans.disburse(loan.id);

    await expect(
      app.payments.register({
        loanId: loan.id,
        amountCents: 5_000_000,
        method: 'cash',
        signatureDataUrl: SIGNATURE,
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    const key = 'idem-001';
    const a = await app.payments.register({
      loanId: loan.id,
      amountCents: 600_000,
      method: 'cash',
      signatureDataUrl: SIGNATURE,
      idempotencyKey: key,
    });
    const b = await app.payments.register({
      loanId: loan.id,
      amountCents: 600_000,
      method: 'cash',
      signatureDataUrl: SIGNATURE,
      idempotencyKey: key,
    });
    expect(b.id).toBe(a.id);
    const count = await app.driver.get<{ n: number }>("SELECT COUNT(*) AS n FROM payments WHERE status = 'posted'");
    expect(count?.n).toBe(1);
    await app.close();
  });

  it('voids a payment and reverses cash and installments exactly', async () => {
    const app = await setupApp();
    const client = await verifiedClient(app);
    await app.treasury.setOpeningBalance(10_000_000);
    const loan = await app.loans.create(loanInput(client.id));
    await app.loans.disburse(loan.id);
    const payment = await app.payments.register({
      loanId: loan.id,
      amountCents: 600_000,
      method: 'cash',
      signatureDataUrl: SIGNATURE,
    });
    expect((await app.treasury.position()).balanceCents).toBe(9_600_000);

    await app.payments.void(payment.id, 'Cheque sin fondos');
    expect((await app.treasury.position()).balanceCents).toBe(9_000_000);

    const detail = await app.loans.get(loan.id);
    expect(detail.loan.status).toBe('active');
    expect(detail.loan.installments[0].paidPrincipalCents).toBe(0);
    expect(detail.loan.installments[0].paidInterestCents).toBe(0);
    expect(detail.balanceCents).toBe(1_200_000);

    const voided = await app.payments.get(payment.id);
    expect(voided.status).toBe('voided');
    expect(voided.voidReason).toBe('Cheque sin fondos');
    await expect(app.payments.void(payment.id, 'Otra vez')).rejects.toBeInstanceOf(ConflictError);
    await app.close();
  });
});

describe('authorization', () => {
  it('scopes collectors to their own clients and loans', async () => {
    const app = await setupApp();
    const collector1 = await addUser(app, 'cobrador1', 'collector');
    const collector2 = await addUser(app, 'cobrador2', 'collector');
    const client = await verifiedClient(app, { collectorId: collector1.id });
    await app.treasury.setOpeningBalance(10_000_000);
    await app.loans.create(loanInput(client.id, { collectorId: collector1.id }));

    await app.auth.login('cobrador2', NEW_PASSWORD);
    const list = await app.clients.list();
    expect(list.total).toBe(0);
    await expect(app.clients.get(client.id)).rejects.toBeInstanceOf(NotFoundError);
    const loans = await app.loans.list();
    expect(loans.total).toBe(0);

    await app.auth.login('cobrador1', NEW_PASSWORD);
    expect((await app.clients.list()).total).toBe(1);
    await expect(
      app.loans.create(loanInput(client.id)),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await app.close();
  });

  it('prevents a cashier from approving loans and an auditor from writing', async () => {
    const app = await setupApp();
    const collector = await addUser(app, 'cobrador3', 'collector');
    const client = await verifiedClient(app, { collectorId: collector.id });
    await app.treasury.setOpeningBalance(10_000_000);
    const loan = await app.loans.create(loanInput(client.id));

    await addUser(app, 'cajero1', 'cashier');
    await addUser(app, 'auditor1', 'auditor');
    await app.auth.login('cajero1', NEW_PASSWORD);
    await expect(app.loans.disburse(loan.id)).rejects.toBeInstanceOf(ForbiddenError);

    await app.auth.login('auditor1', NEW_PASSWORD);
    await expect(
      app.payments.register({
        loanId: loan.id,
        amountCents: 1000,
        method: 'cash',
        signatureDataUrl: SIGNATURE,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      app.clients.create(validClient({ docNumber: cedula('1234567890') })),
    ).rejects.toBeInstanceOf(ForbiddenError);
    const audit = await verifyAudit(app.driver, app.session.require());
    expect(audit.ok).toBe(true);
    await app.close();
  });

  it('requires a session for every operation', async () => {
    const app = await setupApp();
    app.session.clear();
    await expect(app.clients.list()).rejects.toBeInstanceOf(SessionError);
    await app.close();
  });
});

describe('audit trail', () => {
  it('chains every financial action and detects tampering', async () => {
    const app = await setupApp();
    const client = await verifiedClient(app);
    await app.treasury.setOpeningBalance(5_000_000);
    const loan = await app.loans.create(loanInput(client.id));
    await app.loans.disburse(loan.id);

    const ok = await verifyAudit(app.driver, app.session.require());
    expect(ok.ok).toBe(true);
    expect(ok.checked).toBeGreaterThan(3);

    await app.driver.run("UPDATE audit_log SET detail_json = '{\"amountCents\":999999999}' WHERE seq = 2");
    const broken = await verifyAudit(app.driver, app.session.require());
    expect(broken.ok).toBe(false);
    expect(broken.brokenAtSeq).toBe(2);
    expect(broken.reason).toBe('hash');
    await app.close();
  });
});

describe('expenses and routes', () => {
  it('records an expense, blocks overspending and reverses a void', async () => {
    const app = await setupApp();
    await app.treasury.setOpeningBalance(1_000_000);
    const expense = await app.expenses.create({
      expenseDate: '2026-02-01',
      category: 'transport',
      amountCents: 50_000,
      description: 'Gasolina del día',
    });
    expect(expense.code).toBe('GAS-2026-00001');
    expect((await app.treasury.position()).balanceCents).toBe(950_000);
    await expect(
      app.expenses.create({
        expenseDate: '2026-02-01',
        category: 'rent',
        amountCents: 2_000_000,
        description: 'Alquiler',
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    await app.expenses.void(expense.id, 'Registrado dos veces');
    expect((await app.treasury.position()).balanceCents).toBe(1_000_000);
    await app.close();
  });

  it('builds a route with the collector stops and records the visit', async () => {
    const app = await setupApp();
    const collector = await addUser(app, 'cobrador4', 'collector');
    const client = await verifiedClient(app, { collectorId: collector.id });
    await app.treasury.setOpeningBalance(10_000_000);
    const loan = await app.loans.create(loanInput(client.id, { collectorId: collector.id }));
    await app.loans.disburse(loan.id);

    app.setDate(2026, 2, 2);
    const route = await app.routes.create({ routeDate: '2026-02-02', collectorId: collector.id });
    expect(route.stops).toHaveLength(1);
    expect(route.stops[0].clientId).toBe(client.id);
    expect(route.stops[0].dueCents).toBe(600_000);
    expect(route.stops[0].overdueDays).toBe(1);

    await app.auth.login('cobrador4', NEW_PASSWORD);
    const ownRoute = await app.routes.todayForCollector();
    expect(ownRoute?.id).toBe(route.id);
    await app.routes.updateStop(route.stops[0].id, { status: 'no_pay', notes: 'No estaba' });
    const updated = await app.routes.get(route.id);
    expect(updated.stops[0].status).toBe('no_pay');
    expect(updated.stops[0].notes).toBe('No estaba');
    await app.close();
  });
});
