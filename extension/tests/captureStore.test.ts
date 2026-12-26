import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCapture,
  createCaptureId,
  getCapture,
  getLatestCapture,
  resetCaptureStoreForTests,
  saveCapture,
} from '../src/services/captureStore';
import type { PendingCapture } from '../src/shared/types';

function capture(id: string, label = id): PendingCapture {
  return {
    id,
    dataUrl: 'data:image/png;base64,AAAA',
    width: 800,
    height: 600,
    source: { kind: 'viewport', label },
    capturedAt: Date.now(),
  };
}

beforeEach(() => {
  resetCaptureStoreForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetCaptureStoreForTests();
});

describe('capture store without chrome.storage', () => {
  it('stores captures in memory and returns the latest first', async () => {
    await saveCapture(capture('a'));
    await saveCapture(capture('b'));
    expect((await getCapture('a'))?.id).toBe('a');
    expect((await getCapture('b'))?.id).toBe('b');
    expect((await getLatestCapture())?.id).toBe('b');
    await saveCapture(capture('c'));
    expect((await getLatestCapture())?.id).toBe('c');
  });

  it('moves an existing capture back to the front instead of duplicating it', async () => {
    await saveCapture(capture('a'));
    await saveCapture(capture('b'));
    await saveCapture(capture('a', 'updated'));
    expect((await getLatestCapture())?.source.label).toBe('updated');
    expect((await getCapture('a'))?.source.label).toBe('updated');
  });

  it('keeps only the three most recent captures', async () => {
    for (const id of ['a', 'b', 'c', 'd']) await saveCapture(capture(id));
    expect(await getCapture('a')).toBeNull();
    expect((await getLatestCapture())?.id).toBe('d');
    expect(await getCapture('b')).not.toBeNull();
    expect(await getCapture('c')).not.toBeNull();
  });

  it('returns null for unknown ids and an empty store', async () => {
    expect(await getCapture('missing')).toBeNull();
    expect(await getLatestCapture()).toBeNull();
  });

  it('clears one capture or the whole store', async () => {
    await saveCapture(capture('a'));
    await saveCapture(capture('b'));
    await clearCapture('a');
    expect(await getCapture('a')).toBeNull();
    expect((await getLatestCapture())?.id).toBe('b');
    await clearCapture();
    expect(await getLatestCapture()).toBeNull();
  });
});

describe('capture store with chrome.storage.session', () => {
  function installSessionStorage() {
    const backing = new Map<string, unknown>();
    vi.stubGlobal('chrome', {
      storage: {
        session: {
          get: async (key: string) => {
            const result: Record<string, unknown> = {};
            if (backing.has(key)) result[key] = backing.get(key);
            return result;
          },
          set: async (items: Record<string, unknown>) => {
            for (const [key, value] of Object.entries(items)) backing.set(key, value);
          },
        },
      },
    });
    return backing;
  }

  it('persists captures into session storage', async () => {
    const backing = installSessionStorage();
    resetCaptureStoreForTests();
    await saveCapture(capture('persisted'));
    const stored = backing.get('boardlens.captures.v1') as PendingCapture[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.id).toBe('persisted');
    expect((await getLatestCapture())?.id).toBe('persisted');
  });

  it('supports clearing in session storage', async () => {
    installSessionStorage();
    resetCaptureStoreForTests();
    await saveCapture(capture('a'));
    await saveCapture(capture('b'));
    await clearCapture('a');
    expect(await getCapture('a')).toBeNull();
    await clearCapture();
    expect(await getLatestCapture()).toBeNull();
  });
});

describe('createCaptureId', () => {
  it('produces unique ids', () => {
    const ids = new Set(Array.from({ length: 50 }, () => createCaptureId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(typeof id).toBe('string');
  });
});
