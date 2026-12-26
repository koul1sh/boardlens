import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ChangeEvent, DragEvent } from 'react';
import {
  Check,
  Copy,
  Eraser,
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
import { assetUrl } from '../utils/asset';
import { readImageFile } from '../utils/image';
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
      <div className="mx-auto grid w-full max-w-5xl gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="card p-6 sm:p-8">
          <span className="chip bg-accent/60 text-accent-ink">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Local-first board recognition
          </span>
          <h1 className="mt-3 text-3xl font-extrabold leading-[1.1] tracking-tight sm:text-4xl">
            Turn any chess position into a playable game.
          </h1>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-muted">
            Drop in a screenshot, a diagram, or a paused YouTube frame. BoardLens finds the board, reads all 64 squares on your
            device, and lets you fix anything before playing Stockfish or sending the FEN to Lichess or Chess.com.
          </p>

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={onDrop}
            className={`mt-6 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
              dragActive ? 'border-accent-strong bg-accent/15' : 'border-line-strong bg-surface-2'
            }`}
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand text-on-brand">
              <Upload className="h-5 w-5" aria-hidden="true" />
            </span>
            <p className="text-sm font-bold">{dragActive ? 'Drop the image to start reading it' : 'Drag & drop an image here'}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" className="btn btn-accent" onClick={() => fileInputRef.current?.click()}>
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
                Choose an image
              </button>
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
            <div role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm text-danger">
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
            <div className="mt-5 flex items-center gap-3 rounded-xl border border-line bg-surface-2 p-3">
              <img
                src={capture.dataUrl}
                alt="Capture that could not be read automatically"
                className="h-20 w-28 rounded-lg border border-line object-contain"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold">{sourceLabel(capture)}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {capture.width} × {capture.height} px · {captureKindLabel(capture.source.kind)}
                </p>
                <p className="mt-1 text-xs text-muted">
                  If the board is only part of this image, crop tighter (or use “Select region” from the toolbar popup) and try
                  again.
                </p>
              </div>
            </div>
          )}
        </section>

        <aside className="flex flex-col gap-4">
          <div className="card p-4">
            <h2 className="flex items-center gap-2 text-sm font-extrabold">
              <ScanSearch className="h-4 w-4 text-accent-strong" aria-hidden="true" />
              Capture straight from a page
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Open the BoardLens toolbar popup on a YouTube video, an online game or an article. Capture the visible tab, pick a
              board on the page, or drag a region — it opens here automatically. The popup is only a launcher; no script runs
              on pages until you ask for one.
            </p>
          </div>
          <div className="card p-4">
            <h2 className="flex items-center gap-2 text-sm font-extrabold">
              <Lock className="h-4 w-4 text-accent-strong" aria-hidden="true" />
              Private by design
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Recognition, editing and the Stockfish engine all run inside this extension. Images never leave your browser, and
              nothing is sent anywhere until you open a Lichess or Chess.com link yourself.
            </p>
          </div>
          <div className="card p-4">
            <h2 className="flex items-center gap-2 text-sm font-extrabold">
              <ShieldCheck className="h-4 w-4 text-accent-strong" aria-hidden="true" />
              What happens next
            </h2>
            <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-relaxed text-muted">
              <li>The board is located and all 64 squares are classified locally.</li>
              <li>You review the reading, with low-confidence squares flagged.</li>
              <li>Fix any square, set side to move and castling, and check legality.</li>
              <li>Play Stockfish or send the exact FEN to Lichess / Chess.com.</li>
            </ol>
          </div>
        </aside>
      </div>
    );
  };

  const renderDetecting = () => {
    const percent = state.progress?.percent ?? 0;
    const label = state.progress?.label ?? 'Preparing image';
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <div className="card overflow-hidden">
          <div className="relative flex max-h-[58vh] items-center justify-center bg-[#0b120f] p-3">
            {state.capture && (
              <img
                src={state.capture.dataUrl}
                alt="Captured image being analysed"
                className="max-h-[52vh] w-auto max-w-full rounded-lg object-contain opacity-95"
              />
            )}
            <div
              className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-accent/15 to-transparent"
              aria-hidden="true"
            />
          </div>
          <div className="flex flex-col gap-3 p-5">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-sm font-extrabold">Reading the board on your device…</p>
                <p className="mt-0.5 text-xs text-muted" aria-live="polite">
                  {label}
                </p>
              </div>
              <span className="font-mono text-sm font-bold">{Math.round(percent)}%</span>
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-surface-3"
              role="progressbar"
              aria-label="Recognition progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(percent)}
            >
              <div
                className="h-full rounded-full bg-accent-strong transition-[width] duration-300"
                style={{ width: `${Math.max(3, percent)}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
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
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Review the position</h1>
            <p className="mt-0.5 text-xs text-muted">
              {sourceLabel(capture)}
              {state.detection ? ` · ${state.detection.boards.length} board${state.detection.boards.length === 1 ? '' : 's'} found · ${state.detection.elapsedMs} ms` : ''}
            </p>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={startOver}>
            <ImagePlus className="h-3.5 w-3.5" aria-hidden="true" />
            New image
          </button>
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[minmax(0,1fr)_27rem]">
          {/* Left: board + editing */}
          <div className="flex min-w-0 flex-col gap-4">
            <div className="card flex flex-col gap-3 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-lg bg-surface-2 p-1" role="group" aria-label="Edit tool">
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
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-bold transition-colors ${
                          active ? 'bg-brand text-on-brand shadow-sm' : 'text-muted hover:text-ink'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        {tool.label}
                      </button>
                    );
                  })}
                </div>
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
                        className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
                          active
                            ? 'border-transparent bg-accent shadow-sm'
                            : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2'
                        }`}
                      >
                        <img src={pieceImages[piece]} alt="" className="h-7 w-7" draggable={false} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
                <p className="mr-auto flex items-center gap-1.5 text-xs text-muted">
                  <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {state.tool === 'place'
                    ? `Click a square to place the ${PIECE_NAMES[state.palettePiece].toLowerCase()}.`
                    : toolMeta.hint}
                </p>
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

            {state.notice && (
              <div className="flex items-start gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 text-xs font-semibold text-ink">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
                <span className="flex-1 leading-relaxed">{state.notice}</span>
                <button
                  type="button"
                  className="rounded p-0.5 text-muted hover:text-ink"
                  aria-label="Dismiss notice"
                  onClick={() => dispatch({ type: 'DISMISS_NOTICE' })}
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="mx-auto w-full max-w-[620px]">
              <ChessBoard
                board={state.position.board}
                flipped={state.flipped}
                interactive
                selectedSquare={state.selectedSquare}
                lowConfidence={lowSet}
                onSquareClick={(index) => dispatch({ type: 'SQUARE_CLICK', index })}
                ariaLabel="Position editor board"
                pieceSet={settings.pieceSet}
              />
            </div>

            <div className="card mx-auto flex w-full max-w-[620px] items-center gap-2 px-3 py-2">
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
              <div className="card mx-auto flex w-full max-w-[620px] flex-col gap-3 p-3 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <img
                    src={capture.dataUrl}
                    alt={`Source image: ${sourceLabel(capture)}`}
                    className="h-16 w-24 shrink-0 rounded-lg border border-line bg-surface-2 object-contain"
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
                            className={`overflow-hidden rounded-lg border-2 bg-surface-2 transition-colors ${
                              active ? 'border-accent-strong' : 'border-line hover:border-line-strong'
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

          {/* Right: panels */}
          <aside className="flex min-w-0 flex-col gap-4">
            <div className="card overflow-hidden">
              <div className="flex gap-1 border-b border-line bg-surface-2/60 px-2 pt-2" role="tablist" aria-label="Position panels">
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
                      className={`rounded-t-lg px-3 py-2 text-sm font-bold transition-colors ${
                        active ? 'bg-surface text-ink' : 'text-muted hover:text-ink'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <div className="p-4" role="tabpanel" id={`panel-${state.panelTab}`} aria-labelledby={`panel-tab-${state.panelTab}`}>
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
            </div>

            <div className="card flex flex-col gap-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="label">Play against Stockfish</span>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-muted">
                  You play
                  <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-surface-2 p-0.5" role="group" aria-label="Your colour">
                    {(['w', 'b'] as const).map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-pressed={state.playerColor === color}
                        onClick={() => choosePlayerColor(color)}
                        className={`rounded-md px-2 py-1 text-xs font-bold transition-colors ${
                          state.playerColor === color ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink'
                        }`}
                      >
                        {color === 'w' ? 'White' : 'Black'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-accent w-full py-3 text-base"
                disabled={!validation.valid}
                onClick={() => dispatch({ type: 'START_PLAY' })}
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                Play vs Stockfish
              </button>
              <p className="text-xs leading-relaxed text-muted">
                {validation.valid
                  ? `${DIFFICULTY_PRESETS[settings.difficulty].label} strength · the engine runs locally and is only downloaded when you start your first game.`
                  : `Fix ${validation.errors.length} problem${validation.errors.length === 1 ? '' : 's'} in the Position tab to unlock play and export.`}
              </p>
            </div>
          </aside>
        </div>
      </div>
    );
  };

  const renderPlaying = () => {
    if (!game) return null;
    return (
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">Play vs Stockfish</h1>
            <p className="mt-0.5 text-xs text-muted">
              {sourceLabel(state.capture)} · started from {game.startFen.split(' ')[0]?.slice(0, 24)}…
            </p>
          </div>
          <span className="chip bg-surface-2 text-muted">
            {DIFFICULTY_PRESETS[settings.difficulty].label} · local engine
          </span>
        </div>

        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_24rem] xl:grid-cols-[minmax(0,1fr)_27rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="relative mx-auto w-full max-w-[620px]">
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
                ariaLabel="Game board"
                pieceSet={settings.pieceSet}
              />
              {promotion && (
                <div
                  className="absolute inset-0 z-10 flex items-center justify-center rounded-xl bg-black/55 p-4 backdrop-blur-[2px]"
                  role="dialog"
                  aria-label="Choose a promotion piece"
                >
                  <div className="flex flex-col items-center gap-3 rounded-2xl bg-surface p-4 shadow-float">
                    <p className="text-sm font-extrabold">Promote to</p>
                    <div className="flex gap-1.5">
                      {(['q', 'r', 'b', 'n'] as const).map((type) => {
                        const piece = (state.playerColor === 'w' ? type.toUpperCase() : type) as PieceCode;
                        return (
                          <button
                            key={type}
                            type="button"
                            aria-label={PIECE_NAMES[piece]}
                            onClick={() => choosePromotion(type)}
                            className="flex h-14 w-14 items-center justify-center rounded-xl border border-line-strong bg-surface-2 transition-colors hover:border-accent-strong hover:bg-accent/40"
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

            <div className="mx-auto flex w-full max-w-[620px] flex-wrap items-center gap-2">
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
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!playerTurn || engine.hintLoading}
                onClick={() => engine.requestHint()}
              >
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                {engine.hintLoading ? 'Thinking…' : 'Hint'}
              </button>
              <span className="ml-auto text-xs font-semibold text-muted">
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
      </div>
    );
  };

  const stageChip =
    state.stage === 'review' ? (
      <span className="chip bg-surface-2 text-muted">
        <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
        Review
      </span>
    ) : state.stage === 'playing' ? (
      <span className="chip bg-accent text-accent-ink">
        <Play className="h-3 w-3" aria-hidden="true" />
        Playing
      </span>
    ) : state.stage === 'detecting' ? (
      <span className="chip bg-surface-2 text-muted">Reading…</span>
    ) : null;

  return (
    <div className="flex min-h-screen flex-col">
      <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={onFileInput} aria-hidden="true" tabIndex={-1} />
      <header className="sticky top-0 z-30 border-b border-line bg-page/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 w-full max-w-[1400px] items-center gap-3 px-4 sm:px-6">
          <img src={assetUrl('icons/logo.svg')} alt="" className="h-9 w-9 rounded-xl shadow-sm" aria-hidden="true" />
          <div className="leading-tight">
            <p className="text-[15px] font-extrabold tracking-tight">BoardLens</p>
            <p className="text-[11px] font-semibold text-muted">Any board, playable.</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            {stageChip}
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

      <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-5 sm:px-6 sm:py-6">
        {state.stage === 'idle' && renderIdle()}
        {state.stage === 'detecting' && renderDetecting()}
        {state.stage === 'review' && renderReview()}
        {state.stage === 'playing' && renderPlaying()}
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center justify-between gap-2 px-4 py-3 text-[11px] text-muted sm:px-6">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3 w-3" aria-hidden="true" />
            Images, recognition and engine analysis stay on this device.
          </span>
          <span>BoardLens 0.1.0 · Stockfish 19 (GPLv3) · ChessTal classifier (MIT)</span>
        </div>
      </footer>
    </div>
  );
}
