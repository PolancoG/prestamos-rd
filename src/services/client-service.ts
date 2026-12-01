import { ConflictError, NotFoundError, ValidationError } from '../core/errors';
import { newClientCode, newId } from '../core/ids';
import { canAccessOwnedResource, hasGlobalScope } from '../core/rbac';
import {
  clientInputSchema,
  formatCedula,
  normalizeDocument,
  validateOrThrow,
  type ClientInput,
  type ReferenceInput,
} from '../core/validation';
import { nextCounter } from '../data/driver';import { BaseService, type ServiceDeps } from './base';

export type ClientStatus = 'active' | 'inactive' | 'blocked';
export type IdVerificationStatus = 'pending' | 'verified' | 'rejected';

interface ClientRow {
  id: string;
  code: string;
  first_name: string;
  last_name: string;
  doc_type: 'cedula' | 'passport' | 'rnc' | 'other';
  doc_number_enc: string;
  doc_number_hash: string;
  phone_enc: string;
  phone_hash: string;
  phone_alt_enc: string | null;
  email_enc: string | null;
  address_enc: string;
  sector_enc: string | null;
  lat: number | null;
  lng: number | null;
  birth_date: string | null;
  occupation_enc: string | null;
  monthly_income_cents: number | null;
  references_enc: string | null;
  notes_enc: string | null;
  collector_id: string | null;
  status: ClientStatus;
  id_verification_status: IdVerificationStatus;
  id_verified_by: string | null;
  id_verified_at: string | null;
  created_at: string;
  updated_at: string;
  created_by: string;
}

