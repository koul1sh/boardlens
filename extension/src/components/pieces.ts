import type { PieceCode, PieceSet } from '../shared/types';

const modules = import.meta.glob('../assets/pieces/*/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

export interface PieceSetInfo {
  id: PieceSet;
  label: string;
  credit: string;
}

/** Bundled piece sets, in the order shown in the settings selector. */
export const PIECE_SETS: readonly PieceSetInfo[] = [
  { id: 'chessnut', label: 'Chessnut', credit: 'Alexis Luengas · Apache-2.0' },
  { id: 'cburnett', label: 'Cburnett', credit: 'Colin M.L. Burnett · GPLv2+' },
  { id: 'merida', label: 'Merida', credit: 'Armando Hernandez Marroquin · GPLv2+' },
];

function buildPieceImagesBySet(): Record<PieceSet, Record<PieceCode, string>> {
  const bySet = {} as Record<PieceSet, Partial<Record<PieceCode, string>>>;
  for (const set of PIECE_SETS) bySet[set.id] = {};
  for (const [path, url] of Object.entries(modules)) {
    const match = /\/([a-z0-9-]+)\/([wb])([KQRBNP])\.svg$/i.exec(path);
    if (!match) continue;
    const setId = match[1] as PieceSet;
    const target = bySet[setId];
    if (!target) continue;
    const color = match[2] === 'w' ? 'w' : 'b';
    const type = match[3]!.toLowerCase();
    const code = (color === 'w' ? type.toUpperCase() : type) as PieceCode;
    target[code] = url;
  }
  for (const set of PIECE_SETS) {
    const images = bySet[set.id]!;
    for (const code of ['P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k'] as const) {
      if (!images[code]) throw new Error(`Piece set "${set.id}" is missing ${code}.svg`);
    }
  }
  return bySet as Record<PieceSet, Record<PieceCode, string>>;
}

export const PIECE_IMAGES_BY_SET: Record<PieceSet, Record<PieceCode, string>> = buildPieceImagesBySet();

/** Default set, kept as a named export for callers that do not deal with settings. */
export const PIECE_IMAGES: Record<PieceCode, string> = PIECE_IMAGES_BY_SET.chessnut;

export function pieceImagesFor(set: PieceSet | undefined): Record<PieceCode, string> {
  return (set && PIECE_IMAGES_BY_SET[set]) || PIECE_IMAGES_BY_SET.chessnut;
}

export const PIECE_NAMES: Record<PieceCode, string> = {
  P: 'White pawn',
  N: 'White knight',
  B: 'White bishop',
  R: 'White rook',
  Q: 'White queen',
  K: 'White king',
  p: 'Black pawn',
  n: 'Black knight',
  b: 'Black bishop',
  r: 'Black rook',
  q: 'Black queen',
  k: 'Black king',
};

/** Order used by palette pickers (White first, then Black; pawn → king within each). */
export const PALETTE_ORDER: PieceCode[] = ['K', 'Q', 'R', 'B', 'N', 'P', 'k', 'q', 'r', 'b', 'n', 'p'];
