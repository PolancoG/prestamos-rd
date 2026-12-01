import { describe, expect, it } from 'vitest';
import {
  computeAuditHash,
  GENESIS_HASH,
  verifyAuditChain,
  type AuditInput,
  type AuditRecord,
} from '../src/core/audit';

async function buildChain(inputs: AuditInput[]): Promise<AuditRecord[]> {
  let previous = GENESIS_HASH;
  const records: AuditRecord[] = [];
  for (const input of inputs) {
    const hash = await computeAuditHash(previous, input);
    records.push({ ...input, prevHash: previous, hash });
    previous = hash;
  }
  return records;
}

const inputs: AuditInput[] = [
  { seq: 1, at: '2026-01-01T10:00:00.000Z', actorId: 'u1', actorName: 'Admin', action: 'client.create', entity: 'client', entityId: 'c1', detail: { name: 'José' } },
  { seq: 2, at: '2026-01-01T10:05:00.000Z', actorId: 'u1', actorName: 'Admin', action: 'loan.create', entity: 'loan', entityId: 'l1', detail: { amountCents: 100_000 } },
  { seq: 3, at: '2026-01-02T09:00:00.000Z', actorId: 'u2', actorName: 'Cobrador', action: 'payment.create', entity: 'payment', entityId: 'p1', detail: { amountCents: 11_500 } },
];

describe('audit hash chain', () => {
  it('verifies an intact chain', async () => {
    const records = await buildChain(inputs);
    const result = await verifyAuditChain(records);
    expect(result.ok).toBe(true);
    expect(result.checked).toBe(3);
  });

  it('detects edited rows', async () => {
    const records = await buildChain(inputs);
    records[1] = { ...records[1], detail: { amountCents: 999_999 } };
    const result = await verifyAuditChain(records);
    expect(result.ok).toBe(false);
    expect(result.brokenAtSeq).toBe(2);
    expect(result.reason).toBe('hash');
  });

  it('detects a broken link', async () => {
    const records = await buildChain(inputs);
    records[2] = { ...records[2], prevHash: 'deadbeef' };
    const result = await verifyAuditChain(records);
    expect(result.ok).toBe(false);
    expect(result.brokenAtSeq).toBe(3);
    expect(result.reason).toBe('link');
  });

  it('detects reordered rows', async () => {
    const records = await buildChain(inputs);
    const swapped = [records[0], records[2], records[1]];
    const result = await verifyAuditChain(swapped);
    expect(result.ok).toBe(false);
    expect(result.brokenAtSeq).toBe(3);
    expect(result.reason).toBe('link');
  });

  it('detects a deleted row in the middle', async () => {
    const records = await buildChain(inputs);
    const result = await verifyAuditChain([records[0], records[2]]);
    expect(result.ok).toBe(false);
    expect(result.brokenAtSeq).toBe(3);
    expect(result.reason).toBe('link');
  });

  it('handles an empty chain', async () => {
    expect((await verifyAuditChain([])).ok).toBe(true);
  });
});
