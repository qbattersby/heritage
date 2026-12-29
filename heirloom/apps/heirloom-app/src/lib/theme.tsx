/* Modified 2026-12-26 for the private family browser. AGPL-3.0-only. */
import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';

export type Preference = 'light' | 'system' | 'dark';
const key = 'heirloom-theme';
const preference = (value?: string | null): Preference =>
  value === 'system' || value === 'dark' ? value : 'light';
const media = window.matchMedia('(prefers-color-scheme: dark)');

const ThemeContext = createContext<{
  mode: Preference;
  dark: boolean;
  choose(mode: Preference): void;
} | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState(() => preference(document.documentElement.dataset.preference));
  const [systemDark, setSystemDark] = useState(media.matches);
  const dark = mode === 'dark' || (mode === 'system' && systemDark);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.preference = mode;
    root.classList.toggle('dark', dark);
    const meta = document.querySelector<HTMLMetaElement>('meta[name=theme-color]');
    if (meta) meta.content = dark ? '#111a26' : '#f8f5ef';
  }, [dark, mode]);
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === key || e.key === null) setMode(preference(e.newValue));
    }
    const update = () => setSystemDark(media.matches);
    update();
    window.addEventListener('storage', sync);
    media.addEventListener('change', update);
    return () => {
      window.removeEventListener('storage', sync);
      media.removeEventListener('change', update);
    };
  }, []);
  function choose(value: Preference) {
    setMode(value);
    try { localStorage.setItem(key, value); } catch { /* In-memory preference only. */ }
  }
  return <ThemeContext.Provider value={{ mode, dark, choose }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used within ThemeProvider');
  return value;
}
