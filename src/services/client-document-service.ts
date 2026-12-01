import { ConflictError, NotFoundError, ValidationError } from '../core/errors';
import { newId } from '../core/ids';
import { sha256Hex } from '../core/crypto';
import { canAccessOwnedResource } from '../core/rbac';
import { cleanText } from '../core/validation';
import { BaseService, type ServiceDeps } from './base';

export const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;

export const DOCUMENT_KINDS = [
  'cedula_front',
  'cedula_back',
  'selfie',
  'proof_address',
  'income',
  'other',
] as const;

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const DOCUMENT_KIND_LABELS: Record<DocumentKind, string> = {
  cedula_front: 'Cédula (frente)',
  cedula_back: 'Cédula (reverso)',
  selfie: 'Selfie del cliente',
  proof_address: 'Prueba de domicilio',
  income: 'Comprobante de ingresos',
  other: 'Otro documento',
};

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

export interface ClientDocumentRecord {
  id: string;
  clientId: string;
  kind: DocumentKind;
  fileName: string;
  mime: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  createdBy: string;
}

interface DocumentRow {
  id: string;
  client_id: string;
  kind: DocumentKind;
  file_name: string;
  mime: string;
  size_bytes: number;
  sha256: string;
  data_enc: string | null;
  created_at: string;
  created_by: string;
}

export interface UploadDocumentInput {
  kind: DocumentKind;
  fileName: string;
  mime: string;
  /** Raw bytes. The UI reads a File with `arrayBuffer()`. */
  bytes: Uint8Array;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/**
 * Client identity documents (photos of the cédula, selfie, proof of address).
 *
 * The bytes are stored encrypted with the same field key as the rest of the
 * PII, capped at 2 MB, and never exposed through the list endpoint: a
 * collector can see that a document exists but must request it explicitly to
 * decrypt it. That keeps large blobs out of routine queries and limits how
 * much PII is in memory at once.
 */
export class ClientDocumentService extends BaseService {
  constructor(deps: ServiceDeps) {
    super(deps);
  }

  private async loadClient(clientId: string): Promise<{ id: string; collector_id: string | null }> {
    const client = await this.driver.get<{ id: string; collector_id: string | null }>(
      'SELECT id, collector_id FROM clients WHERE id = ?',
      [clientId],
    );
    if (!client) throw new NotFoundError('El cliente');
    const actor = this.actor('clients.documents');
    if (!canAccessOwnedResource(actor.role, actor.userId, client.collector_id)) {
      throw new NotFoundError('El cliente');
    }
    return client;
  }

  private toRecord(row: DocumentRow): ClientDocumentRecord {
    return {
      id: row.id,
      clientId: row.client_id,
      kind: row.kind,
      fileName: row.file_name,
      mime: row.mime,
      sizeBytes: row.size_bytes,
      sha256: row.sha256,
      createdAt: row.created_at,
      createdBy: row.created_by,
    };
  }

  async upload(clientId: string, input: UploadDocumentInput): Promise<ClientDocumentRecord> {
    const actor = this.actor('clients.documents');
    await this.loadClient(clientId);

    if (!DOCUMENT_KINDS.includes(input.kind)) throw new ValidationError('Tipo de documento inválido.');
    if (!ALLOWED_MIME.has(input.mime)) {
      throw new ValidationError('Formato no permitido. Use JPG, PNG, WEBP o PDF.');
    }
    if (!(input.bytes instanceof Uint8Array) || input.bytes.length === 0) {
      throw new ValidationError('El archivo está vacío.');
    }
    if (input.bytes.length > MAX_DOCUMENT_BYTES) {
      throw new ValidationError('El archivo supera el límite de 2 MB.');
    }
    const fileName = cleanText(input.fileName, 120) || 'documento';
    const digest = await sha256Hex(input.bytes);

    const duplicate = await this.driver.get<{ id: string }>(
      'SELECT id FROM client_documents WHERE client_id = ? AND sha256 = ?',
      [clientId, digest],
    );
    if (duplicate) throw new ConflictError('Este documento ya fue cargado.');

    const id = newId('doc');
    const dataEnc = await this.cipher.encrypt(toBase64(input.bytes));
    const now = this.nowIso();

    await this.driver.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO client_documents (id, client_id, kind, file_name, mime, size_bytes, sha256, data_enc, created_at, created_by)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [id, clientId, input.kind, fileName, input.mime, input.bytes.length, digest, dataEnc, now, actor.userId],
      );
      await this.audit(tx, 'client.document_upload', 'client', clientId, {
        documentId: id,
        kind: input.kind,
        sizeBytes: input.bytes.length,
        sha256: digest,
      });
    });

    return {
      id,
      clientId,
      kind: input.kind,
      fileName,
      mime: input.mime,
      sizeBytes: input.bytes.length,
      sha256: digest,
      createdAt: now,
      createdBy: actor.userId,
    };
  }

  async list(clientId: string): Promise<ClientDocumentRecord[]> {
    await this.loadClient(clientId);
    const rows = await this.driver.all<DocumentRow>(
      'SELECT * FROM client_documents WHERE client_id = ? ORDER BY created_at DESC',
      [clientId],
    );
    return rows.map((row) => this.toRecord(row));
  }

  async getData(documentId: string): Promise<{ record: ClientDocumentRecord; bytes: Uint8Array }> {
    const row = await this.driver.get<DocumentRow>('SELECT * FROM client_documents WHERE id = ?', [documentId]);
    if (!row) throw new NotFoundError('El documento');
    await this.loadClient(row.client_id);
    if (!row.data_enc) throw new NotFoundError('El documento');
    const bytes = fromBase64(await this.cipher.decrypt(row.data_enc));
    if (bytes.length !== row.size_bytes) {
      throw new ConflictError('El documento está dañado o fue alterado.');
    }
    return { record: this.toRecord(row), bytes };
  }

  async remove(documentId: string): Promise<void> {
    const actor = this.actor('clients.documents');
    const row = await this.driver.get<DocumentRow>('SELECT * FROM client_documents WHERE id = ?', [documentId]);
    if (!row) throw new NotFoundError('El documento');
    await this.loadClient(row.client_id);
    await this.driver.transaction(async (tx) => {
      await tx.run('DELETE FROM client_documents WHERE id = ?', [documentId]);
      await this.audit(tx, 'client.document_delete', 'client', row.client_id, {
        documentId,
        kind: row.kind,
        sha256: row.sha256,
        deletedBy: actor.userId,
      });
    });
  }
}