export interface ClientRecord {
  id: string;
  code: string;
  firstName: string;
  lastName: string;
  fullName: string;
  docType: ClientRow['doc_type'];
  docNumber: string;
  phone: string;
  phoneAlt: string | null;
  email: string | null;
  address: string;
  sector: string | null;
  lat: number | null;
  lng: number | null;
  birthDate: string | null;
  occupation: string | null;
  monthlyIncomeCents: number | null;
  references: ReferenceInput[];
  notes: string | null;
  collectorId: string | null;
  status: ClientStatus;
  idVerificationStatus: IdVerificationStatus;
  idVerifiedBy: string | null;
  idVerifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface ClientQuery {
  search?: string;
  status?: ClientStatus;
  collectorId?: string;
  idVerificationStatus?: IdVerificationStatus;
  limit?: number;
  offset?: number;
}

export interface IdentityCheckInput {
  result: 'pass' | 'fail' | 'inconclusive';
  checkType?: 'document_review' | 'selfie_match' | 'address_visit' | 'phone_call' | 'other';
  notes?: string;
  documentId?: string | null;
}

export interface IdentityCheckRecord {
  id: string;
  clientId: string;
  checkType: string;
  result: 'pass' | 'fail' | 'inconclusive';
  notes: string | null;
  documentId: string | null;
  checkedBy: string;
  checkedAt: string;
}

/** Escapes LIKE wildcards so a search term is data, not a pattern. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export class ClientService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  private async toRecord(row: ClientRow): Promise<ClientRecord> {
    const [docNumber, phone, phoneAlt, email, address, sector, occupation, notes, references] = await Promise.all([
      this.cipher.decrypt(row.doc_number_enc),
      this.cipher.decrypt(row.phone_enc),
      this.cipher.decryptOptional(row.phone_alt_enc),
      this.cipher.decryptOptional(row.email_enc),
      this.cipher.decrypt(row.address_enc),
      this.cipher.decryptOptional(row.sector_enc),
      this.cipher.decryptOptional(row.occupation_enc),
      this.cipher.decryptOptional(row.notes_enc),
      this.cipher.decryptJson<ReferenceInput[]>(row.references_enc, []),
    ]);
    const docNumberDisplay = row.doc_type === 'cedula' ? formatCedula(docNumber) : docNumber;
    return {
      id: row.id,
      code: row.code,
      firstName: row.first_name,
      lastName: row.last_name,
      fullName: `${row.first_name} ${row.last_name}`.trim(),
      docType: row.doc_type,
      docNumber: docNumberDisplay,
      phone,
      phoneAlt,
      email,
      address,
      sector,
      lat: row.lat,
      lng: row.lng,
      birthDate: row.birth_date,
      occupation,
      monthlyIncomeCents: row.monthly_income_cents,
      references: Array.isArray(references) ? references : [],
      notes,
      collectorId: row.collector_id,
      status: row.status,
      idVerificationStatus: row.id_verification_status,
      idVerifiedBy: row.id_verified_by,
      idVerifiedAt: row.id_verified_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      createdBy: row.created_by,
    };
  }

  private assertAccess(row: ClientRow): void {
    const actor = this.actor();
    if (!canAccessOwnedResource(actor.role, actor.userId, row.collector_id)) {
      // Same message as "not found": a collector must not learn that a client
      // exists just because the id was guessed.
      throw new NotFoundError('El cliente');
    }
  }

  private async resolveCollector(collectorId: string | null | undefined): Promise<string | null> {
    const actor = this.actor();
    if (!hasGlobalScope(actor.role)) return actor.userId;
    if (!collectorId) return null;
    const user = await this.driver.get<{ id: string; role: string; active: number }>(
      'SELECT id, role, active FROM users WHERE id = ?',
      [collectorId],
    );
    if (!user || user.role !== 'collector' || user.active !== 1) {
      throw new ValidationError('El cobrador seleccionado no es válido.');
    }
    return user.id;
  }

  async create(input: ClientInput): Promise<ClientRecord> {
    const actor = this.actor('clients.create');
    const data = validateOrThrow(clientInputSchema, input, 'Cliente');
    const document = normalizeDocument(data.docType, data.docNumber);
    const docHash = await this.cipher.hash(document);
    const collectorId = await this.resolveCollector(data.collectorId);

    const duplicate = await this.driver.get<{ id: string }>('SELECT id FROM clients WHERE doc_number_hash = ?', [docHash]);
    if (duplicate) throw new ConflictError('Ya existe un cliente registrado con ese documento.');

    const now = this.nowIso();
    const id = newId('cli');
    const [docEnc, phoneEnc, phoneHash, phoneAltEnc, emailEnc, addressEnc, sectorEnc, occupationEnc, refsEnc, notesEnc] =
      await Promise.all([
        this.cipher.encrypt(document),
        this.cipher.encrypt(data.phone),
        this.cipher.hash(data.phone),
        this.cipher.encryptOptional(data.phoneAlt),
        this.cipher.encryptOptional(data.email),
        this.cipher.encrypt(data.address),
        this.cipher.encryptOptional(data.sector),
        this.cipher.encryptOptional(data.occupation),
        this.cipher.encryptJson(data.references),
        this.cipher.encryptOptional(data.notes),
      ]);

    await this.driver.transaction(async (tx) => {
      const sequence = await nextCounter(tx, 'client');
      const clientCode = newClientCode(sequence);
      await tx.run(
        `INSERT INTO clients (
           id, code, first_name, last_name, doc_type, doc_number_enc, doc_number_hash,
           phone_enc, phone_hash, phone_alt_enc, email_enc, address_enc, sector_enc,
           lat, lng, birth_date, occupation_enc, monthly_income_cents, references_enc, notes_enc,
           collector_id, status, id_verification_status, created_at, updated_at, created_by
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [
          id, clientCode, data.firstName, data.lastName, data.docType, docEnc, docHash,
          phoneEnc, phoneHash, phoneAltEnc, emailEnc, addressEnc, sectorEnc,
          data.lat ?? null, data.lng ?? null, data.birthDate ?? null, occupationEnc,
          data.monthlyIncomeCents ?? null, refsEnc, notesEnc,
          collectorId, 'active', 'pending', now, now, actor.userId,
        ],
      );
      await this.audit(tx, 'client.create', 'client', id, {
        code: clientCode,
        docType: data.docType,
        collectorId,
      });
    });

    const row = await this.driver.get<ClientRow>('SELECT * FROM clients WHERE id = ?', [id]);
    return this.toRecord(row as ClientRow);
  }

  async update(clientId: string, input: ClientInput): Promise<ClientRecord> {
    this.actor('clients.edit');
    const existing = await this.driver.get<ClientRow>('SELECT * FROM clients WHERE id = ?', [clientId]);
    if (!existing) throw new NotFoundError('El cliente');
    this.assertAccess(existing);

    const data = validateOrThrow(clientInputSchema, input, 'Cliente');
    const document = normalizeDocument(data.docType, data.docNumber);
    const docHash = await this.cipher.hash(document);
    if (docHash !== existing.doc_number_hash) {
      const duplicate = await this.driver.get<{ id: string }>(
        'SELECT id FROM clients WHERE doc_number_hash = ? AND id <> ?',
        [docHash, clientId],
      );
      if (duplicate) throw new ConflictError('Ya existe otro cliente con ese documento.');
    }
    const collectorId = await this.resolveCollector(data.collectorId);
    // A collector cannot reassign a client away from themselves.
    const actor = this.actor();
    if (!hasGlobalScope(actor.role) && existing.collector_id && existing.collector_id !== actor.userId) {
      throw new NotFoundError('El cliente');
    }

    const [docEnc, phoneEnc, phoneHash, phoneAltEnc, emailEnc, addressEnc, sectorEnc, occupationEnc, refsEnc, notesEnc] =
      await Promise.all([
        this.cipher.encrypt(document),
        this.cipher.encrypt(data.phone),
        this.cipher.hash(data.phone),
        this.cipher.encryptOptional(data.phoneAlt),
        this.cipher.encryptOptional(data.email),
        this.cipher.encrypt(data.address),
        this.cipher.encryptOptional(data.sector),
        this.cipher.encryptOptional(data.occupation),
        this.cipher.encryptJson(data.references),
        this.cipher.encryptOptional(data.notes),
      ]);

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `UPDATE clients SET
           first_name = ?, last_name = ?, doc_type = ?, doc_number_enc = ?, doc_number_hash = ?,
           phone_enc = ?, phone_hash = ?, phone_alt_enc = ?, email_enc = ?, address_enc = ?,
           sector_enc = ?, lat = ?, lng = ?, birth_date = ?, occupation_enc = ?,
           monthly_income_cents = ?, references_enc = ?, notes_enc = ?, collector_id = ?,
           updated_at = ?
         WHERE id = ?`,
        [
          data.firstName, data.lastName, data.docType, docEnc, docHash,
          phoneEnc, phoneHash, phoneAltEnc, emailEnc, addressEnc,
          sectorEnc, data.lat ?? null, data.lng ?? null, data.birthDate ?? null, occupationEnc,
          data.monthlyIncomeCents ?? null, refsEnc, notesEnc, collectorId,
          this.nowIso(), clientId,
        ],
      );
      await this.audit(tx, 'client.update', 'client', clientId, {
        docChanged: docHash !== existing.doc_number_hash,
        collectorId,
      });
    });

    const row = await this.driver.get<ClientRow>('SELECT * FROM clients WHERE id = ?', [clientId]);
    return this.toRecord(row as ClientRow);
  }

  async get(clientId: string): Promise<ClientRecord> {
    this.actor('clients.view');
    const row = await this.driver.get<ClientRow>('SELECT * FROM clients WHERE id = ?', [clientId]);
    if (!row) throw new NotFoundError('El cliente');
    this.assertAccess(row);
    return this.toRecord(row);
  }

  /** Exact lookup by document, used to warn about duplicates before saving. */
  async findByDocument(docType: string, docNumber: string): Promise<ClientRecord | null> {
    this.actor('clients.view');
    const hash = await this.cipher.hash(normalizeDocument(docType, docNumber));
    const row = await this.driver.get<ClientRow>('SELECT * FROM clients WHERE doc_number_hash = ?', [hash]);
    if (!row) return null;
    if (!hasGlobalScope(this.actor().role) && !canAccessOwnedResource(this.actor().role, this.actor().userId, row.collector_id)) {
      return null;
    }
    return this.toRecord(row);
  }

