import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { Locale } from '../adb/types';
import { en } from './en';
import { zhCN, type TranslationSchema } from './zh-CN';

const STORAGE_KEY = 'lyxii-adb:locale';

function detectInitialLocale(): Locale {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh-CN' || saved === 'en') {
      return saved;
    }
  } catch {
    // ignore storage restrictions
  }
  if (typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')) {
    return 'zh-CN';
  }
  return 'en';
}

interface I18nContextValue {
  locale: Locale;
  t: TranslationSchema;
  setLocale: (next: Locale) => void;
  toggleLocale: () => void;
  fmt: (template: string, params: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // ignore
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
  }, []);

  const toggleLocale = useCallback(() => {
    setLocaleState((prev) => (prev === 'zh-CN' ? 'en' : 'zh-CN'));
  }, []);

  const fmt = useCallback(
    (template: string, params: Record<string, string | number>) =>
      template.replace(/\{(\w+)\}/g, (_, key: string) =>
        key in params ? String(params[key]) : `{${key}}`,
      ),
    [],
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      locale,
      t: locale === 'zh-CN' ? zhCN : en,
      setLocale,
      toggleLocale,
      fmt,
    }),
    [locale, setLocale, toggleLocale, fmt],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
}
