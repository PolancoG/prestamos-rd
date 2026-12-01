import { describe, expect, it } from 'vitest';
import { setupApp, validClient, cedula } from './helpers/app';
import { ConflictError, NotFoundError, ValidationError } from '../src/core/errors';
import { ForbiddenError } from '../src/core/rbac';
import { MAX_DOCUMENT_BYTES } from '../src/services/client-document-service';
import { base64ToBytes, bytesToBase64 } from '../src/print/transports';

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

describe('client documents', () => {
  it('stores the file encrypted and returns the exact bytes', async () => {
    const app = await setupApp();
    const client = await app.clients.create(validClient());
    const record = await app.clientDocumentService.upload(client.id, {
      kind: 'cedula_front',
      fileName: 'cedula frente.png',
      mime: 'image/png',
      bytes: PNG,
    });
    expect(record.sizeBytes).toBe(PNG.length);
    expect(record.sha256).toMatch(/^[0-9a-f]{64}$/);

    const raw = await app.driver.get<{ data_enc: string }>('SELECT data_enc FROM client_documents WHERE id = ?', [
      record.id,
    ]);
    expect(raw?.data_enc?.startsWith('v1.')).toBe(true);
    expect(raw?.data_enc).not.toContain('iVBORw0KGgo');

    const loaded = await app.clientDocumentService.getData(record.id);
    expect(Array.from(loaded.bytes)).toEqual(Array.from(PNG));
    await app.close();
  });

  it('rejects oversized, empty and unsupported files', async () => {
    const app = await setupApp();
    const client = await app.clients.create(validClient());
    const base = { kind: 'selfie' as const, fileName: 'x.png', mime: 'image/png' };

    await expect(
      app.clientDocumentService.upload(client.id, { ...base, bytes: new Uint8Array(MAX_DOCUMENT_BYTES + 1) }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      app.clientDocumentService.upload(client.id, { ...base, bytes: new Uint8Array(0) }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      app.clientDocumentService.upload(client.id, { ...base, mime: 'text/html', bytes: PNG }),
    ).rejects.toBeInstanceOf(ValidationError);
    await app.close();
  });

  it('detects a duplicate upload and hides documents from other collectors', async () => {
    const app = await setupApp();
    const collector1 = await app.auth.createUser({
      username: 'cobrador1',
      displayName: 'Cobrador Uno',
      role: 'collector',
      password: 'Cobrador123!',
      mustChangePassword: false,
    });
    await app.auth.createUser({
      username: 'cobrador2',
      displayName: 'Cobrador Dos',
      role: 'collector',
      password: 'Cobrador123!',
      mustChangePassword: false,
    });
    const client = await app.clients.create(
      validClient({ docNumber: cedula('4021234567'), collectorId: collector1.id }),
    );
    const record = await app.clientDocumentService.upload(client.id, {
      kind: 'cedula_front',
      fileName: 'frente.png',
      mime: 'image/png',
      bytes: PNG,
    });
    await expect(
      app.clientDocumentService.upload(client.id, {
        kind: 'cedula_back',
        fileName: 'reverso.png',
        mime: 'image/png',
        bytes: PNG,
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    await app.auth.login('cobrador2', 'Cobrador123!');
    await expect(app.clientDocumentService.list(client.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(app.clientDocumentService.getData(record.id)).rejects.toBeInstanceOf(NotFoundError);

    await app.auth.login('cobrador1', 'Cobrador123!');
    expect(await app.clientDocumentService.list(client.id)).toHaveLength(1);
    await app.close();
  });

  it('only lets roles with the documents permission upload', async () => {
    const app = await setupApp();
    const client = await app.clients.create(validClient());
    await app.auth.createUser({
      username: 'auditor1',
      displayName: 'Auditor',
      role: 'auditor',
      password: 'Auditor123!',
      mustChangePassword: false,
    });
    await app.auth.login('auditor1', 'Auditor123!');
    await expect(
      app.clientDocumentService.upload(client.id, {
        kind: 'selfie',
        fileName: 'x.png',
        mime: 'image/png',
        bytes: PNG,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await app.close();
  });
});

describe('print transports', () => {
  it('round-trips bytes through base64', () => {
    const bytes = new Uint8Array([0, 1, 27, 64, 127, 128, 255]);
    expect(Array.from(base64ToBytes(bytesToBase64(bytes)))).toEqual(Array.from(bytes));
  });
});
