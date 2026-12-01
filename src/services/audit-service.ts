import { computeAuditHash, GENESIS_HASH, verifyAuditChain, type AuditInput, type AuditRecord } from '../core/audit';
import { newId } from '../core/ids';
import type { SqlDriver } from '../data/driver';
import type { SessionActor } from './session';
import type { Permission } from '../core/rbac';
import { assertPermission } from '../core/rbac';

export interface AuditEntryInput {
  actorId: string | null;
  actorName: string | null;
  at: string;
  action: string;
  entity: string;
  entityId: string | null;
  detail?: unknown;
}

/**
 * Appends one row to the tamper-evident chain.
 *
 * Must be called inside the same transaction as the change it describes, so a
 * committed business fact always has its audit row (and vice versa).
 */
export async function appendAuditEntry(driver: SqlDriver, entry: AuditEntryInput): Promise<string> {
  const last = await driver.get<{ seq: number; hash: string }>(
    'SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1',
  );
  const seq = (last?.seq ?? 0) + 1;
  const prevHash = last?.hash ?? GENESIS_HASH;
  const input: AuditInput = {
    seq,
    at: entry.at,
    actorId: entry.actorId,
    actorName: entry.actorName,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    detail: entry.detail ?? null,
  };
  const hash = await computeAuditHash(prevHash, input);
  const id = newId('aud');
  await driver.run(
    `INSERT INTO audit_log (seq, id, at, actor_id, actor_name, action, entity, entity_id, detail_json, prev_hash, hash)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    [
      seq,
      id,
      input.at,
      input.actorId,
      input.actorName,
      input.action,
      input.entity,
      input.entityId,
      input.detail === null ? null : JSON.stringify(input.detail),
      prevHash,
      hash,
    ],
  );
  return id;
}

interface AuditRow {
  seq: number;
  at: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  entity: string;
  entity_id: string | null;
  detail_json: string | null;
  prev_hash: string;
  hash: string;
}

function toRecord(row: AuditRow): AuditRecord {
  let detail: unknown = null;
  if (row.detail_json) {
    try {
      detail = JSON.parse(row.detail_json);
    } catch {
      detail = { unparseable: true };
    }
  }
  return {
    seq: row.seq,
    at: row.at,
    actorId: row.actor_id,
    actorName: row.actor_name,
    action: row.action,
    entity: row.entity,
    entityId: row.entity_id,
    detail,
    prevHash: row.prev_hash,
    hash: row.hash,
  };
}

export interface AuditQuery {
  from?: string;
  to?: string;
  action?: string;
  entity?: string;
  actorId?: string;
  limit?: number;
  offset?: number;
}

export async function listAudit(
  driver: SqlDriver,
  actor: SessionActor,
  query: AuditQuery = {},
): Promise<{ rows: AuditRecord[]; total: number }> {
  assertPermission(actor.role, 'audit.view' as Permission);
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (query.from) {
    where.push('at >= ?');
    params.push(`${query.from}T00:00:00.000Z`);
  }
  if (query.to) {
    where.push('at <= ?');
    params.push(`${query.to}T23:59:59.999Z`);
  }
  if (query.action) {
    where.push('action = ?');
    params.push(query.action);
  }
  if (query.entity) {
    where.push('entity = ?');
    params.push(query.entity);
  }
  if (query.actorId) {
    where.push('actor_id = ?');
    params.push(query.actorId);
  }
  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const total = await driver.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log ${clause}`, params);
  const limit = Math.min(Math.max(query.limit ?? 100, 1), 500);
  const offset = Math.max(query.offset ?? 0, 0);
  const rows = await driver.all<AuditRow>(
    `SELECT * FROM audit_log ${clause} ORDER BY seq DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset],
  );
  return { rows: rows.map(toRecord), total: total?.n ?? 0 };
}

/** Verifies the whole chain (or a range) and reports the first broken row. */
export async function verifyAudit(
  driver: SqlDriver,
  actor: SessionActor,
  options: { fromSeq?: number; toSeq?: number } = {},
) {
  assertPermission(actor.role, 'audit.view');
  const params: number[] = [];
  const where: string[] = [];
  if (options.fromSeq != null) {
    where.push('seq >= ?');
    params.push(options.fromSeq);
  }
  if (options.toSeq != null) {
    where.push('seq <= ?');
    params.push(options.toSeq);
  }
  const rows = await driver.all<AuditRow>(
    `SELECT * FROM audit_log ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY seq ASC`,
    params,
  );
  return verifyAuditChain(rows.map(toRecord));
}
