import { describe, expect, it } from 'vitest';
import { sanitizeSettings } from '../src/services/settings';
import { DEFAULT_SETTINGS } from '../src/shared/types';
import { PIECE_IMAGES_BY_SET, PIECE_SETS, pieceImagesFor } from '../src/components/pieces';

describe('settings sanitization', () => {
  it('defaults to the Cburnett piece set', () => {
    expect(DEFAULT_SETTINGS.pieceSet).toBe('cburnett');
    expect(sanitizeSettings(undefined).pieceSet).toBe('cburnett');
  });

  it('keeps every bundled piece set and drops unknown values', () => {
    for (const set of PIECE_SETS) {
      expect(sanitizeSettings({ pieceSet: set.id }).pieceSet).toBe(set.id);
    }
    expect(sanitizeSettings({ pieceSet: 'not-a-set' }).pieceSet).toBe('cburnett');
    expect(sanitizeSettings({ pieceSet: 3 }).pieceSet).toBe('cburnett');
  });
});

describe('bundled piece sets', () => {
  const codes = ['P', 'N', 'B', 'R', 'Q', 'K', 'p', 'n', 'b', 'r', 'q', 'k'] as const;

  it('provides twelve SVG URLs for each set and a distinct image per set', () => {
    expect(PIECE_SETS.map((set) => set.id)).toEqual(['chessnut', 'cburnett', 'merida']);
    for (const set of PIECE_SETS) {
      const images = PIECE_IMAGES_BY_SET[set.id];
      for (const code of codes) expect(images[code]).toMatch(/\.svg|^data:image\/svg\+xml/);
      expect(new Set(codes.map((code) => images[code])).size).toBe(12);
    }
    expect(PIECE_IMAGES_BY_SET.chessnut.K).not.toBe(PIECE_IMAGES_BY_SET.cburnett.K);
    expect(PIECE_IMAGES_BY_SET.cburnett.K).not.toBe(PIECE_IMAGES_BY_SET.merida.K);
    expect(PIECE_IMAGES_BY_SET.merida.K).not.toBe(PIECE_IMAGES_BY_SET.chessnut.K);
  });

  it('falls back to Cburnett for undefined or unknown set ids', () => {
    expect(pieceImagesFor(undefined)).toBe(PIECE_IMAGES_BY_SET.cburnett);
    expect(pieceImagesFor('cburnett')).toBe(PIECE_IMAGES_BY_SET.cburnett);
    expect(pieceImagesFor('merida')).toBe(PIECE_IMAGES_BY_SET.merida);
  });
});
