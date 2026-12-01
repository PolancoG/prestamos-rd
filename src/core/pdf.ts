/**
 * Minimal, dependency-free PDF writer.
 *
 * Why hand-rolled: the app must work fully offline on a low-end Android
 * device, and every extra dependency is extra attack surface. The writer only
 * emits text, lines and rectangles with the standard Courier fonts, which is
 * enough for contracts and receipts and keeps the output deterministic.
 */

const A4 = { width: 595.28, height: 841.89 };
const THERMAL = { width: 226.77, height: 700 };

export interface PdfPageSize {
  width: number;
  height: number;
}

export interface PdfOptions {
  title: string;
  subject?: string;
  author?: string;
  pageSize?: PdfPageSize;
  margin?: number;
  footer?: string;
}

type Align = 'left' | 'right' | 'center';

const REPLACEMENTS: Record<string, string> = {
  '\u2014': '-',
  '\u2013': '-',
  '\u2018': "'",
  '\u2019': "'",
  '\u201c': '"',
  '\u201d': '"',
  '\u2026': '...',
  '\u2022': '-',
  '\u00a0': ' ',
  '\u20ac': '\u0080',
};

/** WinAnsi/Latin-1 safe text; unsupported glyphs become `?`. */
function latin1(text: string): string {
  let output = '';
  for (const char of text.normalize('NFC')) {
    const replaced = REPLACEMENTS[char] ?? char;
    for (const inner of replaced) {
      const code = inner.codePointAt(0) ?? 63;
      output += code <= 0xff ? inner : '?';
    }
  }
  return output;
}

