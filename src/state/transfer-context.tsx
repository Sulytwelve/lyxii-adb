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
import { normalizeAdbError } from '../adb/errors';
import type { TransferDirection, TransferTask } from '../adb/types';
import type { ConflictResolver } from '../adb/services/files';
import { ConflictDialog, type PendingConflict } from '../features/files/ConflictDialog';
import { useAdb } from './adb-context';

export interface TransferRunnerHooks {
  resolveConflict: ConflictResolver;
  signal: AbortSignal;
  reportProgress: (update: {
    currentFileName: string;
    completedFiles: number;
    totalFiles: number;
    transferredBytes: number;
    totalBytes: number;
  }) => void;
}

export interface StartTransferInput {
  direction: TransferDirection;
  label: string;
  destination: string;
  totalFiles: number;
  totalBytes: number;
  runner: (hooks: TransferRunnerHooks) => Promise<void | { skipped: number }>;
  retryable?: boolean;
}

interface TransferContextValue {
  tasks: readonly TransferTask[];
  activeCount: number;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  setDrawerHovering: (hovering: boolean) => void;
  toggleDrawer: () => void;
  runTransfer: (input: StartTransferInput) => Promise<boolean>;
  cancelTransfer: (taskId: string) => void;
  retryTransfer: (taskId: string) => void;
  clearFinished: () => void;
}

const AUTO_CLOSE_DELAY_MS = 2200;

const TransferContext = createContext<TransferContextValue | null>(null);

