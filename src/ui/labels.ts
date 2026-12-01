export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

export const CLIENT_STATUS_LABELS: Record<string, string> = {
  active: 'Activo',
  inactive: 'Inactivo',
  blocked: 'Bloqueado',
};

export const VERIFICATION_LABELS: Record<string, string> = {
  pending: 'Pendiente',
  verified: 'Verificado',
  rejected: 'Rechazado',
};

export const VERIFICATION_TONES: Record<string, Tone> = {
  pending: 'warning',
  verified: 'success',
  rejected: 'danger',
};

export const LOAN_STATUS_LABELS: Record<string, string> = {
  draft: 'Borrador',
  active: 'Activo',
  paid: 'Pagado',
  defaulted: 'En mora',
  cancelled: 'Cancelado',
  written_off: 'Castigado',
};

export const LOAN_STATUS_TONES: Record<string, Tone> = {
  draft: 'neutral',
  active: 'info',
  paid: 'success',
  defaulted: 'danger',
  cancelled: 'neutral',
  written_off: 'warning',
};

export const PAYMENT_STATUS_LABELS: Record<string, string> = {
  posted: 'Registrado',
  voided: 'Anulado',
};

export const ROUTE_STATUS_LABELS: Record<string, string> = {
  planned: 'Planificada',
  in_progress: 'En curso',
  completed: 'Completada',
  cancelled: 'Cancelada',
};

export const STOP_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente',
  paid: 'Pagado',
  partial: 'Parcial',
  no_pay: 'No pagó',
  rescheduled: 'Reprogramado',
  skipped: 'Omitido',
};

export const EXPENSE_STATUS_LABELS: Record<string, string> = {
  posted: 'Registrado',
  voided: 'Anulado',
};

export const CASH_KIND_LABELS: Record<string, string> = {
  opening: 'Saldo inicial',
  contribution: 'Aporte',
  withdrawal: 'Retiro',
  disbursement: 'Desembolso',
  collection: 'Cobro',
  expense: 'Gasto',
  adjustment: 'Ajuste',
  reversal: 'Reversión',
};

export const METHOD_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  card: 'Tarjeta',
  other: 'Otro',
};

export const FREQUENCY_LABELS: Record<string, string> = {
  daily: 'Diaria',
  weekly: 'Semanal',
  biweekly: 'Quincenal',
  monthly: 'Mensual',
};

export const FREQUENCY_PLURALS: Record<string, string> = {
  daily: 'diarias',
  weekly: 'semanales',
  biweekly: 'quincenales',
  monthly: 'mensuales',
};

export const INTEREST_METHOD_LABELS: Record<string, string> = {
  flat: 'Interés fijo',
  simple_balance: 'Saldo insoluto',
  declining: 'Cuota fija',
};

export function toneFor(record: Record<string, Tone>, key: string | null | undefined): Tone {
  return (key && record[key]) || 'neutral';
}

export function badgeFor(
  value: string,
  labels: Record<string, string>,
  tones?: Record<string, Tone>,
): { label: string; tone: Tone } {
  return { label: labels[value] ?? value, tone: tones?.[value] ?? 'neutral' };
}
