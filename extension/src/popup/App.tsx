import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import {
  Crop,
  ImagePlus,
  Info,
  Maximize2,
  Monitor,
  MonitorUp,
  Moon,
  MousePointerClick,
  Sun,
} from 'lucide-react';
import type { BackgroundResponse, PopupToBackground, WorkspaceBackgroundResponse } from '../shared/messages';
import type { PendingCapture, Settings } from '../shared/types';
import { useSettings } from '../hooks/useSettings';
import { useAppliedTheme } from '../hooks/useTheme';
import { createCaptureId, saveCapture } from '../services/captureStore';
import { readImageFile } from '../utils/image';
import { BauhausTileStrip, BrandMark } from '../components/BauhausBrand';

function sendMessage<T>(message: PopupToBackground | { type: 'BOARDLENS_OPEN_WORKSPACE' }): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(message, (response: T | undefined) => {
        const lastError = chrome.runtime.lastError;
        if (lastError) {
          reject(new Error(lastError.message ?? 'The extension background worker did not respond.'));
          return;
        }
        if (response === undefined) {
          reject(new Error('The extension background worker did not respond.'));
          return;
        }
        resolve(response);
      });
    } catch (error) {
      reject(error instanceof Error ? error : new Error('Could not contact the extension background worker.'));
    }
  });
}

async function activeTabId(): Promise<number> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id === undefined) throw new Error('No active tab was found.');
  return tab.id;
}

