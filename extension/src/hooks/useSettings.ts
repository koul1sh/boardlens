import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, type Settings } from '../shared/types';
import { loadSettings, sanitizeSettings, saveSettings } from '../services/settings';

export interface UseSettings {
  settings: Settings;
  loaded: boolean;
  update: (patch: Partial<Settings>) => void;
}

/** Load persisted settings once and write changes back as the user makes them. */
export function useSettings(): UseSettings {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    loadSettings()
      .then((stored) => {
        if (alive.current) setSettings(stored);
      })
      .finally(() => {
        if (alive.current) setLoaded(true);
      });
    return () => {
      alive.current = false;
    };
  }, []);

  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((previous) => {
      const next = sanitizeSettings({ ...previous, ...patch });
      void saveSettings(next);
      return next;
    });
  }, []);

  return { settings, loaded, update };
}
