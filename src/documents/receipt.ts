import { PdfBuilder, PDF_SIZES } from '../core/pdf';
import { formatMoney } from '../core/money';
import { formatDateEs } from '../core/dates';
import type { ReceiptModel } from '../core/escpos';
import type { PaymentRecord } from '../services/payment-service';
import type { AppSettings } from '../services/settings';

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  card: 'Tarjeta',
  other: 'Otro',
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Local date and time of a payment timestamp, in the device's calendar. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function buildReceiptModel(payment: PaymentRecord, settings: AppSettings, clientDocument?: string): ReceiptModel {
  const items = [] as ReceiptModel['items'];
  if (payment.moraCents > 0) items.push({ label: 'Mora', value: formatMoney(payment.moraCents) });
  if (payment.interestCents > 0) items.push({ label: 'Interés', value: formatMoney(payment.interestCents) });
  if (payment.feeCents > 0) items.push({ label: 'Cargo', value: formatMoney(payment.feeCents) });
  items.push({ label: 'Capital', value: formatMoney(payment.principalCents) });

  return {
    businessName: settings.businessName,
    businessRnc: settings.rnc,
    businessAddress: settings.address,
    businessPhone: settings.phone,
    title: payment.status === 'voided' ? 'RECIBO ANULADO' : 'RECIBO DE COBRO',
    receiptNumber: payment.receiptNumber,
    dateTime: formatDateTime(payment.paidAt),
    clientName: payment.clientName,
    clientDocument,
    loanCode: payment.loanCode,
    collectorName: payment.collectorName,
    paymentMethod: PAYMENT_METHOD_LABELS[payment.method] ?? payment.method,
    items,
    totalLabel: 'TOTAL PAGADO',
    totalValue: formatMoney(payment.amountCents),
    previousBalance: formatMoney(payment.balanceBeforeCents),
    newBalance: formatMoney(payment.balanceAfterCents),
    note: payment.note || undefined,
    footer: settings.receiptFooter || 'Gracias por su pago.',
    qrPayload: `${payment.receiptNumber}|${payment.receiptHash.slice(0, 16)}`,
    signatureLabel: 'Firma del cliente',
  };
}

export function buildReceiptPdf(model: ReceiptModel): Uint8Array {
  const pdf = new PdfBuilder({
    title: `Recibo ${model.receiptNumber}`,
    subject: model.loanCode,
    author: model.businessName,
    pageSize: PDF_SIZES.THERMAL,
    margin: 14,
  });

  pdf.text(model.businessName.toUpperCase(), { size: 11, bold: true, align: 'center' });
  if (model.businessRnc) pdf.text(`RNC: ${model.businessRnc}`, { size: 8, align: 'center' });
  if (model.businessAddress) pdf.text(model.businessAddress, { size: 7, align: 'center' });
  if (model.businessPhone) pdf.text(`Tel. ${model.businessPhone}`, { size: 7, align: 'center' });
  pdf.spacer(4);
  pdf.divider();
  pdf.text(model.title ?? 'RECIBO DE COBRO', { size: 10, bold: true, align: 'center' });
  pdf.spacer(4);

  pdf.keyValue('No.', model.receiptNumber, { size: 8 });
  pdf.keyValue('Fecha', model.dateTime, { size: 8 });
  pdf.keyValue('Cliente', model.clientName, { size: 8 });
  if (model.clientDocument) pdf.keyValue('Documento', model.clientDocument, { size: 8 });
  pdf.keyValue('Préstamo', model.loanCode, { size: 8 });
  pdf.keyValue('Cobrador', model.collectorName, { size: 8 });
  pdf.keyValue('Forma de pago', model.paymentMethod, { size: 8 });
  pdf.divider();

  for (const item of model.items) {
    pdf.keyValue(item.label, item.value, { size: 9, bold: item.bold });
  }
  pdf.divider();
  pdf.keyValue(model.totalLabel, model.totalValue, { size: 11, bold: true });
  pdf.divider();
  pdf.keyValue('Balance anterior', model.previousBalance, { size: 8 });
  pdf.keyValue('Nuevo balance', model.newBalance, { size: 8 });
  pdf.spacer(6);

  if (model.note) pdf.paragraph(`Nota: ${model.note}`, { size: 8 });
  if (model.signatureLabel) {
    pdf.spacer(18);
    pdf.text(model.signatureLabel, { size: 8, align: 'center' });
    pdf.text('________________________', { size: 8, align: 'center' });
  }
  pdf.spacer(6);
  pdf.text('Verificación', { size: 7, align: 'center' });
  pdf.text(model.qrPayload ?? '', { size: 6, align: 'center' });
  pdf.spacer(4);
  if (model.footer) pdf.text(model.footer, { size: 7, align: 'center' });

  return pdf.build();
}

export { formatDateEs };
