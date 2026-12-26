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
import { assetUrl } from '../utils/asset';
import { readImageFile } from '../utils/image';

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
    <div className="w-[360px] bg-page text-ink">
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={onFileInput} tabIndex={-1} aria-hidden="true" />

      <header className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <img src={assetUrl('icons/logo.svg')} alt="" className="h-10 w-10 rounded-xl shadow-sm" aria-hidden="true" />
        <div className="leading-tight">
          <p className="text-base font-extrabold tracking-tight">BoardLens</p>
          <p className="text-[11px] font-semibold text-muted">Any board, playable.</p>
        </div>
        <span className="chip ml-auto bg-accent/60 text-accent-ink">On-device</span>
      </header>

      <div className="flex flex-col gap-2 px-4">
        <button type="button" className="btn btn-primary w-full justify-start gap-3 py-3 text-left" disabled={disabled} onClick={() => void captureViewport()}>
          <MonitorUp className="h-5 w-5 shrink-0" aria-hidden="true" />
          <span className="flex min-w-0 flex-col">
            <span className="text-sm font-extrabold">Capture visible tab</span>
            <span className="text-[11px] font-medium leading-snug opacity-75">Screenshot this page and find the chessboard on it</span>
          </span>
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-secondary justify-start gap-2" disabled={disabled} onClick={() => void startPicker('elements')}>
            <MousePointerClick className="h-4 w-4 shrink-0 text-accent-strong" aria-hidden="true" />
            Pick board
          </button>
          <button type="button" className="btn btn-secondary justify-start gap-2" disabled={disabled} onClick={() => void startPicker('region')}>
            <Crop className="h-4 w-4 shrink-0 text-accent-strong" aria-hidden="true" />
            Select region
          </button>
        </div>
        <p className="text-[11px] leading-relaxed text-muted">
          <strong className="font-bold text-ink">Pick board</strong> highlights board-like elements on the page — including
          YouTube video frames. <strong className="font-bold text-ink">Select region</strong> lets you drag a box around
          anything.
        </p>
      </div>

      <div className="my-3 flex items-center gap-2 px-4">
        <span className="h-px flex-1 bg-line" />
        <span className="label">or use an image</span>
        <span className="h-px flex-1 bg-line" />
      </div>

      <div className="flex flex-col gap-2 px-4">
        <button type="button" className="btn btn-secondary w-full" disabled={disabled} onClick={() => fileInputRef.current?.click()}>
          <ImagePlus className="h-4 w-4" aria-hidden="true" />
          Upload an image
        </button>
        <p className="text-center text-[11px] text-muted">
          …or press <span className="kbd">Ctrl</span> + <span className="kbd">V</span> to paste a screenshot
        </p>
      </div>

      {(error || info || busy) && (
        <div className="mt-3 px-4" aria-live="polite">
          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-semibold leading-relaxed text-danger">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {error}
            </p>
          )}
          {!error && (busy || info) && (
            <p className="flex items-center gap-2 rounded-xl bg-surface-2 px-3 py-2 text-xs font-semibold text-muted">
              <span className="h-2 w-2 animate-pulse rounded-full bg-accent-strong" aria-hidden="true" />
              {busy ?? info}
            </p>
          )}
        </div>
      )}

      <footer className="mt-3 flex items-center justify-between gap-2 border-t border-line px-4 py-2.5">
        <button type="button" className="btn btn-ghost btn-sm" disabled={disabled} onClick={() => void openWorkspace()}>
          <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          Open workspace
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={cycleTheme}
          aria-label={`Theme: ${settings.theme}. Click to change.`}
          title={`Theme: ${settings.theme}`}
        >
          <ThemeIcon className="h-3.5 w-3.5" aria-hidden="true" />
          {settings.theme === 'system' ? 'System' : settings.theme === 'light' ? 'Light' : 'Dark'}
        </button>
      </footer>
    </div>
  );
}
