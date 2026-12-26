import type { BackgroundResponse, BackgroundToContent, ContentToBackground, PickedRect } from '../shared/messages';
import type { CaptureKind } from '../shared/types';
import { contentRectForMedia, findCandidates, visibleRect, type Candidate } from './candidates';

interface ActivePicker {
  cleanup: () => void;
}

const INSTALL_FLAG = '__boardlensPickerInstalled';
let activePicker: ActivePicker | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextFrames(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function showErrorToast(message: string): void {
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const shadow = host.attachShadow({ mode: 'open' });
  const toast = document.createElement('div');
  toast.textContent = message;
  toast.style.cssText = [
    'position:fixed',
    'left:50%',
    'bottom:28px',
    'transform:translateX(-50%)',
    'max-width:min(520px,90vw)',
    'padding:12px 16px',
    'border-radius:12px',
    'background:#1a1414',
    'color:#ffd9d3',
    'border:1px solid rgba(255,120,100,.45)',
    'box-shadow:0 14px 40px rgba(0,0,0,.45)',
    'font:500 13px/1.45 system-ui,-apple-system,Segoe UI,sans-serif',
    'pointer-events:auto',
  ].join(';');
  shadow.appendChild(toast);
  document.documentElement.appendChild(host);
  setTimeout(() => host.remove(), 6000);
}

const PICKER_CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.root {
  position: fixed; inset: 0; z-index: 2147483646;
  background: rgba(5, 9, 7, 0.5);
  color: #f2f6f0;
  font-family: "Manrope", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
  cursor: default;
  user-select: none;
  -webkit-user-select: none;
}
.root[data-mode="region"] { cursor: crosshair; }
.toolbar {
  position: fixed; top: 18px; left: 50%; transform: translateX(-50%);
  display: flex; align-items: center; gap: 14px;
  max-width: min(860px, calc(100vw - 32px));
  padding: 10px 12px 10px 16px;
  border-radius: 16px;
  background: rgba(12, 17, 15, 0.96);
  border: 1px solid rgba(200, 241, 105, 0.22);
  box-shadow: 0 18px 50px rgba(0, 0, 0, 0.5);
  pointer-events: auto;
  cursor: default;
}
.brand { display: flex; align-items: center; gap: 9px; font-weight: 800; letter-spacing: -0.02em; font-size: 14px; white-space: nowrap; }
.dot { width: 9px; height: 9px; border-radius: 50%; background: #c8f169; box-shadow: 0 0 0 4px rgba(200,241,105,.16); }
.copy { min-width: 0; }
.title { font-size: 13px; font-weight: 700; line-height: 1.25; white-space: nowrap; }
.hint { font-size: 11.5px; color: #9eaca2; line-height: 1.35; margin-top: 2px; }
.message { font-size: 12px; color: #ffd08a; margin-top: 3px; max-width: 440px; }
.actions { display: flex; gap: 8px; flex-shrink: 0; }
button { font: inherit; cursor: pointer; }
.btn {
  height: 34px; padding: 0 13px; border-radius: 10px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  color: #eef3ec; font-size: 12.5px; font-weight: 700; white-space: nowrap;
}
.btn:hover { background: rgba(255, 255, 255, 0.12); }
.btn.primary { background: #c8f169; color: #10160f; border-color: transparent; }
.btn.primary:hover { background: #d6f98a; }
.btn:focus-visible, .box:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }
.box {
  position: fixed; padding: 0; margin: 0;
  border: 2px solid #c8f169; border-radius: 10px;
  background: rgba(200, 241, 105, 0.1);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.45), 0 12px 34px rgba(0, 0, 0, 0.35);
  pointer-events: auto; cursor: pointer;
  transition: background 120ms ease, box-shadow 120ms ease;
}
.box:hover { background: rgba(200, 241, 105, 0.22); box-shadow: 0 0 0 3px rgba(200, 241, 105, 0.32), 0 16px 40px rgba(0, 0, 0, 0.45); }
.box .label {
  position: absolute; left: -2px; top: -28px;
  display: inline-flex; align-items: center; gap: 6px;
  height: 24px; max-width: 280px; padding: 0 9px;
  border-radius: 7px 7px 7px 0;
  background: #c8f169; color: #10160f;
  font-size: 11.5px; font-weight: 800; letter-spacing: -0.01em;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  pointer-events: none;
}
.box.inside .label { top: 6px; left: 6px; border-radius: 7px; }
.selection {
  position: fixed; border: 2px solid #c8f169; border-radius: 6px;
  background: rgba(200, 241, 105, 0.14);
  box-shadow: 0 0 0 9999px rgba(5, 9, 7, 0.25);
  pointer-events: none; display: none;
}
.region-copy { display: none; }
.root[data-mode="region"] .region-copy { display: block; }
.root[data-mode="region"] .elements-copy { display: none; }
.root[data-mode="region"] .box { display: none; }
@media (max-width: 720px) {
  .toolbar { flex-wrap: wrap; justify-content: center; gap: 10px; padding: 10px 12px; }
  .copy { text-align: center; }
  .hint { white-space: normal; }
}
`;

function startPicker(initialMode: 'elements' | 'region'): void {
  activePicker?.cleanup();

  const host = document.createElement('div');
  host.id = 'boardlens-picker-host';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = PICKER_CSS;
  const root = document.createElement('div');
  root.className = 'root';
  root.dataset.mode = initialMode;

  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  toolbar.dataset.blUi = 'true';

  const brand = document.createElement('div');
  brand.className = 'brand';
  const dot = document.createElement('span');
  dot.className = 'dot';
  brand.append(dot, document.createTextNode('BoardLens'));

  const copy = document.createElement('div');
  copy.className = 'copy';
  const elementsCopy = document.createElement('div');
  elementsCopy.className = 'elements-copy';
  const elementsTitle = document.createElement('div');
  elementsTitle.className = 'title';
  elementsTitle.textContent = 'Pick a board on this page';
  const elementsHint = document.createElement('div');
  elementsHint.className = 'hint';
  elementsHint.textContent = 'Click a highlighted board · scroll to look around · Esc to cancel';
  elementsCopy.append(elementsTitle, elementsHint);
  const regionCopy = document.createElement('div');
  regionCopy.className = 'region-copy';
  const regionTitle = document.createElement('div');
  regionTitle.className = 'title';
  regionTitle.textContent = 'Drag to select the board';
  const regionHint = document.createElement('div');
  regionHint.className = 'hint';
  regionHint.textContent = 'Draw a box tightly around the chessboard · Esc to cancel';
  regionCopy.append(regionTitle, regionHint);
  const message = document.createElement('div');
  message.className = 'message';
  copy.append(elementsCopy, regionCopy, message);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const modeButton = document.createElement('button');
  modeButton.type = 'button';
  modeButton.className = 'btn primary';
  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'btn';
  cancelButton.textContent = 'Cancel';
  actions.append(modeButton, cancelButton);
  toolbar.append(brand, copy, actions);

  const selection = document.createElement('div');
  selection.className = 'selection';
  root.append(toolbar, selection);
  shadow.append(style, root);
  document.documentElement.appendChild(host);

  const boxes: Array<{ button: HTMLButtonElement; candidate: Candidate }> = [];
  let candidates: Candidate[] = [];
  let disposed = false;
  let scrollScheduled = false;
  let dragStart: { x: number; y: number; pointerId: number } | null = null;

  const setMessage = (text: string) => {
    message.textContent = text;
  };

  const buildBoxes = () => {
    for (const box of boxes) box.button.remove();
    boxes.length = 0;
    if (root.dataset.mode !== 'elements') return;
    candidates = findCandidates();
    if (candidates.length === 0) {
      setMessage('No obvious board found in this view. Drag a region instead, or scroll and try again.');
      return;
    }
    setMessage('');
    candidates.forEach((candidate, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'box';
      button.dataset.blUi = 'true';
      button.setAttribute('aria-label', `${candidate.label}. Press Enter to capture.`);
      const label = document.createElement('span');
      label.className = 'label';
      label.textContent = `${index + 1} · ${candidate.label}`;
      button.appendChild(label);
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        void selectCandidate(candidate);
      });
      button.addEventListener('pointerdown', (event) => event.stopPropagation());
      root.appendChild(button);
      boxes.push({ button, candidate });
    });
    positionBoxes();
  };

  const positionBoxes = () => {
    for (const { button, candidate } of boxes) {
      if (!candidate.element.isConnected) {
        button.style.display = 'none';
        continue;
      }
      const raw = candidate.element.getBoundingClientRect();
      const content = contentRectForMedia(candidate.element, raw);
      const visible = visibleRect(content);
      if (visible.width < 8 || visible.height < 8) {
        button.style.display = 'none';
        continue;
      }
      button.style.display = 'block';
      button.style.left = `${visible.x}px`;
      button.style.top = `${visible.y}px`;
      button.style.width = `${visible.width}px`;
      button.style.height = `${visible.height}px`;
      button.classList.toggle('inside', visible.y < 36);
    }
  };

  const setMode = (mode: 'elements' | 'region') => {
    root.dataset.mode = mode;
    dragStart = null;
    selection.style.display = 'none';
    if (mode === 'region') {
      modeButton.textContent = 'Pick a board';
      setMessage('');
    } else {
      modeButton.textContent = 'Drag a region';
      buildBoxes();
    }
  };

  const cleanup = () => {
    if (disposed) return;
    disposed = true;
    activePicker = null;
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('scroll', onScroll, true);
    window.removeEventListener('resize', onScroll, true);
    host.remove();
  };

  const cancel = () => {
    cleanup();
    const cancelMessage: ContentToBackground = { type: 'BOARDLENS_CANCELLED' };
    try {
      void chrome.runtime.sendMessage(cancelMessage);
    } catch {
      // The extension context may have been invalidated; nothing else to do.
    }
  };

  const finalize = async (rect: PickedRect, kind: CaptureKind, label: string, url?: string) => {
    cleanup();
    // Let the browser paint the page without our overlay before the service
    // worker captures the visible tab.
    await nextFrames();
    await sleep(40);
    const messageToBackground: ContentToBackground = {
      type: 'BOARDLENS_PICKED',
      payload: { rect, kind, label, url, title: document.title },
    };
    try {
      const response = (await chrome.runtime.sendMessage(messageToBackground)) as BackgroundResponse | undefined;
      if (response && response.ok === false) showErrorToast(response.error);
    } catch (error) {
      showErrorToast(error instanceof Error ? error.message : 'BoardLens could not capture this selection.');
    }
  };

  const selectCandidate = async (candidate: Candidate) => {
    setMessage('Bringing the board into view…');
    try {
      candidate.element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' as ScrollBehavior });
    } catch {
      candidate.element.scrollIntoView({ block: 'center', inline: 'center' });
    }
    await sleep(320);
    if (disposed) return;
    if (!candidate.element.isConnected) {
      setMessage('That element disappeared from the page. Try picking it again.');
      buildBoxes();
      return;
    }
    const raw = candidate.element.getBoundingClientRect();
    const content = contentRectForMedia(candidate.element, raw);
    const visible = visibleRect(content);
    const visibleFraction = (visible.width * visible.height) / Math.max(1, content.width * content.height);
    if (visibleFraction < 0.72) {
      setMessage('This board is larger than the viewport. Zoom out (Ctrl/Cmd and −), then pick it again — or drag a region.');
      positionBoxes();
      return;
    }
    await finalize(
      {
        x: visible.x,
        y: visible.y,
        width: visible.width,
        height: visible.height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      },
      candidate.kind,
      candidate.label,
      candidate.url,
    );
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key.toLowerCase() === 'r' && root.dataset.mode === 'elements') {
      event.preventDefault();
      setMode('region');
    } else if (event.key.toLowerCase() === 'b' && root.dataset.mode === 'region') {
      event.preventDefault();
      setMode('elements');
    }
  };

  const onScroll = () => {
    if (scrollScheduled) return;
    scrollScheduled = true;
    requestAnimationFrame(() => {
      scrollScheduled = false;
      if (root.dataset.mode === 'elements') positionBoxes();
    });
  };

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    window.scrollBy({ left: event.deltaX, top: event.deltaY, behavior: 'instant' as ScrollBehavior });
  };

  const updateSelection = (x1: number, y1: number, x2: number, y2: number) => {
    const left = clampNumber(Math.min(x1, x2), 0, window.innerWidth);
    const top = clampNumber(Math.min(y1, y2), 0, window.innerHeight);
    const right = clampNumber(Math.max(x1, x2), 0, window.innerWidth);
    const bottom = clampNumber(Math.max(y1, y2), 0, window.innerHeight);
    selection.style.display = 'block';
    selection.style.left = `${left}px`;
    selection.style.top = `${top}px`;
    selection.style.width = `${Math.max(0, right - left)}px`;
    selection.style.height = `${Math.max(0, bottom - top)}px`;
    return { left, top, right, bottom };
  };

  const onPointerDown = (event: PointerEvent) => {
    if (root.dataset.mode !== 'region' || event.button !== 0) return;
    if ((event.target as Element | null)?.closest?.('[data-bl-ui]')) return;
    event.preventDefault();
    dragStart = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    root.setPointerCapture?.(event.pointerId);
    updateSelection(event.clientX, event.clientY, event.clientX, event.clientY);
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!dragStart || event.pointerId !== dragStart.pointerId) return;
    updateSelection(dragStart.x, dragStart.y, event.clientX, event.clientY);
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!dragStart || event.pointerId !== dragStart.pointerId) return;
    const start = dragStart;
    dragStart = null;
    try {
      root.releasePointerCapture?.(event.pointerId);
    } catch {
      // Ignore capture release errors.
    }
    const rect = updateSelection(start.x, start.y, event.clientX, event.clientY);
    selection.style.display = 'none';
    const width = rect.right - rect.left;
    const height = rect.bottom - rect.top;
    if (width < 32 || height < 32) {
      setMessage('Selection too small. Drag a box around the whole board.');
      return;
    }
    void finalize(
      {
        x: rect.left,
        y: rect.top,
        width,
        height,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      },
      'region',
      'Selected region',
    );
  };

  modeButton.addEventListener('click', () => {
    setMode(root.dataset.mode === 'region' ? 'elements' : 'region');
  });
  cancelButton.addEventListener('click', cancel);
  root.addEventListener('wheel', onWheel, { passive: false });
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('pointermove', onPointerMove);
  root.addEventListener('pointerup', onPointerUp);
  root.addEventListener('pointercancel', () => {
    dragStart = null;
    selection.style.display = 'none';
  });
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', onScroll, true);
  window.addEventListener('resize', onScroll, true);

  activePicker = { cleanup };

  if (initialMode === 'region') {
    modeButton.textContent = 'Pick a board';
  } else {
    modeButton.textContent = 'Drag a region';
    buildBoxes();
  }
}

const globalWindow = window as unknown as Record<string, unknown>;
if (!globalWindow[INSTALL_FLAG]) {
  globalWindow[INSTALL_FLAG] = true;
  chrome.runtime.onMessage.addListener((message: BackgroundToContent, _sender, sendResponse) => {
    if (message?.type !== 'BOARDLENS_START_PICKER') return false;
    try {
      startPicker(message.mode === 'region' ? 'region' : 'elements');
      sendResponse({ ok: true });
    } catch (error) {
      sendResponse({ ok: false, error: error instanceof Error ? error.message : 'Could not start the picker.' });
    }
    return false;
  });
}
