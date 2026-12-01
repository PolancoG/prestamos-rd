import { describe, expect, it } from 'vitest';
import {
  buildReceiptEscPos,
  buildReceiptText,
  centerText,
  encodeCp850,
  EscPosBuilder,
  twoColumn,
  wrapText,
  type ReceiptModel,
} from '../src/core/escpos';

const model: ReceiptModel = {
  businessName: 'Préstamos del Este',
  businessRnc: '1-01-00000-1',
  businessAddress: 'Av. 27 de Febrero 100, Santo Domingo',
  businessPhone: '+18095551234',
  receiptNumber: 'REC-2026-000001',
  dateTime: '01/02/2026 10:30',
  clientName: 'José Núñez',
  clientDocument: '402-1234567-8',
  loanCode: 'PRE-2026-00001',
  collectorName: 'Ana Cobradora',
  paymentMethod: 'Efectivo',
  items: [
    { label: 'Mora', value: 'RD$500.00' },
    { label: 'Interés', value: 'RD$1,000.00' },
    { label: 'Capital', value: 'RD$10,000.00' },
  ],
  totalLabel: 'TOTAL',
  totalValue: 'RD$11,500.00',
  previousBalance: 'RD$50,000.00',
  newBalance: 'RD$38,500.00',
  footer: 'Gracias por su pago',
  qrPayload: 'REC-2026-000001|abc123',
  signatureLabel: 'Firma del cliente',
};

function countSequence(bytes: Uint8Array, sequence: number[]): number {
  let count = 0;
  for (let index = 0; index <= bytes.length - sequence.length; index++) {
    let matches = true;
    for (let offset = 0; offset < sequence.length; offset++) {
      if (bytes[index + offset] !== sequence[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) count += 1;
  }
  return count;
}

describe('CP850 encoding', () => {
  it('maps Spanish characters to CP850 bytes', () => {
    expect(Array.from(encodeCp850('áéíóúñÑ¿¡'))).toEqual([0xa0, 0x82, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa8, 0xad]);
    expect(Array.from(encodeCp850('RD$'))).toEqual([0x52, 0x44, 0x24]);
  });

  it('drops control characters so text cannot inject printer commands', () => {
    expect(Array.from(encodeCp850('\u001b@\u001dVB\u0000'))).toEqual([0x40, 0x56, 0x42]);
    expect(Array.from(encodeCp850('A\u0007B'))).toEqual([0x41, 0x42]);
  });

  it('normalizes typographic punctuation', () => {
    expect(Array.from(encodeCp850('“Hola” — 1'))).toEqual(
      Array.from('"Hola" - 1').map((char) => char.charCodeAt(0)),
    );
  });
});

describe('text layout', () => {
  it('wraps words without breaking them when possible', () => {
    expect(wrapText('uno dos tres cuatro', 8)).toEqual(['uno dos', 'tres', 'cuatro']);
    expect(wrapText('supercalifragilistico', 8)).toEqual(['supercal', 'ifragili', 'stico']);
    expect(wrapText('a\n\nb', 10)).toEqual(['a', '', 'b']);
  });

  it('centers and aligns two columns', () => {
    expect(centerText('Hola', 10)).toBe('   Hola');
    expect(twoColumn('Total', 'RD$1,000.00', 32)).toHaveLength(32);
    expect(twoColumn('Total', 'RD$1,000.00', 32).startsWith('Total')).toBe(true);
    expect(twoColumn('Total', 'RD$1,000.00', 32).endsWith('RD$1,000.00')).toBe(true);
  });
});

describe('receipt rendering', () => {
  it('renders the full receipt as plain text', () => {
    const text = buildReceiptText(model, 32);
    expect(text).toContain('PRÉSTAMOS DEL ESTE');
    expect(text).toContain('REC-2026-000001');
    expect(text).toContain('José Núñez');
    expect(text).toContain('TOTAL');
    expect(text).toContain('RD$11,500.00');
    expect(text).toContain('Gracias por su pago');
  });

  it('builds a valid ESC/POS document', () => {
    const bytes = buildReceiptEscPos(model, { width: 32, cut: true, openDrawer: true });
    expect(Array.from(bytes.slice(0, 2))).toEqual([0x1b, 0x40]);
    expect(countSequence(bytes, [0x1b, 0x61, 0x01])).toBeGreaterThan(0);
    expect(countSequence(bytes, [0x1d, 0x56, 0x42, 0x00])).toBe(1);
    expect(countSequence(bytes, [0x1d, 0x28, 0x6b])).toBeGreaterThan(0);
    expect(countSequence(bytes, [0x1b, 0x70, 0x00, 0x19, 0xfa])).toBe(1);
  });

  it('cannot be tricked into extra cuts by user supplied text', () => {
    const hostile: ReceiptModel = {
      ...model,
      clientName: 'Ana\u001dVB\u0000\u001b@',
      businessName: 'Negocio\u001dV\u0042\u0000',
      note: '\u001dVB\u0000',
    };
    const bytes = buildReceiptEscPos(hostile, { cut: true });
    expect(countSequence(bytes, [0x1d, 0x56, 0x42, 0x00])).toBe(1);
    expect(countSequence(bytes, [0x1b, 0x40])).toBe(1);
  });

  it('can omit the cut for continuous paper', () => {
    const bytes = buildReceiptEscPos(model, { cut: false });
    expect(countSequence(bytes, [0x1d, 0x56, 0x42, 0x00])).toBe(0);
  });

  it('supports QR and barcode primitives', () => {
    const builder = new EscPosBuilder();
    const bytes = builder.init().qr('hello').barcode('123456').build();
    expect(countSequence(bytes, [0x1d, 0x28, 0x6b])).toBeGreaterThan(0);
    expect(countSequence(bytes, [0x1d, 0x6b, 0x49])).toBe(1);
  });
});
