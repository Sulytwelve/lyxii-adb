import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  checkWebUsbCapability,
  TangoAdbDeviceClient,
  type WebUsbCapability,
} from '../adb/client';
import { LyxiiCredentialStore } from '../adb/credential-store';
import { AdbAppError, normalizeAdbError } from '../adb/errors';
import { queryDeviceOverview } from '../adb/services/overview';
import type {
  AdbKeyStatus,
  ConnectionPhase,
  DeviceClient,
  DeviceOverview,
  KeyPersistenceMode,
} from '../adb/types';
import { useI18n } from '../i18n';
import { useSnackbar } from './snackbar-context';

interface AdbContextValue {
  capability: WebUsbCapability;
  phase: ConnectionPhase;
  client: DeviceClient | null;
  overview: DeviceOverview | null;
  overviewLoading: boolean;
  error: AdbAppError | null;
  keyStatus: AdbKeyStatus;
  selectedUserId: number;
  setSelectedUserId: (uid: number) => void;
  connectUsbDevice: () => Promise<void>;
  connectMockDevice?: () => Promise<void>;
  disconnectDevice: () => Promise<void>;
  refreshOverview: () => Promise<void>;
  setKeyPersistenceMode: (mode: KeyPersistenceMode) => Promise<void>;
  clearLocalKeys: () => Promise<void>;
}

const AdbContext = createContext<AdbContextValue | null>(null);