const THEME_ORDER: Array<Settings['theme']> = ['system', 'light', 'dark'];

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export default function App() {
  const { settings, update } = useSettings();
  useAppliedTheme(settings.theme);

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const openCaptureInWorkspace = useCallback(async (capture: PendingCapture) => {
    await saveCapture(capture);
    const url = `${chrome.runtime.getURL('workspace.html')}?capture=${encodeURIComponent(capture.id)}`;
    await chrome.tabs.create({ url });
    window.close();
  }, []);

  const handleFile = useCallback(
    async (file: File) => {
      setError(null);
      setInfo(null);
      setBusy('Preparing image…');
      try {
        const normalized = await readImageFile(file);
        const capture: PendingCapture = {
          id: createCaptureId(),
          dataUrl: normalized.dataUrl,
          width: normalized.width,
          height: normalized.height,
          source: { kind: 'file', label: file.name || 'Pasted image' },
          capturedAt: Date.now(),
        };
        await openCaptureInWorkspace(capture);
      } catch (caught) {
        if (!alive.current) return;
        setError(errorText(caught, 'That image could not be read.'));
        setBusy(null);
      }
    },
    [openCaptureInWorkspace],
  );

  const onFileInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) void handleFile(file);
    },
    [handleFile],
  );

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void handleFile(file);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleFile]);

  const captureViewport = useCallback(async () => {
    setError(null);
    setInfo(null);
    setBusy('Taking a screenshot…');
    try {
      const tabId = await activeTabId();
      const response = await sendMessage<BackgroundResponse>({ type: 'START_VIEWPORT_CAPTURE', tabId });
      if (!response.ok) throw new Error(response.error);
      setInfo('Opening the workspace…');
      window.close();
    } catch (caught) {
      if (!alive.current) return;
      setError(errorText(caught, 'The visible tab could not be captured.'));
      setBusy(null);
    }
  }, []);

  const startPicker = useCallback(async (mode: 'elements' | 'region') => {
    setError(null);
    setInfo(null);
    setBusy(mode === 'region' ? 'Preparing the region selector…' : 'Finding boards on this page…');
    try {
      const tabId = await activeTabId();
      const response = await sendMessage<BackgroundResponse>({ type: 'START_PICKER', tabId, mode });
      if (!response.ok) throw new Error(response.error);
      // The page overlay now takes over; closing the popup lets the user click.
      window.close();
    } catch (caught) {
      if (!alive.current) return;
      setError(errorText(caught, 'BoardLens cannot read this page. Try a regular website or upload an image instead.'));
      setBusy(null);
    }
  }, []);

  const openWorkspace = useCallback(async () => {
    setError(null);
    try {
      const response = await sendMessage<WorkspaceBackgroundResponse>({ type: 'BOARDLENS_OPEN_WORKSPACE' });
      if (!response.ok) throw new Error(response.error);
      window.close();
    } catch (caught) {
      if (!alive.current) return;
      setError(errorText(caught, 'The workspace could not be opened.'));
    }
  }, []);

  const cycleTheme = useCallback(() => {
    const index = THEME_ORDER.indexOf(settings.theme);
    update({ theme: THEME_ORDER[(index + 1) % THEME_ORDER.length]! });
  }, [settings.theme, update]);

  const ThemeIcon = settings.theme === 'dark' ? Moon : settings.theme === 'light' ? Sun : Monitor;
  const disabled = busy !== null;

  return (
    <div className="w-[370px] bg-page text-ink">
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={onFileInput} tabIndex={-1} aria-hidden="true" />

      <header className="flex items-center justify-between gap-2 px-5 pt-4 pb-2">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-8 w-8" />
          <span className="display-title text-xl tracking-wide text-ink">BoardLens</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="btn btn-ghost btn-sm px-2.5"
            onClick={cycleTheme}
            aria-label={`Theme: ${settings.theme}. Click to change.`}
            title={`Theme: ${settings.theme}`}
          >
            <ThemeIcon className="h-3.5 w-3.5" aria-hidden="true" />
            {settings.theme === 'system' ? 'System' : settings.theme === 'light' ? 'Light' : 'Dark'}
          </button>
        </div>
      </header>

      <div className="px-5 pt-3 pb-4 text-center">
        <h1 className="display-title text-[2.5rem] text-lilac">
          Any board.
          <br />
          Playable.
        </h1>
        <p className="mx-auto mt-2.5 max-w-[260px] text-xs font-medium leading-relaxed text-pine">
          Capture any chessboard from your screen or upload a photo to analyze and play on-device.
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            className="btn btn-accent flex-1 py-2.5"
            disabled={disabled}
            onClick={() => void captureViewport()}
          >
            <MonitorUp className="h-4 w-4 shrink-0" aria-hidden="true" />
            Capture visible tab
          </button>
          <button
            type="button"
            className="btn btn-kelly flex-1 py-2.5"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
          >
            <ImagePlus className="h-4 w-4 shrink-0" aria-hidden="true" />
            Upload an image
          </button>
        </div>

        <div className="mt-2.5 grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-secondary btn-sm justify-center gap-1.5" disabled={disabled} onClick={() => void startPicker('elements')}>
            <MousePointerClick className="h-3.5 w-3.5 shrink-0 text-cobalt" aria-hidden="true" />
            Pick board
          </button>
          <button type="button" className="btn btn-secondary btn-sm justify-center gap-1.5" disabled={disabled} onClick={() => void startPicker('region')}>
            <Crop className="h-3.5 w-3.5 shrink-0 text-pine" aria-hidden="true" />
            Select region
          </button>
        </div>

        <p className="mt-3 text-[11px] text-muted">
          Or press <span className="kbd">Ctrl</span> + <span className="kbd">V</span> to paste ·{' '}
          <button
            type="button"
            className="font-bold text-ink underline decoration-line-strong underline-offset-2 hover:text-pine disabled:opacity-40"
            disabled={disabled}
            onClick={() => void openWorkspace()}
          >
            <Maximize2 className="mr-1 inline h-3 w-3 align-[-2px]" aria-hidden="true" />
            Open workspace
          </button>
        </p>
      </div>

      {(error || info || busy) && (
        <div className="px-5 pb-3" aria-live="polite">
          {error && (
            <p role="alert" className="flex items-start gap-2 border border-danger/40 bg-danger-soft px-3 py-2 text-xs font-semibold leading-relaxed text-danger">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {error}
            </p>
          )}
          {!error && (busy || info) && (
            <p className="flex items-center gap-2 bg-surface-2 px-3 py-2 text-xs font-semibold text-muted">
              <span className="h-2 w-2 animate-pulse rounded-full bg-kelly" aria-hidden="true" />
              {busy ?? info}
            </p>
          )}
        </div>
      )}

      <BauhausTileStrip className="h-14" />
    </div>
  );
}
