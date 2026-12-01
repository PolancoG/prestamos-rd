import { describe, expect, it } from 'vitest';
import { setupApp, SIGNATURE, validClient, type TestApp } from './helpers/app';

/**
 * Service level regressions found while driving the real UI:
 *  - the dashboard must label recent collections with their payment method,
 *  - the payments CSV must carry the human receipt number, not the row id.
 */

async function seedLoanWithPayment(app: TestApp, method: 'cash' | 'transfer' = 'cash') {
  const client = await app.clients.create(validClient());
  await app.clients.verifyIdentity(client.id, { result: 'pass' });
  await app.treasury.setOpeningBalance(10_000_000);

  const loan = await app.loans.create({
    clientId: client.id,
    principalCents: 1_000_000,
    rateBps: 1000,
    method: 'flat',
    frequency: 'monthly',
    termPeriods: 2,
    startDate: '2026-02-01',
    firstDueDate: '2026-02-01',
    moraDailyRateBps: 100,
    moraGraceDays: 0,
    moraCapBps: 0,
    lateFeeCents: 0,
    feeCents: 0,
  });
  await app.loans.disburse(loan.id);
  const payment = await app.payments.register({
    loanId: loan.id,
    amountCents: 600_000,
    method,
    signatureDataUrl: SIGNATURE,
  });
  return { loan, payment };
}

describe('dashboard', () => {
  it('labels recent collections with the method that was paid', async () => {
    const app = await setupApp();
    const { payment } = await seedLoanWithPayment(app, 'transfer');

    const dashboard = await app.reports.dashboard();
    expect(dashboard.recentPayments).toHaveLength(1);
    const recent = dashboard.recentPayments[0];
    expect(recent.id).toBe(payment.id);
    expect(recent.receiptNumber).toBe('REC-2026-000001');
    expect(recent.method).toBe('transfer');
    expect(recent.amountCents).toBe(600_000);

    await app.close();
  });
});

describe('payments CSV', () => {
  it('exports the receipt number and keeps the UTF-8 BOM', async () => {
    const app = await setupApp();
    await seedLoanWithPayment(app);

    const csv = await app.reports.exportCsv('payments', '2026-02-01', '2026-02-01');
    expect(csv.filename).toBe('cobros_2026-02-01_2026-02-01.csv');
    expect(csv.content.startsWith('\uFEFF')).toBe(true);
    expect(csv.content).toContain('REC-2026-000001');
    // Internal primary keys are useless to the accountant and leak row ids.
    expect(csv.content).not.toContain('pay_');
    expect(csv.content).toContain('2026-02-01');

    await app.close();
  });
});
