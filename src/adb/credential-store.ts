import { adbGeneratePublicKey, type AdbCredentialStore, type AdbPrivateKey } from '@yume-chan/adb';
import type { AdbKeyStatus, KeyPersistenceMode } from './types';

const DB_NAME = 'LyxiiADB_Credentials';
const DB_VERSION = 1;
const STORE_NAME = 'rsa_keys';
const KEY_SLOT = 'primary';
const MODE_STORAGE_KEY = 'lyxii-adb:key-persistence-mode';

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openKeyDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    let blocked = false;
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Credential database blocked by another tab'));
    };
    request.onsuccess = () => {
      if (blocked) { request.result.close(); return; }
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
  });
}

async function hasPersistedKey(): Promise<boolean> {
  if (!isIndexedDbAvailable()) return false;
  const db = await openKeyDb();
  try {
    return await new Promise<boolean>((resolve, reject) => {
      const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).count(KEY_SLOT);
      request.onsuccess = () => resolve(request.result > 0);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

async function readPersistedKey(): Promise<Uint8Array | null> {
  if (!isIndexedDbAvailable()) {
    return null;
  }
  const db = await openKeyDb();
  try {
    return await new Promise<Uint8Array | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(KEY_SLOT);
      req.onerror = () => reject(req.error ?? new Error('Failed to read ADB key'));
      req.onsuccess = () => {
        const result: unknown = req.result;
        if (result instanceof Uint8Array) {
          resolve(result);
        } else if (ArrayBuffer.isView(result)) {
          resolve(new Uint8Array(result.buffer, result.byteOffset, result.byteLength));
        } else if (result instanceof ArrayBuffer) {
          resolve(new Uint8Array(result));
        } else if (result === undefined) {
          resolve(null);
        } else {
          reject(new Error('Invalid ADB key storage record'));
        }
      };
    });
  } finally {
    db.close();
  }
}

async function writePersistedKey(keyBuffer: Uint8Array): Promise<void> {
  if (!isIndexedDbAvailable()) {
    throw new Error('IndexedDB unavailable');
  }
  const db = await openKeyDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(keyBuffer, KEY_SLOT);
      req.onerror = () => reject(req.error ?? new Error('Failed to save ADB key'));
      tx.onabort = () => reject(tx.error ?? new Error('Credential transaction aborted'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write transaction failed'));
    });
  } finally {
    db.close();
  }
}

async function deletePersistedKey(): Promise<void> {
  if (!isIndexedDbAvailable()) {
    return;
  }
  const db = await openKeyDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.delete(KEY_SLOT);
      req.onerror = () => reject(req.error ?? new Error('Failed to clear ADB key'));
      tx.onabort = () => reject(tx.error ?? new Error('Credential transaction aborted'));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete transaction failed'));
    });
  } finally {
    db.close();
  }
}

async function computeFingerprint(buffer: Uint8Array): Promise<string> {
  // Local key identifier, independent of Android's trust prompt format.
  const digest = await crypto.subtle.digest('SHA-256', adbGeneratePublicKey(buffer));
  const bytes = new Uint8Array(digest).slice(0, 12);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
}

function readInitialMode(): KeyPersistenceMode {
  try {
    const raw = globalThis.localStorage?.getItem(MODE_STORAGE_KEY);
    return raw === 'persistent' ? 'persistent' : 'session';
  } catch {
    return 'session';
  }
}

function saveModePreference(mode: KeyPersistenceMode): void {
  try {
    globalThis.localStorage?.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

/**
 * Dual-mode WebCrypto ADB RSA credential store.
 * - Default mode is `session`: private key lives strictly in memory and disappears on tab close.
 * - Opt-in `persistent` mode: stores the PKCS#8 RSA key in IndexedDB for reconnecting without re-approving.
 */
export class LyxiiCredentialStore implements AdbCredentialStore {
  private readonly appName: string;
  private mode: KeyPersistenceMode;
  private sessionKey: Uint8Array | null = null;
  // Serialize generation, persistence and deletion. A clear requested during
  // WebCrypto generation must run after the pending write, even if it fails.
  private tail: Promise<void> = Promise.resolve();

  private serialize<T>(action: () => Promise<T>): Promise<T> {
    const result = this.tail.then(action);
    this.tail = result.then(() => undefined, () => undefined);
    return result;
  }

  private listeners = new Set<() => void>();

  constructor(appName = 'LyxiiADB', initialMode?: KeyPersistenceMode) {
    this.appName = appName;
    this.mode = initialMode ?? readInitialMode();
  }

  private getKeyName(): string {
    const host =
      typeof globalThis.location !== 'undefined' && globalThis.location.hostname
        ? globalThis.location.hostname
        : 'browser';
    return `${this.appName}@${host}`;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  getMode(): KeyPersistenceMode {
    return this.mode;
  }

  setPersistenceMode(nextMode: KeyPersistenceMode): Promise<void> {
    return this.serialize(async () => {
      if (this.mode === nextMode) return;
      if (nextMode === 'persistent') {
        if (!isIndexedDbAvailable()) throw new Error('IndexedDB unavailable');
        if (this.sessionKey) await writePersistedKey(this.sessionKey);
        else await readPersistedKey(); // Probe access before committing the preference.
        this.sessionKey = null;
      } else {
        const existing = await readPersistedKey();
        await deletePersistedKey();
        this.sessionKey = existing;
      }
      this.mode = nextMode;
      saveModePreference(nextMode);
      this.emit();
    });
  }

  generateKey(): Promise<AdbPrivateKey> {
    return this.serialize(() => this.createKey());
  }

  private async createKey(): Promise<AdbPrivateKey> {
    const keyPair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
        hash: 'SHA-1',
      },
      true,
      ['sign', 'verify'],
    );
    const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', keyPair.privateKey));
    if (this.mode === 'persistent') {
      await writePersistedKey(pkcs8);
    } else {
      this.sessionKey = pkcs8;
    }

    this.emit();
    return {
      buffer: pkcs8,
      name: this.getKeyName(),
    };
  }

  async *iterateKeys(): AsyncGenerator<AdbPrivateKey, void, void> {
    const key = await this.serialize(async () =>
      this.mode === 'persistent' ? readPersistedKey() : this.sessionKey,
    );
    if (key) yield { buffer: key, name: this.getKeyName() };
  }

  getStatus(): Promise<AdbKeyStatus> {
    return this.serialize(() => this.status());
  }

  private async status(): Promise<AdbKeyStatus> {
    const persistent = this.mode === 'persistent';
    const activeBuffer = persistent ? await readPersistedKey() : this.sessionKey;
    const saved = persistent ? activeBuffer !== null : await hasPersistedKey().catch(() => false);
    const fingerprint = activeBuffer ? await computeFingerprint(activeBuffer) : null;
    return {
      mode: this.mode,
      hasActiveKey: activeBuffer !== null,
      hasPersistedKey: saved,
      fingerprint,
    };
  }

  /**
   * Clears both the in-memory session key and any IndexedDB persisted key.
   * Note: This only clears browser-held credentials; Android device authorizations remain until revoked on the phone.
   */
  clearLocalKeys(): Promise<void> {
    return this.serialize(() => this.clear());
  }

  private async clear(): Promise<void> {
    if (this.sessionKey) {
      this.sessionKey.fill(0);
      this.sessionKey = null;
    }
    await deletePersistedKey();
    this.emit();
  }
}
