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
import { useAdb } from './adb-context';

export interface TransferRunnerHooks {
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
  runner: (hooks: TransferRunnerHooks) => Promise<void>;
  retryable?: boolean;
}

interface TransferContextValue {
  tasks: readonly TransferTask[];
  activeCount: number;
  drawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
  toggleDrawer: () => void;
  runTransfer: (input: StartTransferInput) => Promise<void>;
  cancelTransfer: (taskId: string) => void;
  retryTransfer: (taskId: string) => void;
  clearFinished: () => void;
}

const TransferContext = createContext<TransferContextValue | null>(null);

export function TransferProvider({ children }: { children: ReactNode }) {
  const { client } = useAdb();
  const [tasks, setTasks] = useState<TransferTask[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const controllersRef = useRef(new Map<string, AbortController>());
  const retryInputsRef = useRef(new Map<string, StartTransferInput>());
  const speedStateRef = useRef(
    new Map<string, { lastTime: number; lastBytes: number; emaSpeed: number }>(),
  );
  const activeSessionId = client?.transportInfo.sessionId ?? null;

  // Automatically abort running transfers if the device disconnects or switches
  useEffect(() => {
    for (const [taskId, controller] of controllersRef.current.entries()) {
      const task = tasks.find((item) => item.id === taskId);
      if (task && task.status === 'running' && task.sessionId !== activeSessionId) {
        controller.abort(new DOMException('Device disconnected', 'AbortError'));
      }
    }
  }, [activeSessionId, tasks]);

  const executeTask = useCallback(
    async (taskId: string, sessionId: string, input: StartTransferInput) => {
      const controller = new AbortController();
      controllersRef.current.set(taskId, controller);
      speedStateRef.current.set(taskId, {
        lastTime: performance.now(),
        lastBytes: 0,
        emaSpeed: 0,
      });

      const reportProgress: TransferRunnerHooks['reportProgress'] = (update) => {
        const now = performance.now();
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
        await input.runner({ signal: controller.signal, reportProgress });
        setTasks((current) =>
          current.map((t) =>
            t.id === taskId
              ? {
                  ...t,
                  status: 'completed',
                  completedFiles: t.totalFiles,
                  transferredBytes: Math.max(t.transferredBytes, t.totalBytes),
                  etaSeconds: 0,
                  finishedAt: Date.now(),
                }
              : t,
          ),
        );
      } catch (err) {
        const normalized = normalizeAdbError(err);
        const isCancelled = normalized.code === 'ABORTED' || controller.signal.aborted;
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
      } finally {
        controllersRef.current.delete(taskId);
        speedStateRef.current.delete(taskId);
      }
    },
    [activeSessionId],
  );

  const runTransfer = useCallback(
    async (input: StartTransferInput) => {
      if (!activeSessionId) {
        return;
      }
      const id = `tx-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
      const initialTask: TransferTask = {
        id,
        sessionId: activeSessionId,
        direction: input.direction,
        label: input.label,
        destination: input.destination,
        status: 'running',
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
      setTasks((prev) => [initialTask, ...prev.slice(0, 29)]);
      setDrawerOpen(true);

      await executeTask(id, activeSessionId, input);
    },
    [activeSessionId, executeTask],
  );

  const cancelTransfer = useCallback((taskId: string) => {
    const controller = controllersRef.current.get(taskId);
    if (controller) {
      controller.abort(new DOMException('Cancelled by user', 'AbortError'));
    }
  }, []);

  const retryTransfer = useCallback(
    (taskId: string) => {
      const savedInput = retryInputsRef.current.get(taskId);
      if (!savedInput || !activeSessionId) {
        return;
      }
      const existing = tasks.find((t) => t.id === taskId);
      if (!existing || existing.sessionId !== activeSessionId) {
        return;
      }
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? {
                ...t,
                status: 'running',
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
    setTasks((prev) => {
      const remaining = prev.filter((t) => t.status === 'running' || t.status === 'queued');
      const keepIds = new Set(remaining.map((t) => t.id));
      for (const id of Array.from(retryInputsRef.current.keys())) {
        if (!keepIds.has(id)) {
          retryInputsRef.current.delete(id);
        }
      }
      return remaining;
    });
  }, []);

  const toggleDrawer = useCallback(() => {
    setDrawerOpen((prev) => !prev);
  }, []);

  const activeCount = useMemo(
    () => tasks.filter((t) => t.status === 'running' || t.status === 'queued').length,
    [tasks],
  );

  const value = useMemo(
    () => ({
      tasks,
      activeCount,
      drawerOpen,
      setDrawerOpen,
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
      toggleDrawer,
      runTransfer,
      cancelTransfer,
      retryTransfer,
      clearFinished,
    ],
  );

  return <TransferContext.Provider value={value}>{children}</TransferContext.Provider>;
}

export function useTransfers(): TransferContextValue {
  const ctx = useContext(TransferContext);
  if (!ctx) {
    throw new Error('useTransfers must be used within TransferProvider');
  }
  return ctx;
}
