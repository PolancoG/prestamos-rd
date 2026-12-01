/**
 * ESC/POS printer support (58 mm / 80 mm thermal printers).
 *
 * The encoder is deliberately strict: user supplied text is converted to
 * CP850 and every control character is dropped, so a client name can never
 * inject printer commands (cut paper, open the cash drawer, etc.).
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

const CP850: Record<string, number> = {
  'Ç': 0x80, 'ü': 0x81, 'é': 0x82, 'â': 0x83, 'ä': 0x84, 'à': 0x85, 'å': 0x86, 'ç': 0x87,
  'ê': 0x88, 'ë': 0x89, 'è': 0x8a, 'ï': 0x8b, 'î': 0x8c, 'ì': 0x8d, 'Ä': 0x8e, 'Å': 0x8f,
  'É': 0x90, 'æ': 0x91, 'Æ': 0x92, 'ô': 0x93, 'ö': 0x94, 'ò': 0x95, 'û': 0x96, 'ù': 0x97,
  'ÿ': 0x98, 'Ö': 0x99, 'Ü': 0x9a, 'ø': 0x9b, '£': 0x9c, 'Ø': 0x9d, '×': 0x9e, 'ƒ': 0x9f,
  'á': 0xa0, 'í': 0xa1, 'ó': 0xa2, 'ú': 0xa3, 'ñ': 0xa4, 'Ñ': 0xa5, 'ª': 0xa6, 'º': 0xa7,
  '¿': 0xa8, '®': 0xa9, '¬': 0xaa, '½': 0xab, '¼': 0xac, '¡': 0xad, '«': 0xae, '»': 0xaf,
  'Á': 0xb5, 'Â': 0xb6, 'À': 0xb7, '©': 0xb8, '¢': 0xbd, '¥': 0xbe,
  'ã': 0xc6, 'Ã': 0xc7, '¤': 0xcf, 'ð': 0xd0, 'Ð': 0xd1, 'Ê': 0xd2, 'Ë': 0xd3, 'È': 0xd4,
  '€': 0xd5, 'Í': 0xd6, 'Î': 0xd7, 'Ï': 0xd8, '¦': 0xdd, 'Ì': 0xde,
  'Ó': 0xe0, 'ß': 0xe1, 'Ô': 0xe2, 'Ò': 0xe3, 'õ': 0xe4, 'Õ': 0xe5, 'µ': 0xe6, 'þ': 0xe7,
  'Þ': 0xe8, 'Ú': 0xe9, 'Û': 0xea, 'Ù': 0xeb, 'ý': 0xec, 'Ý': 0xed, '¯': 0xee, '´': 0xef,
  '±': 0xf1, '¾': 0xf3, '¶': 0xf4, '§': 0xf5, '÷': 0xf6, '¸': 0xf7, '°': 0xf8,
  '¨': 0xf9, '·': 0xfa, '¹': 0xfb, '³': 0xfc, '²': 0xfd,
};

const NORMALIZE_CHARS: Record<string, string> = {
  '\u2013': '-',
  '\u2014': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2026': '...',
  '\u00a0': ' ',
  '\u2022': '-',
};

export function encodeCp850(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const raw of text) {
    const char = NORMALIZE_CHARS[raw] ?? raw;
    for (const inner of char) {
      const code = inner.codePointAt(0) ?? 0;
      if (inner === '\n') bytes.push(LF);
      else if (inner === '\t') bytes.push(0x20, 0x20, 0x20, 0x20);
      else if (code < 0x20 || code === 0x7f) continue;
      else if (code <= 0x7e) bytes.push(code);
      else if (CP850[inner] !== undefined) bytes.push(CP850[inner]);
      else bytes.push(0x3f);
    }
  }
  return new Uint8Array(bytes);
}

export function wrapText(text: string, width: number): string[] {
  if (width < 8) throw new Error('ancho de impresora inválido');
  const output: string[] = [];
  for (const rawLine of text.split('\n')) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      output.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      if (word.length > width) {
        if (current) {
          output.push(current);
          current = '';
        }
        let rest = word;
        while (rest.length > width) {
          output.push(rest.slice(0, width));
          rest = rest.slice(width);
        }
        current = rest;
        continue;
      }
      if (!current) current = word;
      else if (current.length + 1 + word.length <= width) current += ` ${word}`;
      else {
        output.push(current);
        current = word;
      }
    }
    if (current) output.push(current);
  }
  return output;
}

export function centerText(text: string, width: number): string {
  const clean = text.slice(0, width);
  const left = Math.max(0, Math.floor((width - clean.length) / 2));
  return `${' '.repeat(left)}${clean}`;
}

export function twoColumn(left: string, right: string, width: number): string {
  const maxLeft = Math.max(0, width - right.length - 1);
  const safeLeft = left.length > maxLeft ? `${left.slice(0, Math.max(0, maxLeft - 1))}…` : left;
  const spaces = Math.max(1, width - safeLeft.length - right.length);
  return `${safeLeft}${' '.repeat(spaces)}${right}`;
}

export function divider(width: number, char = '-'): string {
  return char.repeat(Math.max(1, width));
}

export class EscPosBuilder {
  private chunks: number[] = [];

  raw(bytes: Uint8Array | number[]): this {
    this.chunks.push(...bytes);
    return this;
  }

  command(...bytes: number[]): this {
    this.chunks.push(...bytes);
    return this;
  }

  init(): this {
    return this.command(ESC, 0x40, ESC, 0x74, 0x02);
  }

  align(mode: 'left' | 'center' | 'right'): this {
    return this.command(ESC, 0x61, mode === 'left' ? 0 : mode === 'center' ? 1 : 2);
  }

  bold(on: boolean): this {
    return this.command(ESC, 0x45, on ? 1 : 0);
  }

  doubleSize(on: boolean): this {
    return this.command(GS, 0x21, on ? 0x11 : 0x00);
  }

  text(value: string): this {
    this.chunks.push(...encodeCp850(value));
    return this;
  }

  line(value = ''): this {
    this.text(value);
    this.chunks.push(LF);
    return this;
  }

  feed(lines = 1): this {
    for (let index = 0; index < lines; index++) this.chunks.push(LF);
    return this;
  }

  cut(): this {
    return this.command(GS, 0x56, 0x42, 0x00);
  }

  openDrawer(): this {
    return this.command(ESC, 0x70, 0x00, 0x19, 0xfa);
  }

  qr(payload: string, moduleSize = 6): this {
    const data = encodeCp850(payload);
    // Model 2
    this.command(GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00);
    // Module size
    this.command(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, moduleSize);
    // Error correction level M
    this.command(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31);
    // Store data
    const length = data.length + 3;
    this.command(GS, 0x28, 0x6b, length & 0xff, (length >> 8) & 0xff, 0x31, 0x50, 0x30);
    this.raw(data);
    // Print
    this.command(GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30);
    return this;
  }

  barcode(value: string, height = 60, width = 2): this {
    const data = encodeCp850(value);
    this.command(GS, 0x68, height);
    this.command(GS, 0x77, width);
    this.command(GS, 0x6b, 0x49, data.length);
    this.raw(data);
    return this;
  }

  build(): Uint8Array {
    return new Uint8Array(this.chunks);
  }
}

export interface ReceiptItem {
  label: string;
  value: string;
  bold?: boolean;
}

export interface ReceiptModel {
  businessName: string;
  businessRnc?: string;
  businessAddress?: string;
  businessPhone?: string;
  title?: string;
  receiptNumber: string;
  dateTime: string;
  clientName: string;
  clientDocument?: string;
  loanCode: string;
  collectorName: string;
  paymentMethod: string;
  items: ReceiptItem[];
  totalLabel: string;
  totalValue: string;
  previousBalance: string;
  newBalance: string;
  note?: string;
  footer?: string;
  qrPayload?: string;
  duplicate?: boolean;
  signatureLabel?: string;
}

export const RECEIPT_WIDTHS = { mm58: 32, mm80: 42 } as const;

export function buildReceiptText(model: ReceiptModel, width: number = RECEIPT_WIDTHS.mm58): string {
  const lines: string[] = [];
  const push = (line = '') => lines.push(line);

  push(centerText(model.businessName.toUpperCase(), width));
  if (model.businessRnc) push(centerText(`RNC: ${model.businessRnc}`, width));
  if (model.businessAddress) for (const line of wrapText(model.businessAddress, width)) push(centerText(line, width));
  if (model.businessPhone) push(centerText(`Tel. ${model.businessPhone}`, width));
  push(divider(width, '='));
  push(centerText(model.duplicate ? 'COPIA DE RECIBO' : model.title ?? 'RECIBO DE COBRO', width));
  push(twoColumn('No.', model.receiptNumber, width));
  push(twoColumn('Fecha', model.dateTime, width));
  push(twoColumn('Cliente', model.clientName, width));
  if (model.clientDocument) push(twoColumn('Documento', model.clientDocument, width));
  push(twoColumn('Préstamo', model.loanCode, width));
  push(twoColumn('Cobrador', model.collectorName, width));
  push(twoColumn('Forma de pago', model.paymentMethod, width));
  push(divider(width));
  for (const item of model.items) {
    push(twoColumn(item.label, item.value, width));
  }
  push(divider(width));
  push(twoColumn(model.totalLabel, model.totalValue, width));
  push(divider(width));
  push(twoColumn('Balance anterior', model.previousBalance, width));
  push(twoColumn('Nuevo balance', model.newBalance, width));
  if (model.note) {
    push('');
    for (const line of wrapText(`Nota: ${model.note}`, width)) push(line);
  }
  push('');
  push(divider(width, '.'));
  if (model.signatureLabel) {
    push('');
    push(centerText(model.signatureLabel, width));
    push(centerText('________________________', width));
  }
  if (model.qrPayload) {
    push('');
    push(centerText('[Verificación QR]', width));
  }
  if (model.footer) {
    push('');
    for (const line of wrapText(model.footer, width)) push(centerText(line, width));
  }
  return lines.join('\n');
}

export interface EscPosReceiptOptions {
  width?: number;
  cut?: boolean;
  openDrawer?: boolean;
  qrModuleSize?: number;
}

export function buildReceiptEscPos(model: ReceiptModel, options: EscPosReceiptOptions = {}): Uint8Array {
  const width: number = options.width ?? RECEIPT_WIDTHS.mm58;
  const builder = new EscPosBuilder();
  builder.init();
  builder.align('center');
  builder.bold(true).doubleSize(true).line(model.businessName.toUpperCase()).doubleSize(false).bold(false);
  if (model.businessRnc) builder.line(`RNC: ${model.businessRnc}`);
  if (model.businessAddress) for (const line of wrapText(model.businessAddress, width)) builder.line(line);
  if (model.businessPhone) builder.line(`Tel. ${model.businessPhone}`);
  builder.line(divider(width, '='));
  builder.bold(true).line(model.duplicate ? 'COPIA DE RECIBO' : model.title ?? 'RECIBO DE COBRO').bold(false);
  builder.align('left');
  builder.line(twoColumn('No.', model.receiptNumber, width));
  builder.line(twoColumn('Fecha', model.dateTime, width));
  builder.line(twoColumn('Cliente', model.clientName, width));
  if (model.clientDocument) builder.line(twoColumn('Documento', model.clientDocument, width));
  builder.line(twoColumn('Préstamo', model.loanCode, width));
  builder.line(twoColumn('Cobrador', model.collectorName, width));
  builder.line(twoColumn('Forma de pago', model.paymentMethod, width));
  builder.line(divider(width));
  for (const item of model.items) {
    if (item.bold) builder.bold(true);
    builder.line(twoColumn(item.label, item.value, width));
    if (item.bold) builder.bold(false);
  }
  builder.line(divider(width));
  builder.bold(true).doubleSize(true);
  builder.line(twoColumn(model.totalLabel, model.totalValue, width));
  builder.doubleSize(false).bold(false);
  builder.line(divider(width));
  builder.line(twoColumn('Balance anterior', model.previousBalance, width));
  builder.line(twoColumn('Nuevo balance', model.newBalance, width));
  if (model.note) {
    builder.line('');
    for (const line of wrapText(`Nota: ${model.note}`, width)) builder.line(line);
  }
  builder.line('');
  if (model.signatureLabel) {
    builder.line('');
    builder.align('center').line(model.signatureLabel);
    builder.line('________________________');
    builder.align('left');
  }
  if (model.qrPayload) {
    builder.align('center').qr(model.qrPayload, options.qrModuleSize ?? 6);
    builder.align('left');
  }
  if (model.footer) {
    builder.line('');
    builder.align('center');
    for (const line of wrapText(model.footer, width)) builder.line(line);
    builder.align('left');
  }
  builder.feed(3);
  if (options.openDrawer) builder.openDrawer();
  if (options.cut !== false) builder.cut();
  return builder.build();
}

export function bytesToBase64Bytes(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
