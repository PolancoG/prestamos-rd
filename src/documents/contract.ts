import { PdfBuilder, PDF_SIZES } from '../core/pdf';
import { formatMoney } from '../core/money';
import { formatDateEs, localDateOf } from '../core/dates';
import { INTEREST_METHOD_LABELS } from '../core/interest';
import type { LoanRecord } from '../services/loan-service';
import type { ClientRecord } from '../services/client-service';
import type { AppSettings } from '../services/settings';
import { newContractNumber } from '../core/ids';

export interface ContractInput {
  loan: LoanRecord;
  client: ClientRecord;
  settings: AppSettings;
  generatedAt: string;
  generatedByName: string;
}

export interface ContractOutput {
  bytes: Uint8Array;
  contractNumber: string;
}

const FREQUENCY_LABELS: Record<LoanRecord['frequency'], string> = {
  daily: 'Diaria',
  weekly: 'Semanal',
  biweekly: 'Quincenal',
  monthly: 'Mensual',
};

const METHOD_LABELS: Record<LoanRecord['interestMethod'], string> = {
  flat: 'Interés fijo sobre el capital original',
  simple_balance: 'Interés sobre el saldo insoluto',
  declining: 'Cuota fija con amortización francesa',
};

function clauseText(input: ContractInput): string[] {
  const { loan, client, settings } = input;
  const clauses = [
    `PRIMERA — OBJETO. El prestamista entrega al prestatario la suma de ${formatMoney(loan.principalCents)} (${loan.principalCents / 100} pesos dominicanos con 00/100), en calidad de préstamo de dinero, y el prestatario declara recibirla a su entera satisfacción.`,
    `SEGUNDA — INTERESES Y PAGOS. El préstamo devenga un interés del ${(loan.rateBps / 100).toFixed(2)}% ${FREQUENCY_LABELS[loan.frequency].toLowerCase()} conforme al método "${METHOD_LABELS[loan.interestMethod]}". El monto total a pagar es de ${formatMoney(loan.totalCents)} en ${loan.termPeriods} cuotas, con vencimiento la primera el ${formatDateEs(loan.firstDueDate)}.`,
    `TERCERA — MORA. El atraso en el pago de cualquier cuota genera una mora de ${(loan.moraDailyRateBps / 100).toFixed(2)}% diario sobre el saldo vencido, a partir del día siguiente al vencimiento${loan.moraGraceDays > 0 ? `, con un período de gracia de ${loan.moraGraceDays} día(s)` : ''}${loan.moraCapBps > 0 ? `, sin exceder el ${(loan.moraCapBps / 100).toFixed(2)}% del valor de la cuota` : ''}.`,
    'CUARTA — PAGOS ANTICIPADOS. El prestatario puede pagar total o parcialmente el saldo en cualquier momento. El pago se aplica primero a la mora, luego a los intereses, cargos y finalmente al capital, salvo pacto escrito en contrario.',
    'QUINTA — INCUMPLIMIENTO. El incumplimiento faculta al prestamista a declarar vencida la totalidad de la deuda, sin perjuicio de las acciones de cobro que correspondan conforme a la ley.',
    'SEXTA — PROTECCIÓN DE DATOS. El prestamista tratará los datos personales del prestatario únicamente para la administración del préstamo y su cobro, y no los divulgará a terceros sin autorización, salvo obligación legal.',
    `SÉPTIMA — ACEPTACIÓN. Ambas partes declaran haber leído y comprendido el presente contrato y lo firman de conformidad. ${client.fullName} autoriza el registro de su firma y ubicación al momento de cada pago como constancia de la operación.`,
    'OCTAVA — JURISDICCIÓN. Este contrato se rige por las leyes de la República Dominicana y cualquier controversia se someterá a los tribunales competentes del domicilio del prestamista.',
  ];
  if (settings.contractClauses.trim()) {
    clauses.push(settings.contractClauses.trim());
  }
  return clauses;
}

