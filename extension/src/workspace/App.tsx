import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import {
  Check,
  Copy,
  Eraser,
  ExternalLink,
  FlipVertical2,
  ImagePlus,
  Info,
  Layers,
  Lock,
  Monitor,
  Moon,
  MousePointer2,
  Play,
  Redo2,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  Sparkles,
  Stamp,
  Sun,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import {
  indexToSquare,
  squareToIndex,
  type CaptureKind,
  type PendingCapture,
  type PieceCode,
  type PieceSet,
  type PieceType,
  type Platform,
} from '../shared/types';
import { boardFromFen, legalMovesBySquare } from '../chess/game';
import { validatePosition } from '../chess/validation';
import { useAppliedTheme } from '../hooks/useTheme';
import { useSettings } from '../hooks/useSettings';
import { useVisionDetection } from '../hooks/useVisionDetection';
import { useEngineGame } from '../hooks/useEngineGame';
import { DIFFICULTY_PRESETS } from '../services/engine/protocol';
import { clearCapture, createCaptureId, getCapture, getLatestCapture, saveCapture } from '../services/captureStore';
import { chesscomAnalysisUrl, lichessAnalysisUrl } from '../services/platform';
import { copyText } from '../utils/clipboard';
import { readImageFile } from '../utils/image';
import { BauhausTileStrip, BrandMark, EvalBar } from '../components/BauhausBrand';
import { ChessBoard } from '../components/ChessBoard';
import { PositionPanel } from '../components/PositionPanel';
import { FenPanel } from '../components/FenPanel';
import { ExportPanel } from '../components/ExportPanel';
import { PlayPanel } from '../components/PlayPanel';
import { PALETTE_ORDER, PIECE_NAMES, PIECE_SETS, pieceImagesFor } from '../components/pieces';
import {
  createInitialState,
  currentFen,
  isDirty,
  lowConfidenceIndices,
  workspaceReducer,
  type EditTool,
  type SidePanelTab,
} from './state';

const TOOL_META: Array<{ id: EditTool; label: string; hint: string; icon: typeof MousePointer2 }> = [
  { id: 'move', label: 'Move', hint: 'Click a piece, then click its destination square.', icon: MousePointer2 },
  { id: 'place', label: 'Place', hint: 'Pick a piece from the palette, then click a square to put it there.', icon: Stamp },
  { id: 'erase', label: 'Erase', hint: 'Click a square to remove whatever is on it.', icon: Eraser },
];

const PANEL_TABS: Array<{ id: SidePanelTab; label: string }> = [
  { id: 'position', label: 'Position' },
  { id: 'fen', label: 'FEN' },
  { id: 'export', label: 'Send to' },
];

const THEME_ORDER: Array<'system' | 'light' | 'dark'> = ['system', 'light', 'dark'];
const THEME_LABEL: Record<'system' | 'light' | 'dark', string> = {
  system: 'System theme',
  light: 'Light theme',
  dark: 'Dark theme',
};

const IS_EXTENSION = typeof chrome !== 'undefined' && !!chrome.runtime?.id;
const CAN_SCREEN_CAPTURE =
  !IS_EXTENSION && typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function';
const CHROME_EXTENSION_URL =
  'https://chromewebstore.google.com/detail/premove-%E2%80%94-any-board-playa/mgehaciohhplfeeehddjhpbmememkkgl';

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function sourceLabel(capture: PendingCapture | null): string {
  if (!capture) return 'No image';
  const parts: string[] = [];
  if (capture.source.label) parts.push(capture.source.label);
  else if (capture.source.title) parts.push(capture.source.title);
  const host = hostOf(capture.source.url);
  if (host) parts.push(host);
  return parts.join(' · ') || 'Image';
}

function captureKindLabel(kind: CaptureKind): string {
  switch (kind) {
    case 'viewport':
      return 'Visible tab';
    case 'element':
      return 'Picked board';
    case 'region':
      return 'Selected region';
    case 'file':
      return 'Uploaded image';
    case 'clipboard':
      return 'Pasted image';
    case 'video':
      return 'Video frame';
    default:
      return 'Image';
  }
}

export default function App() {
  const { settings, loaded, update } = useSettings();
  useAppliedTheme(settings.theme);
  const pieceImages = pieceImagesFor(settings.pieceSet);

  const [state, dispatch] = useReducer(workspaceReducer, undefined, () => createInitialState('w'));
  useVisionDetection(state, dispatch);
  const engine = useEngineGame(state, dispatch, settings.difficulty);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pgnTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copiedFen, setCopiedFen] = useState(false);
  const [pgnCopied, setPgnCopied] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [playSelected, setPlaySelected] = useState<number | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);

  /* ---------------------------------------------------------------- */
  /* Boot: open the capture named in the URL, or the most recent one.  */
  /* ---------------------------------------------------------------- */

  const booted = useRef(false);
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    const params = new URLSearchParams(window.location.search);
    const captureId = params.get('capture');
    let alive = true;
    (async () => {
      try {
        const capture = captureId ? await getCapture(captureId) : await getLatestCapture();
        if (!alive) return;
        if (capture) {
          dispatch({ type: 'LOAD_CAPTURE', capture });
        } else if (captureId) {
          dispatch({
            type: 'DETECT_FAILED',
            error: 'That capture is no longer available. Upload, paste or capture the image again.',
          });
        }
      } catch (error) {
        if (alive) dispatch({ type: 'DETECT_FAILED', error: errorMessage(error, 'Could not open the capture.') });
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Adopt the saved colour preference until a game is actually running.
  useEffect(() => {
    if (loaded && state.stage !== 'playing' && state.playerColor !== settings.playerColor) {
      dispatch({ type: 'SET_PLAYER_COLOR', color: settings.playerColor });
    }
  }, [loaded, settings.playerColor, state.stage, state.playerColor]);

  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      if (pgnTimer.current) clearTimeout(pgnTimer.current);
    },
    [],
  );

  /* ---------------------------------------------------------------- */
  /* Image intake                                                      */
  /* ---------------------------------------------------------------- */

  const handleFile = useCallback(
    async (file: File) => {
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
        await saveCapture(capture);
        dispatch({ type: 'LOAD_CAPTURE', capture });
      } catch (error) {
        dispatch({ type: 'DETECT_FAILED', error: errorMessage(error, 'That image could not be read.') });
      }
    },
    [dispatch],
  );

  const onFileInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (file) void handleFile(file);
    },
    [handleFile],
  );

  const captureScreen = useCallback(async () => {
    if (!CAN_SCREEN_CAPTURE) return;
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const video = document.createElement('video');
      video.srcObject = stream;
      video.muted = true;
      video.playsInline = true;
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('Could not read the shared screen frame.'));
      });
      await video.play();
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!width || !height) {
        throw new Error('Could not read the shared screen frame.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not prepare canvas for screen capture.');
      }
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/png');
      const capture: PendingCapture = {
        id: createCaptureId(),
        dataUrl,
        width,
        height,
        source: { kind: 'viewport', label: 'Screen capture' },
        capturedAt: Date.now(),
      };
      await saveCapture(capture);
      dispatch({ type: 'LOAD_CAPTURE', capture });
    } catch (error) {
      if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError')) {
        return;
      }
      dispatch({ type: 'DETECT_FAILED', error: errorMessage(error, 'Screen capture failed.') });
    } finally {
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
      }
    }
  }, [dispatch]);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (state.stage !== 'idle') return;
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
  }, [state.stage, handleFile]);

  // Never let a stray drop navigate the workspace tab away.
  useEffect(() => {
    const prevent = (event: Event) => event.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  const onDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragActive(false);
      const file = event.dataTransfer.files?.[0];
      if (file) void handleFile(file);
    },
    [handleFile],
  );

  /* ---------------------------------------------------------------- */
  /* Clipboard + platform hand-off                                     */
  /* ---------------------------------------------------------------- */

  const flashCopied = useCallback(() => {
    setCopiedFen(true);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopiedFen(false), 1800);
  }, []);

  const fen = currentFen(state);

  const copyFen = useCallback(() => {
    void copyText(fen).then((ok) => {
      if (ok) flashCopied();
    });
  }, [fen, flashCopied]);

  const copyPgn = useCallback(() => {
    const pgn = state.game?.pgn;
    if (!pgn) return;
    void copyText(pgn).then((ok) => {
      if (!ok) return;
      setPgnCopied(true);
      if (pgnTimer.current) clearTimeout(pgnTimer.current);
      pgnTimer.current = setTimeout(() => setPgnCopied(false), 1800);
    });
  }, [state.game?.pgn]);

  const openPlatform = useCallback(() => {
    if (settings.defaultPlatform === 'lichess') {
      window.open(lichessAnalysisUrl(fen), '_blank', 'noopener,noreferrer');
    } else {
      void copyText(fen).then((ok) => {
        if (ok) flashCopied();
      });
      window.open(chesscomAnalysisUrl(fen), '_blank', 'noopener,noreferrer');
    }
  }, [settings.defaultPlatform, fen, flashCopied]);

  /* ---------------------------------------------------------------- */
  /* Derived state                                                     */
  /* ---------------------------------------------------------------- */

  const validation = useMemo(() => validatePosition(state.position), [state.position]);
  const lowSet = useMemo(
    () => new Set(lowConfidenceIndices(state, settings.confidenceThreshold)),
    [state, settings.confidenceThreshold],
  );
  const dirty = isDirty(state);

  const game = state.game;
  const gameBoard = useMemo(() => (game ? boardFromFen(game.fen) : state.position.board), [game, state.position.board]);
  const legal = useMemo(() => (game ? legalMovesBySquare(game) : {}), [game]);

  useEffect(() => {
    setPlaySelected(null);
    setPromotion(null);
  }, [game?.fen]);

  const playerTurn = !!game && game.status === 'playing' && game.turn === state.playerColor;
  const engineTurn = !!game && game.status === 'playing' && game.turn !== state.playerColor;

  const playTargets = useMemo(() => {
    if (playSelected === null || !game || !playerTurn) return undefined;
    const from = indexToSquare(playSelected);
    const map: Record<string, boolean> = {};
    for (const move of legal[from] ?? []) {
      map[move.to] = gameBoard[squareToIndex(move.to)] !== null || move.flags.includes('e');
    }
    return map;
  }, [playSelected, game, playerTurn, legal, gameBoard]);

  const checkSquare = useMemo(() => {
    if (!game || !game.inCheck) return null;
    const king: PieceCode = game.turn === 'w' ? 'K' : 'k';
    const index = gameBoard.indexOf(king);
    return index >= 0 ? indexToSquare(index) : null;
  }, [game, gameBoard]);

  const takebackPlies = useMemo(() => {
    if (!game || game.moves.length === 0) return 1;
    const last = game.moves[game.moves.length - 1]!;
    if (last.color === engine.engineSide) return game.moves.length >= 2 ? 2 : 1;
    return 1;
  }, [game, engine.engineSide]);

  const onPlaySquareClick = useCallback(
    (index: number) => {
      if (!game || game.status !== 'playing' || game.turn !== state.playerColor) return;
      const square = indexToSquare(index);
      if (playSelected === null) {
        if ((legal[square]?.length ?? 0) > 0) setPlaySelected(index);
        return;
      }
      if (playSelected === index) {
        setPlaySelected(null);
        return;
      }
      const from = indexToSquare(playSelected);
      const options = (legal[from] ?? []).filter((move) => move.to === square);
      if (options.length > 0) {
        if (options.some((move) => move.promotion)) {
          setPromotion({ from, to: square });
          return;
        }
        dispatch({ type: 'PLAYER_MOVE', move: { from, to: square } });
        setPlaySelected(null);
        return;
      }
      if ((legal[square]?.length ?? 0) > 0) {
        setPlaySelected(index);
        return;
      }
      setPlaySelected(null);
    },
    [game, state.playerColor, playSelected, legal, dispatch],
  );

  const choosePromotion = useCallback(
    (type: PieceType) => {
      if (!promotion) return;
      dispatch({ type: 'PLAYER_MOVE', move: { ...promotion, promotion: type } });
      setPromotion(null);
      setPlaySelected(null);
    },
    [promotion, dispatch],
  );

  const canDragPlaySquare = useCallback(
    (index: number) => {
      if (!game || game.status !== 'playing' || game.turn !== state.playerColor) return false;
      return (legal[indexToSquare(index)]?.length ?? 0) > 0;
    },
    [game, state.playerColor, legal],
  );

  const onPlayDragStart = useCallback(
    (index: number) => {
      if (canDragPlaySquare(index)) setPlaySelected(index);
    },
    [canDragPlaySquare],
  );

  const onPlayPieceDrop = useCallback(
    (fromIndex: number, toIndex: number | null) => {
      if (!game || game.status !== 'playing' || game.turn !== state.playerColor) return;
      if (toIndex === null || toIndex === fromIndex) {
        setPlaySelected(null);
        return;
      }
      const from = indexToSquare(fromIndex);
      const to = indexToSquare(toIndex);
      const options = (legal[from] ?? []).filter((move) => move.to === to);
      if (options.length > 0) {
        if (options.some((move) => move.promotion)) {
          setPromotion({ from, to });
          return;
        }
        dispatch({ type: 'PLAYER_MOVE', move: { from, to } });
      }
      setPlaySelected(null);
    },
    [game, state.playerColor, legal, dispatch],
  );

  const onReviewPieceDrop = useCallback(
    (fromIndex: number, toIndex: number | null) => {
      if (toIndex === null) {
        dispatch({ type: 'PLACE_PIECE', index: fromIndex, piece: null });
        return;
      }
      if (toIndex !== fromIndex) {
        dispatch({ type: 'MOVE_PIECE', from: fromIndex, to: toIndex });
      }
    },
    [dispatch],
  );

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  const startOver = useCallback(() => {
    void clearCapture();
    dispatch({ type: 'LOAD_CAPTURE', capture: null });
  }, [dispatch]);

  const cycleTheme = useCallback(() => {
    const index = THEME_ORDER.indexOf(settings.theme);
    update({ theme: THEME_ORDER[(index + 1) % THEME_ORDER.length]! });
  }, [settings.theme, update]);

  const changePlatform = useCallback((platform: Platform) => update({ defaultPlatform: platform }), [update]);

  const choosePlayerColor = useCallback(
    (color: 'w' | 'b') => {
      dispatch({ type: 'SET_PLAYER_COLOR', color });
      update({ playerColor: color });
    },
    [dispatch, update],
  );

  const toolMeta = TOOL_META.find((tool) => tool.id === state.tool) ?? TOOL_META[0]!;
  const themeIcon = settings.theme === 'dark' ? Moon : settings.theme === 'light' ? Sun : Monitor;
  const ThemeIcon = themeIcon;

  /* ---------------------------------------------------------------- */
  /* Render helpers                                                    */
  /* ---------------------------------------------------------------- */

  const renderIdle = () => {
    const capture = state.capture;
    return (
      <div className="mx-auto flex w-full max-w-5xl flex-col border border-line bg-surface">
        <div className="grid lg:grid-cols-[minmax(0,1fr)_21rem]">
          <section className="p-6 sm:p-10">
            <span className="chip bg-lilac-soft text-ink">
              <Sparkles className="h-3.5 w-3.5 text-cobalt" aria-hidden="true" />
              Local-first board recognition
            </span>
            <h1 className="display-title mt-4 text-5xl text-kelly sm:text-6xl">
              Turn any chess position into a playable game.
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted">
              Drop in a screenshot, a diagram, or a paused YouTube frame. Premove finds the board, reads all 64 squares on your
              device, and lets you fix anything before playing Stockfish or sending the FEN to Lichess or Chess.com.
            </p>

            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={onDrop}
              className={`mt-7 flex flex-col items-center justify-center gap-3.5 border-2 border-dashed px-6 py-10 text-center transition-colors ${
                dragActive ? 'border-pine bg-lilac-soft/60' : 'border-line-strong/40 bg-surface-2'
              }`}
            >
              <span className="flex h-12 w-12 items-center justify-center bg-lilac text-lilac-ink">
                <Upload className="h-5 w-5" aria-hidden="true" />
              </span>
              <p className="text-sm font-bold">{dragActive ? 'Drop the image to start reading it' : 'Drag & drop an image here'}</p>
              <div className="flex flex-wrap justify-center gap-2.5">
                <button type="button" className="btn btn-accent" onClick={() => fileInputRef.current?.click()}>
                  <ImagePlus className="h-4 w-4" aria-hidden="true" />
                  Choose an image
                </button>
                {CAN_SCREEN_CAPTURE && (
                  <button type="button" className="btn btn-kelly" onClick={() => void captureScreen()}>
                    <Monitor className="h-4 w-4" aria-hidden="true" />
                    Capture screen
                  </button>
                )}
                {capture && (
                  <button type="button" className="btn btn-secondary" onClick={() => dispatch({ type: 'RETRY_DETECTION' })}>
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Try this capture again
                  </button>
                )}
              </div>
              <p className="text-xs text-muted">
                PNG, JPEG, WebP or GIF · or press <span className="kbd">Ctrl</span> + <span className="kbd">V</span> to paste
              </p>
            </div>

            {state.error && (
              <div role="alert" className="mt-5 flex items-start gap-2 border border-danger/40 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">
                <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <p className="flex-1 font-semibold leading-relaxed">{state.error}</p>
                {capture && (
                  <button type="button" className="btn btn-ghost btn-sm text-danger" onClick={startOver}>
                    Remove
                  </button>
                )}
              </div>
            )}

            {capture && (
              <div className="mt-5 flex items-center gap-3 border border-line bg-surface-2 p-3">
                <img
                  src={capture.dataUrl}
                  alt="Capture that could not be read automatically"
                  className="h-20 w-28 border border-line object-contain"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold">{sourceLabel(capture)}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    {capture.width} × {capture.height} px · {captureKindLabel(capture.source.kind)}
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {IS_EXTENSION
                      ? 'If the board is only part of this image, crop tighter (or use “Select region” from the toolbar popup) and try again.'
                      : 'If the board is only part of this image, crop tighter around the chessboard and try again.'}
                  </p>
                </div>
              </div>
            )}
          </section>

          <aside className="flex flex-col border-t border-line lg:border-t-0 lg:border-l">
            <div className="bg-pine p-6 text-pine-ink">
              <h2 className="display-title flex items-center gap-2 text-2xl text-accent">
                <ScanSearch className="h-5 w-5 shrink-0" aria-hidden="true" />
                {IS_EXTENSION ? 'Capture straight from a page' : '1-click YouTube capture'}
              </h2>
              <p className="mt-2.5 text-xs leading-relaxed text-pine-ink/90">
                {IS_EXTENSION
                  ? 'Open the Premove toolbar popup on a YouTube video, an online game or an article. Capture the visible tab, pick a board on the page, or drag a region — it opens here automatically.'
                  : 'Use Capture screen, paste a screenshot, or drop any image right here. Want 1-click board picking directly on paused YouTube videos? Install the free Premove Chrome extension.'}
              </p>
              {!IS_EXTENSION && (
                <a
                  href={CHROME_EXTENSION_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-accent btn-sm mt-4 inline-flex"
                >
                  Add to Chrome — Free
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
            <div className="border-t border-line bg-lilac p-6 text-lilac-ink">
              <h2 className="display-title flex items-center gap-2 text-2xl text-cobalt">
                <Lock className="h-5 w-5 shrink-0" aria-hidden="true" />
                Private by design
              </h2>
              <p className="mt-2.5 text-xs font-medium leading-relaxed text-lilac-ink/85">
                {IS_EXTENSION
                  ? 'Recognition, editing and the Stockfish engine all run inside this extension. Images never leave your browser, and nothing is sent anywhere until you open a Lichess or Chess.com link yourself.'
                  : 'Recognition, editing and the Stockfish engine all run inside your browser. Images never leave your device, and nothing is sent anywhere until you open a Lichess or Chess.com link yourself.'}
              </p>
            </div>
            <div className="flex-1 border-t border-line bg-surface p-6">
              <h2 className="display-title flex items-center gap-2 text-2xl text-ink">
                <ShieldCheck className="h-5 w-5 shrink-0 text-kelly" aria-hidden="true" />
                What happens next
              </h2>
              <ol className="mt-3 list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-muted">
                <li>The board is located and all 64 squares are classified locally.</li>
                <li>You review the reading, with low-confidence squares flagged.</li>
                <li>Fix any square, set side to move and castling, and check legality.</li>
                <li>Play Stockfish or send the exact FEN to Lichess / Chess.com.</li>
              </ol>
            </div>
          </aside>
        </div>
        <BauhausTileStrip className="h-16 sm:h-20" />
      </div>
    );
  };

  const renderDetecting = () => {
    const percent = state.progress?.percent ?? 0;
    const label = state.progress?.label ?? 'Preparing image';
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <div className="card overflow-hidden">
          <div className="relative flex max-h-[58vh] items-center justify-center bg-[#1d1d1b] p-4">
            {state.capture && (
              <img
                src={state.capture.dataUrl}
                alt="Captured image being analysed"
                className="max-h-[52vh] w-auto max-w-full object-contain"
              />
            )}
          </div>
          <div className="flex flex-col gap-3 p-6">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="display-title text-2xl text-pine">Reading the board on your device…</p>
                <p className="mt-1 text-xs font-medium text-muted" aria-live="polite">
                  {label}
                </p>
              </div>
              <span className="display-title text-3xl text-ink">{Math.round(percent)}%</span>
            </div>
            <div
              className="h-3 overflow-hidden bg-surface-3"
              role="progressbar"
              aria-label="Recognition progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(percent)}
            >
              <div
                className="h-full bg-kelly transition-[width] duration-300"
                style={{ width: `${Math.max(3, percent)}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="max-w-md text-[11px] leading-relaxed text-muted">
                The first run loads ONNX Runtime and the 4.4 MB classifier locally, which takes a few seconds. Later captures
                reuse them.
              </p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => dispatch({ type: 'CANCEL_DETECTION' })}>
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Cancel
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  const renderReview = () => {
    const capture = state.capture;
    const boards = state.detection?.boards ?? [];
    return (
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[minmax(0,1fr)_27rem]">
        {/* Left: headline + graphic board on lilac mat + flat pill toolbar */}
        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="display-title text-4xl text-kelly sm:text-5xl">Review the position</h1>
              <p className="mt-1 text-xs font-medium text-muted">
                {sourceLabel(capture)}
                {state.detection ? ` · ${state.detection.boards.length} board${state.detection.boards.length === 1 ? '' : 's'} found · ${state.detection.elapsedMs} ms` : ''}
              </p>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={startOver}>
              <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
              New image
            </button>
          </div>

          {state.notice && (
            <div className="flex items-start gap-2 border border-line bg-surface-2 px-3.5 py-2.5 text-xs font-semibold text-ink">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cobalt" aria-hidden="true" />
              <span className="flex-1 leading-relaxed">{state.notice}</span>
              <button
                type="button"
                className="p-0.5 text-muted hover:text-ink"
                aria-label="Dismiss notice"
                onClick={() => dispatch({ type: 'DISMISS_NOTICE' })}
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          <div className="bl-board-mat mx-auto w-full max-w-[640px]">
            <ChessBoard
              board={state.position.board}
              flipped={state.flipped}
              interactive
              selectedSquare={state.selectedSquare}
              lowConfidence={lowSet}
              onSquareClick={(index) => dispatch({ type: 'SQUARE_CLICK', index })}
              canDragSquare={() => state.tool === 'move'}
              onPieceDragStart={(index) => dispatch({ type: 'SELECT_SQUARE', index })}
              onPieceDrop={onReviewPieceDrop}
              ariaLabel="Position editor board"
              pieceSet={settings.pieceSet}
            />
          </div>

          {/* Flat pill toolbar & piece palette */}
          <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Edit tool">
                {TOOL_META.map((tool) => {
                  const Icon = tool.icon;
                  const active = state.tool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      aria-pressed={active}
                      title={tool.hint}
                      onClick={() => dispatch({ type: 'SET_TOOL', tool: tool.id })}
                      className={`btn btn-sm ${active ? 'btn-primary' : 'bg-surface-2 text-ink hover:bg-surface-3'}`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      {tool.label}
                    </button>
                  );
                })}
              </div>

              <div className="ml-auto flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={state.undo.length === 0}
                  onClick={() => dispatch({ type: 'UNDO' })}
                  title="Undo (Ctrl+Z)"
                >
                  <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Undo
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={state.redo.length === 0}
                  onClick={() => dispatch({ type: 'REDO' })}
                  title="Redo (Ctrl+Shift+Z)"
                >
                  <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Redo
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => dispatch({ type: 'FLIP_VIEW' })}
                  title="Flip the board view (F)"
                >
                  <FlipVertical2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Flip
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!dirty}
                  onClick={() => dispatch({ type: 'RESET_TO_DETECTION' })}
                  title="Discard your edits and restore the detected position"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => dispatch({ type: 'CLEAR_BOARD' })}
                  title="Remove every piece"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  Clear
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line py-2.5">
              <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Piece palette">
                {PALETTE_ORDER.map((piece) => {
                  const active = state.tool === 'place' && state.palettePiece === piece;
                  return (
                    <button
                      key={piece}
                      type="button"
                      aria-label={`Place ${PIECE_NAMES[piece]}`}
                      aria-pressed={active}
                      title={`Place ${PIECE_NAMES[piece]}`}
                      onClick={() => dispatch({ type: 'SET_PALETTE', piece })}
                      className={`flex h-9 w-9 items-center justify-center border transition-colors ${
                        active
                          ? 'border-line-strong bg-accent'
                          : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2'
                      }`}
                    >
                      <img src={pieceImages[piece]} alt="" className="h-7 w-7" draggable={false} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] font-medium text-muted">
                {state.tool === 'place'
                  ? `Click a square to place the ${PIECE_NAMES[state.palettePiece].toLowerCase()}.`
                  : toolMeta.hint}
              </p>
            </div>

            <div className="flex items-center gap-2 border border-line bg-surface-2 px-3 py-2">
              <span className="label shrink-0">FEN</span>
              <code
                data-testid="fen-bar"
                className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted"
                title={validation.fen}
              >
                {validation.fen}
              </code>
              <button type="button" className="btn btn-secondary btn-sm shrink-0" onClick={copyFen}>
                {copiedFen ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
                {copiedFen ? 'Copied' : 'Copy'}
              </button>
            </div>

            {capture && (
              <div className="flex flex-col gap-3 border border-line bg-surface p-3 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <img
                    src={capture.dataUrl}
                    alt={`Source image: ${sourceLabel(capture)}`}
                    className="h-16 w-24 shrink-0 border border-line bg-surface-2 object-contain"
                  />
                  <div className="min-w-0">
                    <p className="label">Source image</p>
                    <p className="mt-0.5 truncate text-xs font-bold">{sourceLabel(capture)}</p>
                    <p className="text-[11px] text-muted">
                      {captureKindLabel(capture.source.kind)} · {capture.width} × {capture.height} px
                    </p>
                  </div>
                </div>
                {boards.length > 1 && (
                  <div className="flex flex-col gap-1.5">
                    <p className="label flex items-center gap-1">
                      <Layers className="h-3 w-3" aria-hidden="true" />
                      {boards.length} boards found — pick one
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {boards.map((board, index) => {
                        const active = board.id === state.selectedBoardId;
                        return (
                          <button
                            key={board.id}
                            type="button"
                            aria-pressed={active}
                            title={`Board ${index + 1} · ${board.method} · score ${board.score.toFixed(2)}`}
                            onClick={() => dispatch({ type: 'SELECT_BOARD', boardId: board.id })}
                            className={`overflow-hidden border-2 bg-surface-2 transition-colors ${
                              active ? 'border-pine' : 'border-line hover:border-line-strong'
                            }`}
                          >
                            {board.previewDataUrl ? (
                              <img src={board.previewDataUrl} alt={`Detected board ${index + 1}`} className="h-14 w-14 object-cover" />
                            ) : (
                              <span className="flex h-14 w-14 items-center justify-center text-xs font-bold">#{index + 1}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right: hairline editorial panel + solid Pine Teal Play block */}
        <aside className="flex min-w-0 flex-col border border-line bg-surface">
          <div className="flex gap-1 border-b border-line px-4 pt-2" role="tablist" aria-label="Position panels">
            {PANEL_TABS.map((tab) => {
              const active = state.panelTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  id={`panel-tab-${tab.id}`}
                  aria-selected={active}
                  aria-controls={`panel-${tab.id}`}
                  onClick={() => dispatch({ type: 'SET_PANEL_TAB', tab: tab.id })}
                  className={`border-b-2 px-3 py-2.5 text-xs font-extrabold uppercase tracking-wider transition-colors ${
                    active ? 'border-ink text-ink' : 'border-transparent text-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <div className="p-5" role="tabpanel" id={`panel-${state.panelTab}`} aria-labelledby={`panel-tab-${state.panelTab}`}>
            {state.panelTab === 'position' && (
              <PositionPanel state={state} dispatch={dispatch} threshold={settings.confidenceThreshold} pieceSet={settings.pieceSet} />
            )}
            {state.panelTab === 'fen' && (
              <FenPanel state={state} dispatch={dispatch} copied={copiedFen} onCopyFen={copyFen} />
            )}
            {state.panelTab === 'export' && (
              <ExportPanel
                fen={validation.fen}
                valid={validation.valid}
                platform={settings.defaultPlatform}
                onPlatformChange={changePlatform}
                copied={copiedFen}
                onCopyFen={copyFen}
                onOpen={openPlatform}
              />
            )}
          </div>

          {/* Solid Deep Pine Teal PLAY VS STOCKFISH block */}
          <div className="flex flex-col gap-4 border-t border-line bg-pine p-6 text-pine-ink">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="display-title text-4xl text-accent">Play vs Stockfish</h2>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-pine-ink/85">
                You play
                <div className="inline-flex rounded-full border border-pine-ink/35 p-0.5" role="group" aria-label="Your colour">
                  {(['w', 'b'] as const).map((color) => (
                    <button
                      key={color}
                      type="button"
                      aria-pressed={state.playerColor === color}
                      onClick={() => choosePlayerColor(color)}
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold transition-colors ${
                        state.playerColor === color ? 'bg-accent text-accent-ink' : 'text-pine-ink/85 hover:text-pine-ink'
                      }`}
                    >
                      {color === 'w' ? 'White' : 'Black'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <p className="text-xs leading-relaxed text-pine-ink/90">
              {validation.valid
                ? `${DIFFICULTY_PRESETS[settings.difficulty].label} strength · the engine runs locally and is only downloaded when you start your first game.`
                : `Fix ${validation.errors.length} problem${validation.errors.length === 1 ? '' : 's'} in the Position tab to unlock play and export.`}
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                className="btn btn-accent px-6 py-2.5 text-sm font-extrabold"
                disabled={!validation.valid}
                onClick={() => dispatch({ type: 'START_PLAY' })}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                Play vs Stockfish
              </button>
            </div>
          </div>
        </aside>
      </div>
    );
  };

  const renderPlaying = () => {
    if (!game) return null;

    return (
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[minmax(0,1fr)_27rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="display-title text-4xl text-pine sm:text-5xl">Play vs Stockfish</h1>
              <p className="mt-1 text-xs font-medium text-muted">
                {sourceLabel(state.capture)} · started from {game.startFen.split(' ')[0]?.slice(0, 24)}…
              </p>
            </div>
            <span className="chip bg-surface-2 text-ink">
              {DIFFICULTY_PRESETS[settings.difficulty].label} · local engine
            </span>
          </div>

          <div className="mx-auto flex w-full max-w-[650px] items-stretch gap-3">
            <EvalBar score={engine.ui.score} flipped={state.flipped} />
            <div className="bl-board-pine relative min-w-0 flex-1">
              <ChessBoard
                board={gameBoard}
                flipped={state.flipped}
                interactive={playerTurn && !promotion}
                selectedSquare={playSelected}
                targets={playTargets}
                lastMove={game.lastMove}
                checkSquare={checkSquare}
                hintMove={engine.ui.hint}
                onSquareClick={onPlaySquareClick}
                canDragSquare={canDragPlaySquare}
                onPieceDragStart={onPlayDragStart}
                onPieceDrop={onPlayPieceDrop}
                ariaLabel="Game board"
                pieceSet={settings.pieceSet}
              />
              {promotion && (
                <div
                  className="absolute inset-0 z-10 flex items-center justify-center bg-black/60 p-4"
                  role="dialog"
                  aria-label="Choose a promotion piece"
                >
                  <div className="flex flex-col items-center gap-3 border-2 border-line-strong bg-surface p-5">
                    <p className="display-title text-2xl text-pine">Promote to</p>
                    <div className="flex gap-1.5">
                      {(['q', 'r', 'b', 'n'] as const).map((type) => {
                        const piece = (state.playerColor === 'w' ? type.toUpperCase() : type) as PieceCode;
                        return (
                          <button
                            key={type}
                            type="button"
                            aria-label={PIECE_NAMES[piece]}
                            onClick={() => choosePromotion(type)}
                            className="flex h-14 w-14 items-center justify-center border border-line-strong bg-surface-2 transition-colors hover:bg-accent"
                          >
                            <img src={pieceImages[piece]} alt="" className="h-12 w-12" draggable={false} aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setPromotion(null);
                        setPlaySelected(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="mx-auto flex w-full max-w-[650px] flex-wrap items-center gap-2.5 pl-10 sm:pl-11">
            <button
              type="button"
              className="btn btn-accent"
              disabled={!playerTurn || engine.hintLoading}
              onClick={() => engine.requestHint()}
            >
              <Sparkles className="h-4 w-4" aria-hidden="true" />
              {engine.hintLoading ? 'Thinking…' : 'Hint'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={game.moves.length === 0}
              onClick={() => dispatch({ type: 'TAKEBACK', plies: takebackPlies })}
            >
              <Undo2 className="h-4 w-4" aria-hidden="true" />
              Take back
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => dispatch({ type: 'FLIP_VIEW' })}>
              <FlipVertical2 className="h-4 w-4" aria-hidden="true" />
              Flip board
            </button>
            <span className="ml-auto text-xs font-bold text-muted">
              You are {state.playerColor === 'w' ? 'White' : 'Black'}
              {engineTurn ? ' · engine to move' : ''}
            </span>
          </div>
        </div>

        <PlayPanel
          state={state}
          dispatch={dispatch}
          engine={engine}
          difficulty={settings.difficulty}
          onDifficultyChange={(difficulty) => update({ difficulty })}
          pgnCopied={pgnCopied}
          onCopyPgn={copyPgn}
        />
      </div>
    );
  };

  const stageChip =
    state.stage === 'review' ? (
      <span className="chip bg-surface-2 text-ink">
        <ScanSearch className="h-3.5 w-3.5 text-pine" aria-hidden="true" />
        Review
      </span>
    ) : state.stage === 'playing' ? (
      <span className="chip bg-kelly text-kelly-ink">
        <Play className="h-3 w-3" aria-hidden="true" />
        Playing
      </span>
    ) : state.stage === 'detecting' ? (
      <span className="chip bg-lilac-soft text-ink">Reading…</span>
    ) : null;

  return (
    <div className="flex min-h-screen flex-col bg-page text-ink">
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={onFileInput} aria-hidden="true" tabIndex={-1} />
      <header className="sticky top-0 z-30 border-b border-line bg-page">
        <div className="mx-auto flex h-16 w-full max-w-[1400px] items-center gap-3 px-4 sm:px-6">
          <BrandMark className="h-9 w-9" />
          <div className="flex items-baseline gap-2.5 leading-tight">
            <p className="display-title text-2xl tracking-wide text-ink">Premove</p>
            <p className="hidden text-xs font-semibold text-muted sm:block">Any board, playable.</p>
          </div>
          {stageChip && <div className="ml-2">{stageChip}</div>}
          <div className="ml-auto flex items-center gap-2">
            <select
              aria-label="Piece set"
              title="Piece style"
              className="input w-auto py-1.5 pr-7 text-xs font-bold"
              value={settings.pieceSet}
              onChange={(event) => update({ pieceSet: event.target.value as PieceSet })}
            >
              {PIECE_SETS.map((set) => (
                <option key={set.id} value={set.id}>
                  {set.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={cycleTheme}
              aria-label={`${THEME_LABEL[settings.theme]} — switch theme`}
              title={`${THEME_LABEL[settings.theme]} — click to change`}
            >
              <ThemeIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{THEME_LABEL[settings.theme].replace(' theme', '')}</span>
            </button>
          </div>
        </div>
      </header>

      {!IS_EXTENSION && (
        <div className="border-b border-line bg-pine text-pine-ink">
          <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 text-xs sm:px-6">
            <span className="inline-flex items-center gap-2 font-semibold">
              <ScanSearch className="h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
              <span className="hidden sm:inline">Watching chess on YouTube? Pick any board in 1 click with the Chrome extension.</span>
              <span className="sm:hidden">1-click YouTube board picker</span>
            </span>
            <a
              href={CHROME_EXTENSION_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-accent btn-sm"
            >
              <span className="hidden sm:inline">Add to Chrome — Free</span>
              <span className="sm:hidden">Add to Chrome</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>
        </div>
      )}

      <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {state.stage === 'idle' && renderIdle()}
        {state.stage === 'detecting' && renderDetecting()}
        {state.stage === 'review' && renderReview()}
        {state.stage === 'playing' && renderPlaying()}
      </main>

      <footer className="border-t border-line bg-page">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-2 px-4 py-3 text-[11px] text-muted sm:px-6">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3 w-3 text-pine" aria-hidden="true" />
            Images, recognition and engine analysis stay on this device.
          </span>
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>Premove 0.2.0 · Stockfish 19 (GPLv3) · ChessTal classifier (MIT)</span>
            {!IS_EXTENSION && (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={CHROME_EXTENSION_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline underline-offset-2 hover:text-ink"
                >
                  Chrome Extension
                </a>
                <span aria-hidden="true">·</span>
                <a href="privacy.html" className="underline underline-offset-2 hover:text-ink">
                  Privacy
                </a>
              </>
            )}
          </span>
        </div>
      </footer>
    </div>
  );
}
