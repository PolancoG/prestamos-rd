/**
 * IndexedDB persistence for the web (sql.js) build.
 *
 * The web target is a development/demo environment. It keeps the SQLite image
 * in IndexedDB so the app survives a reload; on Android the database lives in
 * a SQLCipher file and this module is never used.
 */

const DB_NAME = 'prestamos-rd';
const DB_VERSION = 1;
const STORE = 'blobs';
export const DB_BLOB_KEY = 'database.sqlite';

let warned = false;

function warnOnce(message: string): void {
  if (warned) return;
  warned = true;
  console.warn(`[prestamos] ${message}`);
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

export async function loadDatabaseBlob(key = DB_BLOB_KEY): Promise<Uint8Array | null> {
  const db = await openIdb();
  if (!db) return null;
  try {
    return await new Promise<Uint8Array | null>((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).get(key);
      request.onsuccess = () => {
        const value = request.result;
        resolve(value instanceof Uint8Array ? value : value ? new Uint8Array(value) : null);
      };
      request.onerror = () => resolve(null);
    });
  } finally {
    db.close();
  }
}

export async function saveDatabaseBlob(bytes: Uint8Array, key = DB_BLOB_KEY): Promise<void> {
  const db = await openIdb();
  if (!db) {
    warnOnce('IndexedDB no está disponible; los datos se perderán al recargar.');
    return;
  }
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(bytes, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('No se pudo guardar la base de datos.'));
      tx.onabort = () => reject(tx.error ?? new Error('No se pudo guardar la base de datos.'));
    });
  } catch (error) {
    warnOnce(`No se pudo guardar la base de datos local: ${(error as Error).message}`);
  } finally {
    db.close();
  }
}

export async function clearDatabaseBlob(key = DB_BLOB_KEY): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } finally {
    db.close();
  }
}
