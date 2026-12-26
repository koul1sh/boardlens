import { useEffect, useState } from 'react';
import type { Settings } from '../shared/types';

export type ResolvedTheme = 'light' | 'dark';

function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Resolve `system` against the OS preference and keep it in sync while it changes. */
export function useResolvedTheme(theme: Settings['theme']): ResolvedTheme {
  const [systemDark, setSystemDark] = useState(systemPrefersDark);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;
}

/** Apply the resolved theme to <html> so CSS variables and `dark:` utilities switch. */
export function useAppliedTheme(theme: Settings['theme']): ResolvedTheme {
  const resolved = useResolvedTheme(theme);
  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', resolved === 'dark');
    root.style.colorScheme = resolved;
  }, [resolved]);
  return resolved;
}
