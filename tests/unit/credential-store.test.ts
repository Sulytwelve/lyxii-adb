import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { LyxiiCredentialStore } from '../../src/adb/credential-store';

describe('LyxiiCredentialStore', () => {
  beforeEach(async () => {
    localStorage.clear();
    const store = new LyxiiCredentialStore('LyxiiTest', 'session');
    await store.clearLocalKeys();
  });

  it('defaults to session-only mode and does not write to IndexedDB', async () => {
    const store = new LyxiiCredentialStore('LyxiiTest');
    expect(store.getMode()).toBe('session');

    const generated = await store.generateKey();
    expect(generated.buffer.byteLength).toBeGreaterThan(500);

    const status = await store.getStatus();
    expect(status.mode).toBe('session');
    expect(status.hasActiveKey).toBe(true);
    expect(status.hasPersistedKey).toBe(false);
    expect(status.fingerprint).toMatch(/^([0-9A-F]{2}:){11}[0-9A-F]{2}$/);

    // Fresh store instance in session mode should NOT see any persisted key
    const freshStore = new LyxiiCredentialStore('LyxiiTest');
    const keys: Uint8Array[] = [];
    for await (const key of freshStore.iterateKeys()) {
      keys.push(key.buffer);
    }
    expect(keys).toHaveLength(0);
  });

  it('persists key to IndexedDB when user opts into persistent mode and clears cleanly', async () => {
    const store = new LyxiiCredentialStore('LyxiiTest');
    await store.generateKey();
    await store.setPersistenceMode('persistent');

    const status = await store.getStatus();
    expect(status.hasPersistedKey).toBe(true);

    // New store instance restores persisted key
    const reloaded = new LyxiiCredentialStore('LyxiiTest');
    expect(reloaded.getMode()).toBe('persistent');
    const keys: Uint8Array[] = [];
    for await (const key of reloaded.iterateKeys()) {
      keys.push(key.buffer);
    }
    expect(keys).toHaveLength(1);

    // Clearing local keys wipes both memory and IndexedDB
    await reloaded.clearLocalKeys();
    const afterClear = await reloaded.getStatus();
    expect(afterClear.hasActiveKey).toBe(false);
    expect(afterClear.hasPersistedKey).toBe(false);
    expect(afterClear.fingerprint).toBeNull();
  });

  it('serializes clear behind pending generation and does not resurrect another tab’s deleted key', async () => {
    const store = new LyxiiCredentialStore('test', 'persistent');
    await Promise.all([store.generateKey(), store.clearLocalKeys()]);
    expect((await store.getStatus()).hasActiveKey).toBe(false);
    await store.generateKey();
    const other = new LyxiiCredentialStore('test', 'persistent');
    expect((await other.iterateKeys().next()).done).toBe(false);
    await store.clearLocalKeys();
    expect((await other.iterateKeys().next()).done).toBe(true);
  });
});
