import type { PendingCapture } from '../shared/types';

const CAPTURE_KEY = 'boardlens.captures.v1';
const MAX_CAPTURES = 3;

let memoryCaptures: PendingCapture[] = [];

function hasSessionStorage(): boolean {
  return typeof chrome !== 'undefined' && !!chrome.storage?.session;
}

async function readAll(): Promise<PendingCapture[]> {
  if (!hasSessionStorage()) return memoryCaptures;
  try {
    const stored = await chrome.storage.session.get(CAPTURE_KEY);
    const value = stored[CAPTURE_KEY];
    return Array.isArray(value) ? (value as PendingCapture[]) : [];
  } catch {
    return memoryCaptures;
  }
}

async function writeAll(captures: PendingCapture[]): Promise<void> {
  memoryCaptures = captures;
  if (!hasSessionStorage()) return;
  await chrome.storage.session.set({ [CAPTURE_KEY]: captures });
}

/** Save a capture and keep only the three most recent (session memory only). */
export async function saveCapture(capture: PendingCapture): Promise<void> {
  const existing = await readAll();
  const next = [capture, ...existing.filter((item) => item.id !== capture.id)].slice(0, MAX_CAPTURES);
  await writeAll(next);
}

export async function getCapture(id: string): Promise<PendingCapture | null> {
  const all = await readAll();
  return all.find((item) => item.id === id) ?? null;
}

export async function getLatestCapture(): Promise<PendingCapture | null> {
  const all = await readAll();
  return all[0] ?? null;
}

export async function clearCapture(id?: string): Promise<void> {
  if (!id) {
    await writeAll([]);
    return;
  }
  const all = await readAll();
  await writeAll(all.filter((item) => item.id !== id));
}

export function createCaptureId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `cap-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Test helper: reset the in-memory fallback store. */
export function resetCaptureStoreForTests(): void {
  memoryCaptures = [];
}
