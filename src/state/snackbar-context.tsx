import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export interface SnackbarMessage {
  id: number;
  text: string;
  tone: 'default' | 'error';
}

interface SnackbarContextValue {
  messages: readonly SnackbarMessage[];
  showSnackbar: (text: string, tone?: 'default' | 'error') => void;
  dismissSnackbar: (id: number) => void;
}

const SnackbarContext = createContext<SnackbarContextValue | null>(null);

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [messages, setMessages] = useState<SnackbarMessage[]>([]);
  const seqRef = useRef(0);

  const dismissSnackbar = useCallback((id: number) => {
    setMessages((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showSnackbar = useCallback(
    (text: string, tone: 'default' | 'error' = 'default') => {
      const id = ++seqRef.current;
      setMessages((prev) => [...prev.slice(-2), { id, text, tone }]);
      window.setTimeout(() => {
        dismissSnackbar(id);
      }, tone === 'error' ? 5200 : 3400);
    },
    [dismissSnackbar],
  );

  const value = useMemo(
    () => ({ messages, showSnackbar, dismissSnackbar }),
    [messages, showSnackbar, dismissSnackbar],
  );

  return <SnackbarContext.Provider value={value}>{children}</SnackbarContext.Provider>;
}

export function useSnackbar(): SnackbarContextValue {
  const ctx = useContext(SnackbarContext);
  if (!ctx) {
    throw new Error('useSnackbar must be used within SnackbarProvider');
  }
  return ctx;
}
