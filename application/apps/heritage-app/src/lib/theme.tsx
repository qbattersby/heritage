/* Modified 2026-12-26 for the private family browser. AGPL-3.0-only. */
import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';

export type Preference = 'light' | 'system' | 'dark';
const key = 'heritage-theme';
const legacyKey = 'heirloom-theme';
const preference = (value?: string | null): Preference =>
  value === 'system' || value === 'dark' ? value : 'light';
function readKey(name: string): string | null {
  try { return localStorage.getItem(name); } catch { return null; }
}
function readPreference(): Preference {
  const stored = readKey(key);
  return preference(stored !== null ? stored : readKey(legacyKey));
}
function savePreference(value: Preference): void {
  try { localStorage.setItem(key, value); } catch { /* In-memory preference only. */ }
}
function affectsPreference(eventKey: string | null): boolean {
  return eventKey === null || eventKey === key || eventKey === legacyKey;
}
function eventPreference(event: StorageEvent): Preference {
  if (event.key === key)
    return event.newValue !== null ? preference(event.newValue) : preference(readKey(legacyKey));
  if (event.key === legacyKey) {
    const current = readKey(key);
    return preference(current !== null ? current : event.newValue);
  }
  return preference(event.newValue);
}
const media = window.matchMedia('(prefers-color-scheme: dark)');

const ThemeContext = createContext<{
  mode: Preference;
  dark: boolean;
  choose(mode: Preference): void;
} | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Preference>(() => {
    const initial = document.documentElement.dataset.preference;
    return initial ? preference(initial) : readPreference();
  });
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
      if (affectsPreference(e.key)) setMode(eventPreference(e));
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
    savePreference(value);
  }
  return <ThemeContext.Provider value={{ mode, dark, choose }}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used within ThemeProvider');
  return value;
}
