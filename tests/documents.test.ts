import { describe, expect, it } from 'vitest';
import { PdfBuilder, PDF_SIZES } from '../src/core/pdf';
import { setupApp, validClient, cedula, SIGNATURE } from './helpers/app';

function asText(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return text;
}

function loanInput(clientId: string, overrides: Record<string, unknown> = {}) {
  return {
    clientId,
    principalCents: 1_000_000,
    rateBps: 1000,
    method: 'flat' as const,
    frequency: 'monthly' as const,
    termPeriods: 3,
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

describe('PDF engine', () => {
  it('produces a structurally valid PDF', () => {
    const pdf = new PdfBuilder({ title: 'Prueba', pageSize: PDF_SIZES.A4 });
    pdf.heading('Hola mundo');
    pdf.paragraph('Texto de prueba con acentos: José Núñez, 1,234.56.');
    const bytes = pdf.build();
    const text = asText(bytes);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('/Type /Catalog');
    expect(text).toContain('xref');
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('Jos');
  });

  it('paginates long content and keeps every page linked', () => {
    const pdf = new PdfBuilder({ title: 'Largo' });
    for (let index = 0; index < 300; index++) pdf.text(`Línea ${index + 1} de contenido`);
    const text = asText(pdf.build());
    expect(pdf.pageCount).toBeGreaterThan(1);
    expect(text).toContain(`/Count ${pdf.pageCount}`);
    expect(text).toContain('Página 1');
  });

  it('escapes parentheses and backslashes so the stream stays valid', () => {
    const pdf = new PdfBuilder({ title: 'Escape' });
    pdf.text('Precio (RD$) \\ total');
    const text = asText(pdf.build());
    expect(text).toContain('Precio \\(RD$\\) \\\\ total');
  });
});

describe('contract document', () => {
  it('generates the contract, stores its hash and includes the schedule', async () => {
    const app = await setupApp();
    const client = await app.clients.create(validClient());
    await app.clients.verifyIdentity(client.id, { result: 'pass' });
    await app.treasury.setOpeningBalance(10_000_000);
    const loan = await app.loans.create(loanInput(client.id));
    await app.loans.disburse(loan.id);

    const contract = await app.documentService.contract(loan.id);
    const text = asText(contract.bytes);
    expect(text.startsWith('%PDF')).toBe(true);
    expect(text).toContain('CONTRATO DE PR');
    expect(text).toContain('TABLA DE AMORTIZACI');
    expect(text).toContain(loan.code);
    expect(text).toContain('PRESTAMISTA');
    expect(contract.contractNumber).toBe(`CTR-${loan.code}`);
    expect(contract.hash).toMatch(/^[0-9a-f]{64}$/);

    const stored = await app.driver.get<{ contract_hash: string }>('SELECT contract_hash FROM loans WHERE id = ?', [
      loan.id,
    ]);
    expect(stored?.contract_hash).toBe(contract.hash);
    await app.close();
  });

  it('refuses to generate a contract for another collector loan', async () => {
    const app = await setupApp();
    const collector1 = await app.auth.createUser({
      username: 'cob1',
      displayName: 'Cobrador Uno',
      role: 'collector',
      password: 'Cobrador123!',
      mustChangePassword: false,
    });
    const collector2 = await app.auth.createUser({
      username: 'cob2',
      displayName: 'Cobrador Dos',
      role: 'collector',
      password: 'Cobrador123!',
      mustChangePassword: false,
    });
    const client = await app.clients.create(validClient({ collectorId: collector1.id }));
    await app.clients.verifyIdentity(client.id, { result: 'pass' });
    await app.treasury.setOpeningBalance(10_000_000);
    const loan = await app.loans.create(loanInput(client.id, { collectorId: collector1.id }));
    await app.auth.login('cob2', 'Cobrador123!');
    await expect(app.documentService.contract(loan.id)).rejects.toThrow();
    void collector2;
    await app.close();
  });
});

describe('receipt document', () => {
  it('builds a printable receipt and an ESC/POS payload', async () => {
    const app = await setupApp();
    const client = await app.clients.create(validClient({ docNumber: cedula('0011234567') }));
    await app.clients.verifyIdentity(client.id, { result: 'pass' });
    await app.treasury.setOpeningBalance(10_000_000);
    const loan = await app.loans.create(loanInput(client.id));
    await app.loans.disburse(loan.id);
    const payment = await app.payments.register({
      loanId: loan.id,
      amountCents: 400_000,
      method: 'cash',
      signatureDataUrl: SIGNATURE,
    });

    const receipt = await app.documentService.receipt(payment.id);
    const text = asText(receipt.bytes);
    expect(text.startsWith('%PDF')).toBe(true);
    expect(text).toContain('RECIBO DE COBRO');
    expect(text).toContain('TOTAL PAGADO');
    expect(text).toContain(payment.receiptNumber);
    expect(receipt.text).toContain(payment.receiptNumber);
    expect(Array.from(receipt.escpos.slice(0, 2))).toEqual([0x1b, 0x40]);
    await app.close();
  });
});
