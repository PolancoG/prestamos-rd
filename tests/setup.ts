import { webcrypto } from 'node:crypto';

// jsdom ships a Crypto object without `subtle`; the app requires WebCrypto.
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}