function escapePdf(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function num(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

export class PdfBuilder {
  private pages: string[][] = [];
  private current: string[] = [];
  private cursorY: number;
  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private readonly margin: number;
  private readonly options: PdfOptions;

  constructor(options: PdfOptions) {
    this.options = options;
    const size = options.pageSize ?? A4;
    this.pageWidth = size.width;
    this.pageHeight = size.height;
    this.margin = options.margin ?? (size.width < 300 ? 12 : 48);
    this.cursorY = this.pageHeight - this.margin;
  }

  get width(): number {
    return this.pageWidth;
  }

  get contentWidth(): number {
    return this.pageWidth - this.margin * 2;
  }

  get y(): number {
    return this.cursorY;
  }

  get pageCount(): number {
    return this.pages.length + (this.current.length > 0 ? 1 : 0);
  }

  private write(command: string): void {
    this.current.push(command);
  }

  private flushPage(): void {
    if (this.options.footer) {
      const footer = latin1(this.options.footer);
      this.text(footer, { size: 8, align: 'center', y: 24, advance: false });
    }
    this.text(`Página ${this.pages.length + 1}`, {
      size: 8,
      align: 'right',
      y: 24,
      advance: false,
    });
    this.pages.push(this.current);
    this.current = [];
  }

  newPage(): void {
    if (this.current.length > 0) this.flushPage();
    this.cursorY = this.pageHeight - this.margin;
  }

  private ensure(space: number): void {
    if (this.cursorY - space < this.margin + 26) this.newPage();
  }

  measure(text: string, size: number): number {
    // Courier is monospaced at 0.6 em.
    return latin1(text).length * size * 0.6;
  }

  text(
    value: string,
    options: { size?: number; bold?: boolean; align?: Align; x?: number; y?: number; advance?: boolean } = {},
  ): void {
    const size = options.size ?? 10;
    const content = latin1(value);
    if (content.length === 0) return;
    if (options.y === undefined && options.advance !== false) this.ensure(size * 1.5);
    const textWidth = this.measure(value, size);
    let x = options.x ?? this.margin;
    if (options.align === 'right') x = this.pageWidth - this.margin - textWidth;
    else if (options.align === 'center') x = (this.pageWidth - textWidth) / 2;
    const y = options.y ?? this.cursorY - size;
    this.write(`BT /${options.bold ? 'F2' : 'F1'} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(y)} Tm (${escapePdf(content)}) Tj ET`);
    if (options.advance !== false && options.y === undefined) this.cursorY -= size * 1.45;
  }

  heading(value: string, size = 14): void {
    this.ensure(size * 2);
    this.text(value, { size, bold: true });
    this.cursorY -= 4;
  }

  paragraph(value: string, options: { size?: number; bold?: boolean; lineGap?: number } = {}): void {
    const size = options.size ?? 10;
    const maxWidth = this.contentWidth;
    const words = latin1(value).split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (this.measure(candidate, size) > maxWidth && line) {
        this.ensure(size * 1.5);
        this.text(line, { size, bold: options.bold });
        line = word;
      } else {
        line = candidate;
      }
    }
    if (line) {
      this.ensure(size * 1.5);
      this.text(line, { size, bold: options.bold });
    }
    this.cursorY -= options.lineGap ?? 4;
  }

  spacer(height = 8): void {
    this.cursorY -= height;
  }

  divider(): void {
    this.ensure(12);
    const y = this.cursorY - 2;
    this.write(`q 0.6 w ${num(this.margin)} ${num(y)} m ${num(this.pageWidth - this.margin)} ${num(y)} l S Q`);
    this.cursorY -= 10;
  }

  keyValue(label: string, value: string, options: { size?: number; bold?: boolean } = {}): void {
    const size = options.size ?? 10;
    this.ensure(size * 1.6);
    this.text(label, { size, bold: true, x: this.margin });
    this.text(value, { size, bold: options.bold, align: 'right' });
  }

  table(
    headers: readonly string[],
    rows: readonly (readonly string[])[],
    widths: readonly number[],
    options: { size?: number; align?: readonly Align[] } = {},
  ): void {
    const size = options.size ?? 9;
    const aligns = options.align ?? headers.map(() => 'left' as Align);
    const totalWidth = widths.reduce((acc, width) => acc + width, 0);
    const scale = this.contentWidth / totalWidth;
    const columnX: number[] = [];
    let x = this.margin;
    for (const width of widths) {
      columnX.push(x);
      x += width * scale;
    }

    const drawRow = (cells: readonly string[], bold: boolean, shade: boolean) => {
      this.ensure(size * 2);
      const rowHeight = size * 1.7;
      if (shade) {
        this.write(
          `q 0.9 g ${num(this.margin)} ${num(this.cursorY - rowHeight + size * 0.5)} ${num(this.contentWidth)} ${num(rowHeight)} re f Q`,
        );
      }
      cells.forEach((cell, index) => {
        const columnWidth = widths[index] * scale;
        const align = aligns[index];
        const cx =
          align === 'right'
            ? columnX[index] + columnWidth - this.measure(cell, size)
            : align === 'center'
              ? columnX[index] + (columnWidth - this.measure(cell, size)) / 2
              : columnX[index];
        this.text(cell, { size, bold, x: cx });
      });
      this.cursorY -= rowHeight;
    };

    drawRow(headers, true, true);
    this.write(`q 0.4 w ${num(this.margin)} ${num(this.cursorY + 2)} m ${num(this.pageWidth - this.margin)} ${num(this.cursorY + 2)} l S Q`);
    for (const row of rows) drawRow(row, false, false);
  }

  build(): Uint8Array {
    if (this.current.length > 0 || this.pages.length === 0) this.flushPage();

    const objects: string[] = [];
    const pageCount = this.pages.length;
    const kids: string[] = [];
    for (let index = 0; index < pageCount; index++) kids.push(`${5 + index * 2} 0 R`);

    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>`;
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>';
    objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>';

    for (let index = 0; index < pageCount; index++) {
      const pageObj = 5 + index * 2;
      const contentObj = pageObj + 1;
      const content = this.pages[index].join('\n');
      objects[pageObj] =
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(this.pageWidth)} ${num(this.pageHeight)}] ` +
        `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>`;
      objects[contentObj] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`;
    }

    const infoObj = 5 + pageCount * 2;
    objects[infoObj] =
      `<< /Title (${escapePdf(latin1(this.options.title))}) ` +
      (this.options.author ? `/Author (${escapePdf(latin1(this.options.author))}) ` : '') +
      (this.options.subject ? `/Subject (${escapePdf(latin1(this.options.subject))}) ` : '') +
      `/Producer (Prestamos RD) >>`;

    const maxObject = infoObj;
    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [];
    for (let index = 1; index <= maxObject; index++) {
      offsets[index] = pdf.length;
      pdf += `${index} 0 obj\n${objects[index]}\nendobj\n`;
    }
    const xrefOffset = pdf.length;
    pdf += `xref\n0 ${maxObject + 1}\n0000000000 65535 f \n`;
    for (let index = 1; index <= maxObject; index++) {
      pdf += `${String(offsets[index]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${maxObject + 1} /Root 1 0 R /Info ${infoObj} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

    const bytes = new Uint8Array(pdf.length);
    for (let index = 0; index < pdf.length; index++) bytes[index] = pdf.charCodeAt(index) & 0xff;
    return bytes;
  }
}

export const PDF_SIZES = { A4, THERMAL };
