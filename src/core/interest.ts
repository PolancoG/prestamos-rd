import { allocateByWeights, assertCents, mulBps, type Cents } from './money';
import {
  FREQUENCY_PERIODS_PER_YEAR,
  assertISODate,
  isValidFrequency,
  scheduleDate,
  type Frequency,
  type ISODate,
} from './dates';

/**
 * Amortization engine.
 *
 * Three methods are supported, all with the rate expressed **per installment
 * period** (a "10% monthly" loan with monthly installments uses 1000 bps):
 *
 *  - `flat`            interest is charged on the original principal every
 *                      period (the most common micro-lending model in the DR).
 *  - `simple_balance`  equal principal payments, interest on the outstanding
 *                      principal of each period.
 *  - `declining`       French annuity: constant installment, interest on the
 *                      outstanding balance.
 *
 * Rounding contract:
 *  - every row is rounded half-up to the cent;
 *  - the sum of the principal column always equals the disbursed principal;
 *  - the final row absorbs any residual so totals are exact.
 */

export type InterestMethod = 'flat' | 'simple_balance' | 'declining';

export const INTEREST_METHOD_LABELS: Record<InterestMethod, string> = {
  flat: 'Interés fijo sobre capital',
  simple_balance: 'Interés sobre saldo insoluto',
  declining: 'Cuota fija (amortización francesa)',
};

export interface LoanTerms {
  principalCents: Cents;
  /** Rate per installment period, in basis points (1000 = 10%). */
  rateBps: number;
  ratePeriod: Frequency;
  method: InterestMethod;
  termPeriods: number;
  firstDueDate: ISODate;
  frequency: Frequency;
  /** Flat fee charged with every installment. */
  feeCents?: Cents;
}

export interface ScheduleRow {
  number: number;
  dueDate: ISODate;
  principalCents: Cents;
  interestCents: Cents;
  feeCents: Cents;
  totalCents: Cents;
  balanceAfterCents: Cents;
}

export interface Schedule {
  rows: ScheduleRow[];
  principalCents: Cents;
  totalInterestCents: Cents;
  totalFeeCents: Cents;
  totalCents: Cents;
  installmentCents: Cents;
  effectiveAnnualRatePercent: number;
}

export const MAX_TERM_PERIODS = 520;
export const MAX_RATE_BPS = 100_000;

export function validateLoanTerms(terms: LoanTerms): string[] {
  const errors: string[] = [];
  if (!Number.isSafeInteger(terms.principalCents) || terms.principalCents <= 0) {
    errors.push('El capital debe ser mayor que cero.');
  }
  if (!Number.isSafeInteger(terms.rateBps) || terms.rateBps < 0 || terms.rateBps > MAX_RATE_BPS) {
    errors.push('La tasa debe estar entre 0% y 1000% por período.');
  }
  if (!isValidFrequency(terms.frequency) || !isValidFrequency(terms.ratePeriod)) {
    errors.push('La frecuencia de pago no es válida.');
  }
  if (terms.ratePeriod !== terms.frequency) {
    errors.push('La tasa debe expresarse en el mismo período que las cuotas.');
  }
  if (!Number.isInteger(terms.termPeriods) || terms.termPeriods < 1 || terms.termPeriods > MAX_TERM_PERIODS) {
    errors.push(`El plazo debe estar entre 1 y ${MAX_TERM_PERIODS} cuotas.`);
  }
  try {
    assertISODate(terms.firstDueDate, 'primera fecha de pago');
  } catch {
    errors.push('La primera fecha de pago no es válida.');
  }
  const fee = terms.feeCents ?? 0;
  if (!Number.isSafeInteger(fee) || fee < 0) errors.push('La cuota adicional no es válida.');
  if (terms.method !== 'flat' && terms.method !== 'simple_balance' && terms.method !== 'declining') {
    errors.push('El método de interés no es válido.');
  }
  return errors;
}

function buildRows(
  terms: LoanTerms,
  principalParts: Cents[],
  interestParts: Cents[],
): ScheduleRow[] {
  const fee = terms.feeCents ?? 0;
  const rows: ScheduleRow[] = [];
  let balance = terms.principalCents;
  for (let index = 0; index < terms.termPeriods; index++) {
    const principalCents = principalParts[index];
    const interestCents = interestParts[index];
    balance -= principalCents;
    rows.push({
      number: index + 1,
      dueDate: scheduleDate(terms.firstDueDate, terms.frequency, index + 1),
      principalCents,
      interestCents,
      feeCents: fee,
      totalCents: principalCents + interestCents + fee,
      balanceAfterCents: balance,
    });
  }
  if (balance !== 0) {
    // Defensive: the schedule must always fully amortize the principal.
    const last = rows[rows.length - 1];
    last.principalCents += balance;
    last.totalCents = last.principalCents + last.interestCents + last.feeCents;
    last.balanceAfterCents = 0;
  }
  return rows;
}