export function buildContractPdf(input: ContractInput): ContractOutput {
  const { loan, client, settings } = input;
  const contractNumber = newContractNumber(loan.code);
  const generatedDate = localDateOf(input.generatedAt);

  const pdf = new PdfBuilder({
    title: `Contrato de préstamo ${contractNumber}`,
    subject: `Préstamo ${loan.code}`,
    author: settings.businessName,
    pageSize: PDF_SIZES.A4,
    footer: `${settings.businessName} — ${contractNumber}`,
  });

  pdf.text(settings.businessName.toUpperCase(), { size: 15, bold: true, align: 'center' });
  if (settings.rnc) pdf.text(`RNC: ${settings.rnc}`, { size: 9, align: 'center' });
  if (settings.address) pdf.text(settings.address, { size: 9, align: 'center' });
  if (settings.phone) pdf.text(`Tel. ${settings.phone}`, { size: 9, align: 'center' });
  pdf.spacer(10);
  pdf.divider();
  pdf.text(`CONTRATO DE PRÉSTAMO N.º ${contractNumber}`, { size: 13, bold: true, align: 'center' });
  pdf.spacer(8);
  pdf.text(`Fecha de emisión: ${formatDateEs(generatedDate)}`, { size: 10, align: 'center' });
  pdf.spacer(12);

  pdf.heading('PARTES', 11);
  pdf.paragraph(
    `PRESTAMISTA: ${settings.businessName}${settings.rnc ? `, RNC ${settings.rnc}` : ''}, con domicilio en ${settings.address || 'la República Dominicana'}${settings.phone ? `, teléfono ${settings.phone}` : ''}.`,
  );
  pdf.paragraph(
    `PRESTATARIO: ${client.fullName}, documento ${client.docType === 'cedula' ? 'de identidad' : client.docType} N.º ${client.docNumber}, con domicilio en ${client.address}${client.phone ? `, teléfono ${client.phone}` : ''}.`,
  );
  pdf.spacer(6);

  pdf.heading('CONDICIONES DEL PRÉSTAMO', 11);
  pdf.keyValue('Código del préstamo', loan.code);
  pdf.keyValue('Capital prestado', formatMoney(loan.principalCents));
  pdf.keyValue('Tasa de interés', `${(loan.rateBps / 100).toFixed(2)}% ${FREQUENCY_LABELS[loan.frequency].toLowerCase()}`);
  pdf.keyValue('Método', METHOD_LABELS[loan.interestMethod]);
  pdf.keyValue('Plazo', `${loan.termPeriods} cuotas ${FREQUENCY_LABELS[loan.frequency].toLowerCase()}s`);
  pdf.keyValue('Primera cuota', formatDateEs(loan.firstDueDate));
  pdf.keyValue('Total de intereses', formatMoney(loan.totalInterestCents));
  if (loan.totalFeeCents > 0) pdf.keyValue('Cargos adicionales', formatMoney(loan.totalFeeCents));
  pdf.keyValue('Total a pagar', formatMoney(loan.totalCents), { bold: true });
  pdf.spacer(8);

  pdf.heading('TABLA DE AMORTIZACIÓN', 11);
  pdf.table(
    ['Cuota', 'Vence', 'Capital', 'Interés', 'Cargo', 'Total'],
    loan.installments.map((inst) => [
      String(inst.number),
      formatDateEs(inst.dueDate),
      formatMoney(inst.principalCents),
      formatMoney(inst.interestCents),
      formatMoney(inst.feeCents),
      formatMoney(inst.principalCents + inst.interestCents + inst.feeCents),
    ]),
    [8, 18, 22, 20, 16, 22],
    { size: 8, align: ['center', 'left', 'right', 'right', 'right', 'right'] },
  );
  pdf.spacer(10);

  pdf.heading('CLÁUSULAS', 11);
  for (const clause of clauseText(input)) pdf.paragraph(clause, { size: 9 });
  pdf.spacer(16);

  pdf.paragraph('En prueba de conformidad, se firma el presente contrato en dos ejemplares de igual tenor.', {
    size: 9,
  });
  pdf.spacer(26);
  const signatureY = pdf.y;
  pdf.text('_______________________________', { size: 10, x: 60, y: signatureY, advance: false });
  pdf.text('_______________________________', { size: 10, align: 'right', y: signatureY, advance: false });
  pdf.text('PRESTAMISTA', { size: 9, bold: true, x: 78, y: signatureY - 14, advance: false });
  pdf.text('PRESTATARIO', { size: 9, bold: true, align: 'right', y: signatureY - 14, advance: false });
  pdf.text(settings.businessName, { size: 8, x: 60, y: signatureY - 26, advance: false });
  pdf.text(client.fullName, { size: 8, align: 'right', y: signatureY - 26, advance: false });
  pdf.text(`Documento generado el ${formatDateEs(generatedDate)} por ${input.generatedByName}.`, {
    size: 7,
    align: 'center',
    y: 40,
    advance: false,
  });

  return { bytes: pdf.build(), contractNumber };
}

export { INTEREST_METHOD_LABELS };
