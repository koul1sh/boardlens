/** Core shared types. Kept dependency-free so workers, content scripts and pages can all import them. */

export type PieceColor = 'w' | 'b';
export type PieceType = 'p' | 'n' | 'b' | 'r' | 'q' | 'k';
export type PieceCode =
  | 'P'
  | 'N'
  | 'B'
  | 'R'
  | 'Q'
  | 'K'
  | 'p'
  | 'n'
  | 'b'
  | 'r'
  | 'q'
  | 'k';

export type BoardOrientation = 'white' | 'black';
export type BoardArray = (PieceCode | null)[];

export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
export const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;

export const PIECE_CODES: readonly PieceCode[] = [
  'P',
  'N',
  'B',
  'R',
  'Q',
  'K',
  'p',
  'n',
  'b',
  'r',
  'q',
  'k',
];

/** Board index 0 = a8 (top-left from White's view), 63 = h1. */
export function squareToIndex(square: string): number {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  return (8 - rank) * 8 + file;
}

export function indexToSquare(index: number): string {
  const file = index % 8;
  const rank = 8 - Math.floor(index / 8);
  return `${FILES[file]}${rank}`;
}

export function isPieceCode(value: string): value is PieceCode {
  return (PIECE_CODES as readonly string[]).includes(value);
}

export function pieceColor(piece: PieceCode): PieceColor {
  return piece === piece.toUpperCase() ? 'w' : 'b';
}

export function pieceType(piece: PieceCode): PieceType {
  return piece.toLowerCase() as PieceType;
}

/** Convert a 64-char placement string ('.' or '1' for empty) into a board array. */
export function placementToBoard(placement: string): BoardArray {
  if (placement.length !== 64) {
    throw new Error(`Expected 64 square characters, received ${placement.length}`);
  }
  return [...placement].map((char) => {
    if (char === '.' || char === '1') return null;
    if (!isPieceCode(char)) throw new Error(`Unknown piece code: ${char}`);
    return char;
  });
}

/** Convert a board array into a 64-char placement string using '.' for empty squares. */
export function boardToPlacement(board: BoardArray): string {
  if (board.length !== 64) throw new Error(`Expected 64 squares, received ${board.length}`);
  return board.map((piece) => piece ?? '.').join('');
}

export interface PositionState {
  /** 64 entries, index 0 = a8 … 63 = h1. */
  board: BoardArray;
  turn: PieceColor;
  castling: { K: boolean; Q: boolean; k: boolean; q: boolean };
  /** Target square of a double pawn push, e.g. "e3", or null. */
  enPassant: string | null;
  halfmove: number;
  fullmove: number;
}

export interface SquarePrediction {
  square: string;
  piece: PieceCode | null;
  /** Softmax probability of the winning class, 0..1. */
  confidence: number;
  /** Top three class probabilities for the inspection panel. */
  top: Array<{ piece: PieceCode | null; probability: number }>;
}

export interface OrientationHypothesis {
  placement: string;
  squares: SquarePrediction[];
  plausibility: number;
  averageConfidence: number;
  lowConfidenceCount: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type BoardDetectionMethod = 'contour' | 'comb' | 'scene';

export interface DetectedBoard {
  id: string;
  corners: [Point, Point, Point, Point];
  bbox: BoundingBox;
  score: number;
  method: BoardDetectionMethod;
  previewDataUrl: string;
  /** The placement as read with White at the bottom (row 0 = rank 8). */
  hypotheses: Record<BoardOrientation, OrientationHypothesis>;
  recommendedOrientation: BoardOrientation;
  /** True when the image was read upside down: rotated 180° before tiling because its pieces were inverted. */
  autoRotated: boolean;
  /** Provisional FEN using White to move and inferred castling rights. */
  fen: string;
}

export interface DetectionResult {
  image: { width: number; height: number };
  boards: DetectedBoard[];
  elapsedMs: number;
  model: string;
}

export type CaptureKind = 'viewport' | 'element' | 'region' | 'video' | 'file' | 'clipboard';

export interface PendingCapture {
  id: string;
  dataUrl: string;
  width: number;
  height: number;
  source: {
    kind: CaptureKind;
    url?: string;
    title?: string;
    label?: string;
  };
  capturedAt: number;
}

export type Platform = 'lichess' | 'chesscom';

export type EngineDifficulty = 'beginner' | 'casual' | 'club' | 'expert' | 'master';

export type PieceSet = 'chessnut' | 'cburnett' | 'merida';

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  confidenceThreshold: number;
  defaultPlatform: Platform;
  difficulty: EngineDifficulty;
  playerColor: PieceColor;
  pieceSet: PieceSet;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  confidenceThreshold: 0.8,
  defaultPlatform: 'lichess',
  difficulty: 'club',
  playerColor: 'w',
  pieceSet: 'cburnett',
};

export interface LastSession {
  fen: string;
  orientation: BoardOrientation;
  updatedAt: number;
  sourceLabel?: string;
}