export function buildSchedule(terms: LoanTerms): Schedule {
  const errors = validateLoanTerms(terms);
  if (errors.length > 0) throw new Error(errors.join(' '));

  const count = terms.termPeriods;
  const fee = terms.feeCents ?? 0;
  let rows: ScheduleRow[];

  if (terms.method === 'flat') {
    const totalInterest = mulBps(terms.principalCents, terms.rateBps * count);
    const principalParts = allocateByWeights(terms.principalCents, new Array(count).fill(1));
    const interestParts = allocateByWeights(totalInterest, new Array(count).fill(1));
    rows = buildRows(terms, principalParts, interestParts);
  } else if (terms.method === 'simple_balance') {
    const principalParts = allocateByWeights(terms.principalCents, new Array(count).fill(1));
    const interestParts: Cents[] = [];
    let balance = terms.principalCents;
    for (let index = 0; index < count; index++) {
      interestParts.push(mulBps(balance, terms.rateBps));
      balance -= principalParts[index];
    }
    rows = buildRows(terms, principalParts, interestParts);
  } else {
    rows = buildDecliningRows(terms);
  }

  const totalInterestCents = rows.reduce((acc, row) => acc + row.interestCents, 0);
  const totalFeeCents = rows.reduce((acc, row) => acc + row.feeCents, 0);
  const totalCents = rows.reduce((acc, row) => acc + row.totalCents, 0);
  const principalTotal = rows.reduce((acc, row) => acc + row.principalCents, 0);
  if (principalTotal !== terms.principalCents) {
    throw new Error('error interno: la amortización no cuadra con el capital');
  }

  const periodicRate = terms.rateBps / 10_000;
  const periodsPerYear = FREQUENCY_PERIODS_PER_YEAR[terms.frequency];
  const effectiveAnnualRatePercent =
    (Math.pow(1 + periodicRate, periodsPerYear) - 1) * 100;

  return {
    rows,
    principalCents: terms.principalCents,
    totalInterestCents,
    totalFeeCents,
    totalCents,
    installmentCents: Math.round(totalCents / count),
    effectiveAnnualRatePercent,
  };
}

function buildDecliningRows(terms: LoanTerms): ScheduleRow[] {
  const count = terms.termPeriods;
  const fee = terms.feeCents ?? 0;
  const rate = terms.rateBps / 10_000;
  const rows: ScheduleRow[] = [];

  if (rate === 0) {
    const principalParts = allocateByWeights(terms.principalCents, new Array(count).fill(1));
    return buildRows(terms, principalParts, new Array(count).fill(0));
  }

  // payment = P * i / (1 - (1+i)^-n), evaluated in log space to avoid
  // Infinity/NaN for extreme rates and long terms.
  const discount = Math.exp(-count * Math.log1p(rate));
  const payment = Math.round((terms.principalCents * rate) / (1 - discount));

  let balance = terms.principalCents;
  for (let index = 0; index < count; index++) {
    const isLast = index === count - 1;
    const interestCents = mulBps(balance, terms.rateBps);
    let principalCents: Cents;
    if (isLast) {
      principalCents = balance;
    } else {
      const proposed = payment - interestCents;
      principalCents = Math.max(0, Math.min(balance, proposed));
    }
    balance -= principalCents;
    rows.push({
      number: index + 1,
      dueDate: scheduleDate(terms.firstDueDate, terms.frequency, index + 1),
      principalCents,
      interestCents,
      feeCents: fee,
      totalCents: principalCents + interestCents + fee,
      balanceAfterCents: balance,
    });
  }
  if (balance !== 0) {
    const last = rows[rows.length - 1];
    last.principalCents += balance;
    last.totalCents = last.principalCents + last.interestCents + last.feeCents;
    last.balanceAfterCents = 0;
  }
  return rows;
}

/** Total amount that would be collected if every installment is paid on time. */
export function scheduleTotal(rows: readonly ScheduleRow[]): Cents {
  return rows.reduce((acc, row) => acc + row.totalCents, 0);
}

export function remainingPrincipal(rows: readonly ScheduleRow[]): Cents {
  return rows.reduce((acc, row) => acc + row.principalCents, 0);
}

/**
 * Quick quote used by the loan form before persisting anything. Uses the same
 * engine as the real schedule, so what the user sees is what gets stored.
 */
export interface LoanQuote {
  schedule: Schedule;
  installmentCents: Cents;
  totalInterestCents: Cents;
  totalCents: Cents;
  effectiveAnnualRatePercent: number;
}

export function quoteLoan(terms: LoanTerms): LoanQuote {
  const schedule = buildSchedule(terms);
  return {
    schedule,
    installmentCents: schedule.installmentCents,
    totalInterestCents: schedule.totalInterestCents,
    totalCents: schedule.totalCents,
    effectiveAnnualRatePercent: schedule.effectiveAnnualRatePercent,
  };
}

/** Principal still owed after a set of rows have been fully paid. */
export function principalOutstandingFromRows(rows: readonly ScheduleRow[]): Cents {
  const outstanding = rows.reduce((acc, row) => acc + row.balanceAfterCents, 0);
  assertCents(outstanding);
  return outstanding;
}
