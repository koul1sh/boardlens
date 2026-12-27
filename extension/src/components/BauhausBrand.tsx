import type { EngineScore } from '../services/engine/protocol';
import { formatScore } from '../services/engine/protocol';

/** Flat Kelly-green square with Cobalt-blue geometric rook mark. */
export function BrandMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      className={`shrink-0 ${className}`}
      role="img"
      aria-hidden="true"
    >
      <rect width="40" height="40" fill="#58B86E" />
      <path
        d="M11 10h4.5v4.5h2.25V10h4.5v4.5h2.25V10H29v9l-2.5 2.5V27h2.5v3H11v-3h2.5v-5.5L11 19v-9Z"
        fill="#3F62C4"
      />
    </svg>
  );
}

/** Flush horizontal row of 6 flat Bauhaus geometric chess tiles. */
export function BauhausTileStrip({ className = '' }: { className?: string }) {
  return (
    <div className={`grid w-full grid-cols-6 overflow-hidden ${className}`} aria-hidden="true">
      {/* 1: Pine & Lilac checkerboard */}
      <svg viewBox="0 0 60 60" className="block h-full w-full">
        <rect width="60" height="60" fill="#E0A1CA" />
        <rect x="0" y="0" width="20" height="20" fill="#2E7D6B" />
        <rect x="40" y="0" width="20" height="20" fill="#2E7D6B" />
        <rect x="20" y="20" width="20" height="20" fill="#2E7D6B" />
        <rect x="0" y="40" width="20" height="20" fill="#2E7D6B" />
        <rect x="40" y="40" width="20" height="20" fill="#2E7D6B" />
      </svg>

      {/* 2: Vermilion notched circle on Sun Yellow */}
      <svg viewBox="0 0 60 60" className="block h-full w-full">
        <rect width="60" height="60" fill="#F4DE5C" />
        <circle cx="30" cy="30" r="24" fill="#D94130" />
        <rect x="30" y="28" width="26" height="4" fill="#F4DE5C" />
      </svg>

      {/* 3: Cobalt geometric knight on Kelly Green */}
      <svg viewBox="0 0 60 60" className="block h-full w-full">
        <rect width="60" height="60" fill="#58B86E" />
        <path
          d="M18 60c0-14 6-22 10-28l-8 3-5-8 14-14 7-3 5 6c5 6 8 15 8 26v18H18Z"
          fill="#3F62C4"
        />
      </svg>

      {/* 4: Sun Yellow 8-point asterisk on Vermilion Red */}
      <svg viewBox="0 0 60 60" className="block h-full w-full">
        <rect width="60" height="60" fill="#D94130" />
        <g stroke="#F4DE5C" strokeWidth="6" strokeLinecap="butt">
          <line x1="30" y1="10" x2="30" y2="50" />
          <line x1="10" y1="30" x2="50" y2="30" />
          <line x1="16" y1="16" x2="44" y2="44" />
          <line x1="44" y1="16" x2="16" y2="44" />
        </g>
      </svg>

      {/* 5: Kelly Green 5-point star on Deep Violet */}
      <svg viewBox="0 0 60 60" className="block h-full w-full">
        <rect width="60" height="60" fill="#5A4B9B" />
        <polygon
          points="30,10 35.8,22.4 49.5,24.1 39.4,33.5 42,47 30,40.3 18,47 20.6,33.5 10.5,24.1 24.2,22.4"
          fill="#58B86E"
        />
      </svg>

      {/* 6: Lilac square inside Deep Violet */}
      <svg viewBox="0 0 60 60" className="block h-full w-full">
        <rect width="60" height="60" fill="#5A4B9B" />
        <rect x="19" y="19" width="22" height="22" fill="#E0A1CA" />
      </svg>
    </div>
  );
}

/** Compute white's visual share (5%..95%) from a Stockfish score. */
function whitePercent(score: EngineScore | null | undefined): number {
  if (!score) return 50;
  if (score.type === 'mate') {
    if (score.value === 0) return 50;
    return score.value > 0 ? 96 : 4;
  }
  const pawns = score.value / 100;
  const clamped = Math.max(-8, Math.min(8, pawns));
  return Math.round(50 + (clamped / 8) * 44);
}

/** Crisp flat vertical evaluation bar for Play vs Stockfish. */
export function EvalBar({ score, flipped = false }: { score: EngineScore | null | undefined; flipped?: boolean }) {
  const wPct = whitePercent(score);
  const topPct = flipped ? wPct : 100 - wPct;
  const label = formatScore(score ?? undefined, 'w');

  return (
    <div
      className="relative flex w-7 shrink-0 flex-col overflow-hidden border-[1.5px] border-line-strong bg-white sm:w-8"
      aria-label={`Engine evaluation ${label}`}
      title={`Evaluation (White): ${label}`}
    >
      <div
        className="w-full transition-[height] duration-300"
        style={{
          height: `${topPct}%`,
          backgroundColor: flipped ? '#ffffff' : '#1d1d1b',
        }}
      />
      <div
        className="w-full flex-1 transition-[height] duration-300"
        style={{
          backgroundColor: flipped ? '#1d1d1b' : '#ffffff',
        }}
      />
      <span
        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 bg-white/95 py-0.5 text-center font-mono text-[9px] font-bold text-[#1d1d1b]"
      >
        {label}
      </span>
    </div>
  );
}
