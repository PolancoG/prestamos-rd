/** Identifier and human readable code generators. */

export function newId(prefix: string): string {
  const cryptoObj = globalThis.crypto;
  const uuid =
    typeof cryptoObj?.randomUUID === 'function'
      ? cryptoObj.randomUUID()
      : Array.from(cryptoObj.getRandomValues(new Uint8Array(16)))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');
  return `${prefix}_${uuid}`;
}

export function newClientCode(sequence: number): string {
  return `CLI-${String(sequence).padStart(5, '0')}`;
}

export function newLoanCode(sequence: number, year: number): string {
  return `PRE-${year}-${String(sequence).padStart(5, '0')}`;
}

export function newReceiptNumber(sequence: number, year: number): string {
  return `REC-${year}-${String(sequence).padStart(6, '0')}`;
}

export function newContractNumber(loanCode: string): string {
  return `CTR-${loanCode}`;
}

export function newExpenseCode(sequence: number, year: number): string {
  return `GAS-${year}-${String(sequence).padStart(5, '0')}`;
}

export function newRouteCode(date: string, collectorShort: string): string {
  return `RUT-${date.replace(/-/g, '')}-${collectorShort.slice(0, 4).toUpperCase()}`;
}