export function TransferProvider({ children }: { children: ReactNode }) {
  const { client } = useAdb();
  const [tasks, setTasks] = useState<TransferTask[]>([]);
  const [drawerOpen, setDrawerOpenState] = useState(false);
  const [drawerHovering, setDrawerHovering] = useState(false);
  const [pendingAutoClose, setPendingAutoClose] = useState(false);

  const controllersRef = useRef(new Map<string, AbortController>());
  const retryInputsRef = useRef(new Map<string, StartTransferInput>());
  const speedStateRef = useRef(
    new Map<string, { lastTime: number; lastBytes: number; emaSpeed: number }>(),
  );
  const autoCloseEligibleRef = useRef(false);
  const batchHadFailureRef = useRef(false);
  const activeSessionId = client?.transportInfo.sessionId ?? null;

  const [conflict, setConflict] = useState<PendingConflict | null>(null);
  const tail = useRef(Promise.resolve());
  const mounted = useRef(false);
  // SessionWorkspace keys this provider by session. Conflict prompts and
  // retries must outlive page navigation, but never outlive the USB client.
  useEffect(() => {
    mounted.current = true;
    const controllers = controllersRef.current;
    const retries = retryInputsRef.current;
    return () => {
      mounted.current = false;
      for (const controller of controllers.values()) controller.abort();
      retries.clear();
    };
  }, []);

  useEffect(() => {
    const retained = new Set(tasks.filter(task => task.canRetry).map(task => task.id));
    for (const id of retryInputsRef.current.keys()) {
      if (!retained.has(id) && !controllersRef.current.has(id)) retryInputsRef.current.delete(id);
    }
  }, [tasks]);

  const executeTask = useCallback(
    async (taskId: string, sessionId: string, input: StartTransferInput) => {
      const controller = new AbortController();
      controllersRef.current.set(taskId, controller);
      const previous = tail.current;
      let release!: () => void;
      tail.current = new Promise<void>(resolve => { release = resolve; });
      const { signal } = controller;
      const resolveConflict: ConflictResolver = info => new Promise((resolve, reject) => {
        signal.throwIfAborted();
        const abort = () => { setConflict(null); reject(signal.reason); };
        signal.addEventListener('abort', abort, { once: true });
        setConflict({
          ...info,
          cancel: () => controller.abort(),
          resolve(decision) {
            signal.removeEventListener('abort', abort);
            setConflict(null);
            resolve(decision);
          },
        });
      });
      await previous;
      let lastReport = -Infinity;
      let lastFile = '';
      speedStateRef.current.set(taskId, {
        lastTime: performance.now(),
        lastBytes: 0,
        emaSpeed: 0,
      });

      const reportProgress: TransferRunnerHooks['reportProgress'] = (update) => {
        const now = performance.now();
        if (signal.aborted) return;
        if (now - lastReport < 80 && lastFile === update.currentFileName &&
            update.completedFiles < update.totalFiles) return;
        lastReport = now;
        lastFile = update.currentFileName;
        const prev = speedStateRef.current.get(taskId);
        let speed = prev?.emaSpeed ?? 0;
        if (prev) {
          const dt = (now - prev.lastTime) / 1000;
          const db = update.transferredBytes - prev.lastBytes;
          if (dt >= 0.18 && db >= 0) {
            const instant = db / dt;
            speed = speed > 0 ? speed * 0.65 + instant * 0.35 : instant;
            speedStateRef.current.set(taskId, {
              lastTime: now,
              lastBytes: update.transferredBytes,
              emaSpeed: speed,
            });
          }
        }
        const remaining = Math.max(0, update.totalBytes - update.transferredBytes);
        const eta = speed > 10 ? remaining / speed : null;

        setTasks((current) =>
          current.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  currentFileName: update.currentFileName,
                  completedFiles: update.completedFiles,
                  totalFiles: update.totalFiles,
                  transferredBytes: update.transferredBytes,
                  totalBytes: update.totalBytes,
                  speedBytesPerSec: speed,
                  etaSeconds: eta,
                }
              : t,
          ),
        );
      };

      try {
        signal.throwIfAborted();
        setTasks(current => current.map(t => t.id === taskId ? { ...t, status: 'running' } : t));
        const result = await input.runner({ signal, reportProgress, resolveConflict });
        signal.throwIfAborted();
        retryInputsRef.current.delete(taskId);
        setTasks((current) =>
          current.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: 'completed',
                  canRetry: false,
                  skipped: result?.skipped ?? 0,
                  completedFiles: t.totalFiles,
                  transferredBytes: result?.skipped ? t.transferredBytes : Math.max(t.transferredBytes, t.totalBytes),
                  etaSeconds: 0,
                  finishedAt: Date.now(),
                }
              : t,
          ),
        );
        return !result?.skipped;
      } catch (err) {
        const normalized = normalizeAdbError(err);
        const isCancelled = normalized.code === 'ABORTED' || controller.signal.aborted;
        if (!isCancelled) {
          batchHadFailureRef.current = true;
        }
        setTasks((current) =>
          current.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: isCancelled ? 'cancelled' : 'failed',
                  errorMessage: isCancelled ? null : normalized.message,
                  etaSeconds: null,
                  finishedAt: Date.now(),
                  canRetry: Boolean(input.retryable) && sessionId === activeSessionId,
                }
              : t,
          ),
        );
        return false;
      } finally {
        release();
        controllersRef.current.delete(taskId);
        speedStateRef.current.delete(taskId);
        if (
          mounted.current &&
          controllersRef.current.size === 0 &&
          autoCloseEligibleRef.current &&
          !batchHadFailureRef.current
        ) {
          setPendingAutoClose(true);
        }
      }
    },
    [activeSessionId],
  );

  const runTransfer = useCallback(
    async (input: StartTransferInput) => {
      if (!activeSessionId || !mounted.current || client?.isDisconnected) return false;
      const id = `tx-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const initialTask: TransferTask = {
        id,
        sessionId: activeSessionId,
        direction: input.direction,
        label: input.label,
        destination: input.destination,
        status: 'queued',
        totalFiles: input.totalFiles,
        completedFiles: 0,
        currentFileName: input.label,
        totalBytes: input.totalBytes,
        transferredBytes: 0,
        speedBytesPerSec: 0,
        etaSeconds: null,
        errorMessage: null,
        startedAt: Date.now(),
        finishedAt: null,
        canRetry: Boolean(input.retryable),
      };

      if (input.retryable) {
        retryInputsRef.current.set(id, input);
      }
      if (controllersRef.current.size === 0) {
        batchHadFailureRef.current = false;
      }
      autoCloseEligibleRef.current = true;
      setPendingAutoClose(false);
      setTasks((prev) => [initialTask, ...prev.filter((task, index) =>
        index < 29 || task.status === 'running' || task.status === 'queued')]);
      setDrawerOpenState(true);

      return executeTask(id, activeSessionId, input);
    },
    [activeSessionId, executeTask, client],
  );

  const cancelTransfer = useCallback((taskId: string) => {
    const controller = controllersRef.current.get(taskId);
    if (controller) {
      controller.abort(new DOMException('Cancelled by user', 'AbortError'));
      setTasks(prev => prev.map(t => t.id === taskId && t.status === 'queued'
        ? { ...t, status: 'cancelled', canRetry: false, finishedAt: Date.now() } : t));
    }
  }, []);

  const retryTransfer = useCallback(
    (taskId: string) => {
      const savedInput = retryInputsRef.current.get(taskId);
      if (!savedInput || !activeSessionId || controllersRef.current.has(taskId)) {
        return;
      }
      const existing = tasks.find((t) => t.id === taskId);
      if (!existing || existing.sessionId !== activeSessionId) {
        return;
      }
      if (controllersRef.current.size === 0) {
        batchHadFailureRef.current = false;
      }
      autoCloseEligibleRef.current = true;
      setPendingAutoClose(false);
      setDrawerOpenState(true);
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'queued',
                completedFiles: 0,
                transferredBytes: 0,
                speedBytesPerSec: 0,
                etaSeconds: null,
                errorMessage: null,
                startedAt: Date.now(),
                finishedAt: null,
              }
            : t,
        ),
      );
      void executeTask(taskId, activeSessionId, savedInput);
    },
    [activeSessionId, executeTask, tasks],
  );

  const clearFinished = useCallback(() => {
    setTasks(prev => prev.filter(t => t.status === 'running' || t.status === 'queued'));
  }, []);

  const setDrawerOpen = useCallback((open: boolean) => {
    autoCloseEligibleRef.current = false;
    setPendingAutoClose(false);
    if (!open) {
      setDrawerHovering(false);
    }
    setDrawerOpenState(open);
  }, []);

  const toggleDrawer = useCallback(() => {
    autoCloseEligibleRef.current = false;
    setPendingAutoClose(false);
    setDrawerOpenState((prev) => {
      if (prev) {
        setDrawerHovering(false);
      }
      return !prev;
    });
  }, []);

  const activeCount = useMemo(
    () => tasks.filter((t) => t.status === 'running' || t.status === 'queued').length,
    [tasks],
  );

  useEffect(() => {
    if (!drawerOpen || !pendingAutoClose || activeCount > 0 || drawerHovering) {
      return;
    }
    const timer = window.setTimeout(() => {
      autoCloseEligibleRef.current = false;
      setPendingAutoClose(false);
      setDrawerHovering(false);
      setDrawerOpenState(false);
    }, AUTO_CLOSE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [drawerOpen, pendingAutoClose, activeCount, drawerHovering]);

  const value = useMemo(
    () => ({
      tasks,
      activeCount,
      drawerOpen,
      setDrawerOpen,
      setDrawerHovering,
      toggleDrawer,
      runTransfer,
      cancelTransfer,
      retryTransfer,
      clearFinished,
    }),
    [
      tasks,
      activeCount,
      drawerOpen,
      setDrawerOpen,
      setDrawerHovering,
      toggleDrawer,
      runTransfer,
      cancelTransfer,
      retryTransfer,
      clearFinished,
    ],
  );

  return (
    <TransferContext.Provider value={value}>
      {children}
      {conflict && <ConflictDialog conflict={conflict} />}
    </TransferContext.Provider>
  );
}

export function useTransfers(): TransferContextValue {
  const ctx = useContext(TransferContext);
  if (!ctx) {
    throw new Error('useTransfers must be used within TransferProvider');
  }
  return ctx;
}
