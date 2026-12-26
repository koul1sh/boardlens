import { DEFAULT_SETTINGS, type LastSession, type Settings } from '../shared/types';

const SETTINGS_KEY = 'boardlens.settings.v1';
const LAST_SESSION_KEY = 'boardlens.lastSession.v1';

function storageAvailable(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.storage?.local;
}

function localFallback(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

async function readKey(key: string): Promise<unknown> {
  if (storageAvailable()) {
    try {
      const value = await chrome.storage.local.get(key);
      return value[key];
    } catch {
      // Fall through to localStorage.
    }
  }
  const fallback = localFallback();
  if (!fallback) return undefined;
  try {
    const raw = fallback.getItem(key);
    return raw === null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

async function writeKey(key: string, value: unknown): Promise<void> {
  if (storageAvailable()) {
    try {
      await chrome.storage.local.set({ [key]: value });
      return;
    } catch {
      // Fall through to localStorage when the extension store is unavailable.
    }
  }
  const fallback = localFallback();
  if (!fallback) return;
  try {
    if (value === undefined) fallback.removeItem(key);
    else fallback.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be full or blocked; settings are a convenience, not critical.
  }
}

/** Merge stored values over defaults, dropping unknown enum values. */
export function sanitizeSettings(raw: unknown): Settings {
  const input = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const threshold = typeof input.confidenceThreshold === 'number' && Number.isFinite(input.confidenceThreshold)
    ? Math.min(0.99, Math.max(0.5, input.confidenceThreshold))
    : DEFAULT_SETTINGS.confidenceThreshold;
  const themes = ['system', 'light', 'dark'] as const;
  const platforms = ['lichess', 'chesscom'] as const;
  const difficulties = ['beginner', 'casual', 'club', 'expert', 'master'] as const;
  const colors = ['w', 'b'] as const;
  const pieceSets = ['chessnut', 'cburnett', 'merida'] as const;
  return {
    theme: themes.includes(input.theme as Settings['theme']) ? (input.theme as Settings['theme']) : DEFAULT_SETTINGS.theme,
    confidenceThreshold: threshold,
    defaultPlatform: platforms.includes(input.defaultPlatform as Settings['defaultPlatform'])
      ? (input.defaultPlatform as Settings['defaultPlatform'])
      : DEFAULT_SETTINGS.defaultPlatform,
    difficulty: difficulties.includes(input.difficulty as Settings['difficulty'])
      ? (input.difficulty as Settings['difficulty'])
      : DEFAULT_SETTINGS.difficulty,
    playerColor: colors.includes(input.playerColor as Settings['playerColor'])
      ? (input.playerColor as Settings['playerColor'])
      : DEFAULT_SETTINGS.playerColor,
    pieceSet: pieceSets.includes(input.pieceSet as Settings['pieceSet'])
      ? (input.pieceSet as Settings['pieceSet'])
      : DEFAULT_SETTINGS.pieceSet,
  };
}

export async function loadSettings(): Promise<Settings> {
  return sanitizeSettings(await readKey(SETTINGS_KEY));
}

export async function saveSettings(settings: Settings): Promise<Settings> {
  const clean = sanitizeSettings(settings);
  await writeKey(SETTINGS_KEY, clean);
  return clean;
}

export async function loadLastSession(): Promise<LastSession | null> {
  const raw = await readKey(LAST_SESSION_KEY);
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.fen !== 'string') return null;
  return {
    fen: record.fen,
    orientation: record.orientation === 'black' ? 'black' : 'white',
    updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : 0,
    sourceLabel: typeof record.sourceLabel === 'string' ? record.sourceLabel : undefined,
  };
}

export async function saveLastSession(session: LastSession): Promise<void> {
  await writeKey(LAST_SESSION_KEY, session);
}

export async function clearLastSession(): Promise<void> {
  await writeKey(LAST_SESSION_KEY, undefined);
}
