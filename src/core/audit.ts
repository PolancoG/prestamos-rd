import { canonicalJson, sha256Hex } from './crypto';

/**
 * Tamper-evident audit log.
 *
 * Each row stores the hash of the previous row plus the canonical JSON of its
 * own content. Editing, deleting or reordering any row breaks the chain, which
 * `verifyAuditChain` detects and reports at the exact sequence number.
 */

export const GENESIS_HASH = 'GENESIS';

export interface AuditRecord {
  seq: number;
  at: string;
  actorId: string | null;
  actorName: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  detail: unknown;
  prevHash: string;
  hash: string;
}

export type AuditInput = Omit<AuditRecord, 'prevHash' | 'hash'>;

export async function computeAuditHash(prevHash: string, entry: AuditInput): Promise<string> {
  const payload = canonicalJson({
    seq: entry.seq,
    at: entry.at,
    actorId: entry.actorId,
    actorName: entry.actorName,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    detail: entry.detail ?? null,
  });
  return sha256Hex(`${prevHash}|${payload}`);
}

export interface AuditVerification {
  ok: boolean;
  checked: number;
  brokenAtSeq?: number;
  reason?: 'hash' | 'link' | 'order';
}

export async function verifyAuditChain(records: readonly AuditRecord[]): Promise<AuditVerification> {
  let previousHash = GENESIS_HASH;
  let previousSeq = 0;
  for (const record of records) {
    if (record.seq <= previousSeq) {
      return { ok: false, checked: records.length, brokenAtSeq: record.seq, reason: 'order' };
    }
    if (record.prevHash !== previousHash) {
      return { ok: false, checked: records.length, brokenAtSeq: record.seq, reason: 'link' };
    }
    const expected = await computeAuditHash(record.prevHash, record);
    if (expected !== record.hash) {
      return { ok: false, checked: records.length, brokenAtSeq: record.seq, reason: 'hash' };
    }
    previousHash = record.hash;
    previousSeq = record.seq;
  }
  return { ok: true, checked: records.length };
}