export function AdbProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { showSnackbar } = useSnackbar();

  const capability = useMemo(() => checkWebUsbCapability(), []);
  const credentialStoreRef = useRef<LyxiiCredentialStore | null>(null);
  if (!credentialStoreRef.current) {
    credentialStoreRef.current = new LyxiiCredentialStore('LyxiiADB');
  }

  const [phase, setPhase] = useState<ConnectionPhase>(() =>
    capability.supported || __LYXII_ENABLE_MOCK__ ? 'disconnected' : 'unsupported',
  );
  const [client, setClient] = useState<DeviceClient | null>(null);
  const [overview, setOverview] = useState<DeviceOverview | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [error, setError] = useState<AdbAppError | null>(null);
  const [selectedUserId, setSelectedUserId] = useState(-1);
  const [keyStatus, setKeyStatus] = useState<AdbKeyStatus>({
    mode: credentialStoreRef.current.getMode(),
    hasActiveKey: false,
    hasPersistedKey: false,
    fingerprint: null,
  });

  // Generation counter prevents stale async queries from an old device touching state after switch/disconnect.
  const generationRef = useRef(0);
  const attemptRef = useRef<AbortController | null>(null);
  const overviewSeq = useRef(0);
  const keySeq = useRef(0);
  const clientRef = useRef<DeviceClient | null>(null);
  const unsubDisconnectRef = useRef<(() => void) | null>(null);

  const syncKeyStatus = useCallback(async () => {
    const store = credentialStoreRef.current;
    if (!store) return;
    const seq = ++keySeq.current;
    try {
      const next = await store.getStatus();
      if (seq === keySeq.current) setKeyStatus(next);
    } catch {
      // Keep Clear available when a damaged record cannot be decoded.
      if (seq === keySeq.current) {
        setKeyStatus({ mode: store.getMode(), fingerprint: null,
          hasActiveKey: false, hasPersistedKey: false, storageError: true });
      }
    }
  }, []);

  useEffect(() => {
    void syncKeyStatus();
    const store = credentialStoreRef.current;
    if (!store) return;
    return store.subscribe(() => {
      void syncKeyStatus();
    });
  }, [syncKeyStatus]);

  const cleanupCurrentClient = useCallback(async () => {
    generationRef.current += 1;
    attemptRef.current?.abort();
    attemptRef.current = null;
    setSelectedUserId(-1);
    unsubDisconnectRef.current?.();
    unsubDisconnectRef.current = null;
    const prev = clientRef.current;
    clientRef.current = null;
    setClient(null);
    setOverview(null);
    setOverviewLoading(false);
    if (prev && !prev.isDisconnected) {
      try {
        await prev.disconnect();
      } catch {
        // ignore close failures
      }
    }
  }, []);

  const bindConnectedClient = useCallback(
    async (nextClient: DeviceClient) => {
      if (nextClient.isDisconnected) throw new AdbAppError('DISCONNECTED', 'USB device disconnected.');
      attemptRef.current = null;
      const gen = ++generationRef.current;
      const seq = ++overviewSeq.current;
      clientRef.current = nextClient;
      setClient(nextClient);
      setPhase('connected');
      setError(null);
      setOverview(null);
      setOverviewLoading(true);

      unsubDisconnectRef.current?.();
      unsubDisconnectRef.current = nextClient.onDisconnect(() => {
        if (generationRef.current !== gen) {
          return;
        }
        generationRef.current += 1;
        unsubDisconnectRef.current?.();
        unsubDisconnectRef.current = null;
        setSelectedUserId(-1);
        clientRef.current = null;
        setClient(null);
        setOverview(null);
        setOverviewLoading(false);
        setError(new AdbAppError('DISCONNECTED', t.connection.usbRecovery));
        setPhase('error');
        showSnackbar(t.connection.disconnectedNotice, 'error');
      });

      try {
        const nextOverview = await queryDeviceOverview(nextClient);
        if (seq !== overviewSeq.current) return;
        if (generationRef.current !== gen) {
          return;
        }
        setOverview(nextOverview);
        setSelectedUserId(nextOverview.currentUserId ?? -1);
      } catch (err) {
        if (generationRef.current !== gen) {
          return;
        }
        const normalized = normalizeAdbError(err);
        if (normalized.code === 'DISCONNECTED') {
          return;
        }
        showSnackbar(normalized.message, 'error');
      } finally {
        if (generationRef.current === gen && seq === overviewSeq.current) {
          setOverviewLoading(false);
        }
      }
    },
    [showSnackbar, t.connection.disconnectedNotice, t.connection.usbRecovery],
  );

  const connectUsbDevice = useCallback(async () => {
    const store = credentialStoreRef.current;
    if (!store) return;

    if (attemptRef.current) return;
    const cleanup = cleanupCurrentClient();
    const attemptGen = generationRef.current;
    const controller = new AbortController();
    attemptRef.current = controller;
    setPhase('selecting');
    await cleanup;
    if (controller.signal.aborted) return;
    setError(null);

    try {
      const nextClient = await TangoAdbDeviceClient.connectWithPicker({
        signal: controller.signal,
        credentialStore: store,
        keyMode: store.getMode(),
        onSelecting: () => {
          if (generationRef.current === attemptGen) {
            setPhase('selecting');
          }
        },
        onConnecting: () => {
          if (generationRef.current === attemptGen) {
            setPhase('connecting');
          }
        },
        onAuthorizing: () => {
          if (generationRef.current === attemptGen) {
            setPhase('authorizing');
          }
        },
      });

      if (generationRef.current !== attemptGen) {
        await nextClient.disconnect();
        return;
      }

      await bindConnectedClient(nextClient);
    } catch (err) {
      if (generationRef.current !== attemptGen) {
        return;
      }
      const normalized = normalizeAdbError(err);
      attemptRef.current = null;
      if (normalized.code === 'USER_CANCELLED') {
        setPhase(capability.supported ? 'disconnected' : 'unsupported');
        setError(null);
        return;
      }
      setError(normalized);
      setPhase('error');
    }
  }, [bindConnectedClient, capability.supported, cleanupCurrentClient]);

  const connectMockDevice = useMemo(() => {
    if (!__LYXII_ENABLE_MOCK__) {
      return undefined;
    }
    return async () => {
      await cleanupCurrentClient();
      const attemptGen = ++generationRef.current;
      setPhase('connecting');
      setError(null);
      const { MockDeviceClient } = await import('../adb/mock-client');
      if (generationRef.current !== attemptGen) {
        return;
      }
      const mockClient = new MockDeviceClient();
      await bindConnectedClient(mockClient);
    };
  }, [bindConnectedClient, cleanupCurrentClient]);

  const disconnectDevice = useCallback(async () => {
    const cleanup = cleanupCurrentClient();
    const gen = generationRef.current;
    await cleanup;
    if (gen !== generationRef.current) return;
    setError(null);
    setPhase(capability.supported || __LYXII_ENABLE_MOCK__ ? 'disconnected' : 'unsupported');
  }, [capability.supported, cleanupCurrentClient]);

  const refreshOverview = useCallback(async () => {
    const activeClient = clientRef.current;
    if (!activeClient || activeClient.isDisconnected) {
      return;
    }
    const gen = generationRef.current;
    const seq = ++overviewSeq.current;
    setOverviewLoading(true);
    try {
      const next = await queryDeviceOverview(activeClient);
      if (generationRef.current === gen && seq === overviewSeq.current) {
        setOverview(next);
        setSelectedUserId((old) => next.users.some((user) => user.id === old) ? old : next.currentUserId ?? -1);
      }
    } catch (err) {
      if (generationRef.current === gen && seq === overviewSeq.current) {
        showSnackbar(normalizeAdbError(err).message, 'error');
      }
    } finally {
      if (generationRef.current === gen && seq === overviewSeq.current) {
        setOverviewLoading(false);
      }
    }
  }, [showSnackbar]);

  const setKeyPersistenceMode = useCallback(async (mode: KeyPersistenceMode) => {
    const store = credentialStoreRef.current;
    if (!store) return;
    try {
      await store.setPersistenceMode(mode);
    } catch {
      showSnackbar(t.connection.storageError, 'error');
    }
    await syncKeyStatus();
  }, [showSnackbar, syncKeyStatus, t.connection.storageError]);

  const clearLocalKeys = useCallback(async () => {
    const store = credentialStoreRef.current;
    if (!store) return;
    try {
      await store.clearLocalKeys();
      showSnackbar(t.connection.keyClearedToast);
    } catch {
      showSnackbar(t.connection.storageError, 'error');
    }
    await syncKeyStatus();
  }, [showSnackbar, syncKeyStatus, t.connection.keyClearedToast, t.connection.storageError]);

  // Clean up USB connection on page unload
  useEffect(() => {
    return () => {
      generationRef.current += 1;
      attemptRef.current?.abort();
      unsubDisconnectRef.current?.();
      const current = clientRef.current;
      if (current && !current.isDisconnected) {
        void current.disconnect();
      }
    };
  }, []);

  const value = useMemo<AdbContextValue>(
    () => ({
      capability,
      phase,
      client,
      overview,
      overviewLoading,
      error,
      keyStatus,
      selectedUserId,
      setSelectedUserId,
      connectUsbDevice,
      ...(__LYXII_ENABLE_MOCK__ ? { connectMockDevice } : {}),
      disconnectDevice,
      refreshOverview,
      setKeyPersistenceMode,
      clearLocalKeys,
    }),
    [
      capability,
      phase,
      client,
      overview,
      overviewLoading,
      error,
      keyStatus,
      selectedUserId,
      connectUsbDevice,
      connectMockDevice,
      disconnectDevice,
      refreshOverview,
      setKeyPersistenceMode,
      clearLocalKeys,
    ],
  );

  return <AdbContext.Provider value={value}>{children}</AdbContext.Provider>;
}

export function useAdb(): AdbContextValue {
  const ctx = useContext(AdbContext);
  if (!ctx) {
    throw new Error('useAdb must be used within AdbProvider');
  }
  return ctx;
}
