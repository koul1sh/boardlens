import type {
  BackgroundResponse,
  BackgroundToContent,
  ContentToBackground,
  PopupToBackground,
  WorkspaceBackgroundResponse,
  WorkspaceToBackground,
} from '../shared/messages';
import type { PendingCapture } from '../shared/types';
import { clearCapture, createCaptureId, getCapture, saveCapture } from '../services/captureStore';
import { compressScreenshot, cropScreenshot } from '../services/crop';

type AnyMessage = PopupToBackground | ContentToBackground | WorkspaceToBackground | { type: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && 'type' in value;
}

async function openWorkspace(options: { captureId?: string; auto?: boolean; focusExisting?: boolean } = {}): Promise<number> {
  const base = chrome.runtime.getURL('workspace.html');
  if (options.focusExisting) {
    const existing = await chrome.tabs.query({ url: `${base}*` });
    const first = existing[0];
    if (first?.id !== undefined) {
      await chrome.tabs.update(first.id, { active: true });
      if (first.windowId !== undefined) await chrome.windows.update(first.windowId, { focused: true });
      return first.id;
    }
  }
  const params = new URLSearchParams();
  if (options.captureId) params.set('capture', options.captureId);
  if (options.auto) params.set('auto', '1');
  const query = params.toString();
  const tab = await chrome.tabs.create({ url: query ? `${base}?${query}` : base });
  return tab.id ?? -1;
}

async function captureViewport(windowId?: number): Promise<string> {
  const options: { format: 'jpeg' | 'png'; quality: number } = { format: 'jpeg', quality: 95 };
  return windowId === undefined
    ? chrome.tabs.captureVisibleTab(options)
    : chrome.tabs.captureVisibleTab(windowId, options);
}

async function handleViewportCapture(tabId: number): Promise<BackgroundResponse> {
  const tab = await chrome.tabs.get(tabId);
  const screenshot = await captureViewport(tab.windowId);
  const compressed = await compressScreenshot(screenshot, 2560);
  const capture: PendingCapture = {
    id: createCaptureId(),
    dataUrl: compressed.dataUrl,
    width: compressed.width,
    height: compressed.height,
    source: { kind: 'viewport', url: tab.url, title: tab.title, label: 'Visible viewport' },
    capturedAt: Date.now(),
  };
  await saveCapture(capture);
  await openWorkspace({ captureId: capture.id, auto: true });
  return { ok: true, captureId: capture.id };
}

async function startPicker(tabId: number, mode: 'elements' | 'region'): Promise<BackgroundResponse> {
  const tab = await chrome.tabs.get(tabId);
  const url = tab.url ?? '';
  if (/^(chrome|edge|about|chrome-extension|devtools):/i.test(url) || url.startsWith('https://chromewebstore.google.com')) {
    throw new Error('BoardLens cannot read this page. Try it on a regular website or open an image directly.');
  }
  await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
  const message: BackgroundToContent = { type: 'BOARDLENS_START_PICKER', mode };
  await chrome.tabs.sendMessage(tabId, message);
  return { ok: true };
}

async function handlePicked(message: Extract<ContentToBackground, { type: 'BOARDLENS_PICKED' }>, sender: chrome.runtime.MessageSender): Promise<BackgroundResponse> {
  const tab = sender.tab;
  if (!tab?.id) throw new Error('The page that sent the selection is no longer available.');
  const { payload } = message;
  const screenshot = await captureViewport(tab.windowId);
  const cropped = await cropScreenshot(screenshot, payload.rect);
  const capture: PendingCapture = {
    id: createCaptureId(),
    dataUrl: cropped.dataUrl,
    width: cropped.width,
    height: cropped.height,
    source: {
      kind: payload.kind,
      url: payload.url ?? tab.url,
      title: payload.title ?? tab.title,
      label: payload.label,
    },
    capturedAt: Date.now(),
  };
  await saveCapture(capture);
  await openWorkspace({ captureId: capture.id, auto: true });
  return { ok: true, captureId: capture.id };
}

async function route(message: AnyMessage, sender: chrome.runtime.MessageSender): Promise<BackgroundResponse | WorkspaceBackgroundResponse | undefined> {
  switch (message.type) {
    case 'START_VIEWPORT_CAPTURE': {
      const { tabId } = message as Extract<PopupToBackground, { type: 'START_VIEWPORT_CAPTURE' }>;
      return handleViewportCapture(tabId);
    }
    case 'START_PICKER': {
      const { tabId, mode } = message as Extract<PopupToBackground, { type: 'START_PICKER' }>;
      return startPicker(tabId, mode);
    }
    case 'BOARDLENS_PICKED':
      return handlePicked(message as Extract<ContentToBackground, { type: 'BOARDLENS_PICKED' }>, sender);
    case 'BOARDLENS_CANCELLED':
      return { ok: true };
    case 'BOARDLENS_OPEN_WORKSPACE': {
      await openWorkspace({ focusExisting: true });
      return { ok: true };
    }
    case 'BOARDLENS_GET_CAPTURE': {
      const { captureId } = message as Extract<WorkspaceToBackground, { type: 'BOARDLENS_GET_CAPTURE' }>;
      const capture = await getCapture(captureId);
      return { ok: true, capture };
    }
    case 'BOARDLENS_CLEAR_CAPTURE': {
      const { captureId } = message as Extract<WorkspaceToBackground, { type: 'BOARDLENS_CLEAR_CAPTURE' }>;
      await clearCapture(captureId);
      return { ok: true };
    }
    case 'BOARDLENS_WRITE_CLIPBOARD': {
      // The workspace page writes to the clipboard in its own document context;
      // the service worker has no DOM clipboard. Returning false lets callers fall back.
      return { ok: true, written: false };
    }
    default:
      return undefined;
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!isRecord(message)) return false;
  const typed = message as AnyMessage;
  // Only handle messages that belong to BoardLens; ignore unrelated runtime chatter.
  if (!typed.type.startsWith('START_') && !typed.type.startsWith('BOARDLENS_')) return false;

  route(typed, sender)
    .then((response) => {
      if (response !== undefined) sendResponse(response);
      else sendResponse({ ok: false, error: `Unsupported request: ${typed.type}` });
    })
    .catch((error: unknown) => {
      const text = error instanceof Error ? error.message : 'The request failed.';
      console.error('[BoardLens] background error', error);
      sendResponse({ ok: false, error: text });
    });
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  // Settings are initialized lazily by the UI; nothing privileged is stored here.
  void chrome.storage.local.set({ 'boardlens.installedAt': Date.now() });
});