  async list(query: ClientQuery = {}): Promise<{ rows: ClientRecord[]; total: number }> {
    const actor = this.actor('clients.view');
    const where: string[] = [];
    const params: (string | number)[] = [];

    if (!hasGlobalScope(actor.role)) {
      where.push('collector_id = ?');
      params.push(actor.userId);
    } else if (query.collectorId) {
      where.push('collector_id = ?');
      params.push(query.collectorId);
    }
    if (query.status) {
      where.push('status = ?');
      params.push(query.status);
    }
    if (query.idVerificationStatus) {
      where.push('id_verification_status = ?');
      params.push(query.idVerificationStatus);
    }

    const search = (query.search ?? '').trim();
    if (search) {
      const digits = search.replace(/\D/g, '');
      const like = `%${escapeLike(search)}%`;
      if (digits.length >= 6) {
        where.push("(first_name LIKE ? ESCAPE '\\' OR last_name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\' OR doc_number_hash = ?)");
        params.push(like, like, like, await this.cipher.hash(digits));
      } else {
        where.push("(first_name LIKE ? ESCAPE '\\' OR last_name LIKE ? ESCAPE '\\' OR code LIKE ? ESCAPE '\\')");
        params.push(like, like, like);
      }
    }

    const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const total = await this.driver.get<{ n: number }>(`SELECT COUNT(*) AS n FROM clients ${clause}`, params);
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);
    const rows = await this.driver.all<ClientRow>(
      `SELECT * FROM clients ${clause} ORDER BY last_name COLLATE NOCASE, first_name COLLATE NOCASE LIMIT ? OFFSET ?`,
      [...params, limit, offset],
    );
    return { rows: await Promise.all(rows.map((row) => this.toRecord(row))), total: total?.n ?? 0 };
  }

  async setStatus(clientId: string, status: ClientStatus): Promise<void> {
    this.actor(status === 'active' ? 'clients.edit' : 'clients.delete');
    const row = await this.driver.get<ClientRow>('SELECT * FROM clients WHERE id = ?', [clientId]);
    if (!row) throw new NotFoundError('El cliente');
    this.assertAccess(row);
    if (status === 'inactive') {
      const open = await this.driver.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM loans WHERE client_id = ? AND status IN ('draft','active','defaulted')",
        [clientId],
      );
      if ((open?.n ?? 0) > 0) {
        throw new ConflictError('No se puede desactivar un cliente con préstamos abiertos.');
      }
    }
    await this.driver.transaction(async (tx) => {
      await tx.run('UPDATE clients SET status = ?, updated_at = ? WHERE id = ?', [status, this.nowIso(), clientId]);
      await this.audit(tx, 'client.status', 'client', clientId, { from: row.status, to: status });
    });
  }

  async verifyIdentity(clientId: string, input: IdentityCheckInput): Promise<IdentityCheckRecord> {
    const actor = this.actor('clients.verify');
    const row = await this.driver.get<ClientRow>('SELECT * FROM clients WHERE id = ?', [clientId]);
    if (!row) throw new NotFoundError('El cliente');
    if (!['pass', 'fail', 'inconclusive'].includes(input.result)) throw new ValidationError('Resultado inválido.');
    const checkType = input.checkType ?? 'document_review';
    const notes = (input.notes ?? '').trim().slice(0, 500);
    const now = this.nowIso();
    const id = newId('idc');
    const status: IdVerificationStatus =
      input.result === 'pass' ? 'verified' : input.result === 'fail' ? 'rejected' : 'pending';

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO identity_checks (id, client_id, check_type, result, notes_enc, document_id, checked_by, checked_at)
         VALUES (?,?,?,?,?,?,?,?)`,
        [id, clientId, checkType, input.result, notes ? await this.cipher.encrypt(notes) : null, input.documentId ?? null, actor.userId, now],
      );
      await tx.run(
        'UPDATE clients SET id_verification_status = ?, id_verified_by = ?, id_verified_at = ?, updated_at = ? WHERE id = ?',
        [status, actor.userId, now, now, clientId],
      );
      await this.audit(tx, 'client.identity_check', 'client', clientId, { result: input.result, checkType });
    });

    return {
      id,
      clientId,
      checkType,
      result: input.result,
      notes: notes || null,
      documentId: input.documentId ?? null,
      checkedBy: actor.userId,
      checkedAt: now,
    };
  }

  async listIdentityChecks(clientId: string): Promise<IdentityCheckRecord[]> {
    this.actor('clients.view');
    const row = await this.driver.get<ClientRow>('SELECT * FROM clients WHERE id = ?', [clientId]);
    if (!row) throw new NotFoundError('El cliente');
    this.assertAccess(row);
    const rows = await this.driver.all<{
      id: string;
      client_id: string;
      check_type: string;
      result: 'pass' | 'fail' | 'inconclusive';
      notes_enc: string | null;
      document_id: string | null;
      checked_by: string;
      checked_at: string;
    }>('SELECT * FROM identity_checks WHERE client_id = ? ORDER BY checked_at DESC', [clientId]);
    return Promise.all(
      rows.map(async (check) => ({
        id: check.id,
        clientId: check.client_id,
        checkType: check.check_type,
        result: check.result,
        notes: await this.cipher.decryptOptional(check.notes_enc),
        documentId: check.document_id,
        checkedBy: check.checked_by,
        checkedAt: check.checked_at,
      })),
    );
  }
}
