import { Capacitor } from '@capacitor/core';

/**
 * Where the small number of long-lived secrets live.
 *
 * - Android/iOS: `@aparajita/capacitor-secure-storage`, backed by the Android
 *   Keystore (AES-GCM wrapped, non-exportable) or the iOS Keychain.
 * - Web: `localStorage`. The web build exists for development and demos only;
 *   a browser has no secure element, so a web deployment is NOT equivalent to
 *   the native app. See SECURITY.md.
 */
export interface SecretStore {
  readonly kind: 'native' | 'web';
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const WEB_PREFIX = 'prestamos.keystore.';

export class WebSecretStore implements SecretStore {
  readonly kind = 'web' as const;

  async get(key: string): Promise<string | null> {
    try {
      return globalThis.localStorage?.getItem(WEB_PREFIX + key) ?? null;
    } catch {
      return null;
    }
  }

  async set(key: string, value: string): Promise<void> {
    if (!globalThis.localStorage) throw new Error('El almacenamiento del navegador no está disponible.');
    globalThis.localStorage.setItem(WEB_PREFIX + key, value);
  }

  async remove(key: string): Promise<void> {
    try {
      globalThis.localStorage?.removeItem(WEB_PREFIX + key);
    } catch {
      // nothing to remove
    }
  }
}

export class NativeSecretStore implements SecretStore {
  readonly kind = 'native' as const;

  private async plugin() {
    const { SecureStorage } = await import('@aparajita/capacitor-secure-storage');
    return SecureStorage;
  }

  async get(key: string): Promise<string | null> {
    const storage = await this.plugin();
    try {
      const value = await storage.get(key);
      return typeof value === 'string' ? value : null;
    } catch (error) {
      // The plugin throws for a missing key; treat that as "not provisioned".
      const code = (error as { code?: string } | null)?.code;
      if (code === 'missingKey' || code === 'itemNotFound') return null;
      throw error;
    }
  }

  async set(key: string, value: string): Promise<void> {
    const storage = await this.plugin();
    await storage.set(key, value);
  }

  async remove(key: string): Promise<void> {
    const storage = await this.plugin();
    try {
      await storage.remove(key);
    } catch {
      // removing a missing key is not an error
    }
  }
}

export function createSecretStore(): SecretStore {
  return Capacitor.isNativePlatform() ? new NativeSecretStore() : new WebSecretStore();
}

/** In-memory store for tests and for ephemeral "demo" sessions. */
export class MemorySecretStore implements SecretStore {
  readonly kind: 'web' = 'web';
  private readonly values = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    this.values.set(key, value);
  }

  async remove(key: string): Promise<void> {
    this.values.delete(key);
  }
}
