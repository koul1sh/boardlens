import { Check, Copy, ExternalLink, ShieldCheck } from 'lucide-react';
import type { Platform } from '../shared/types';
import { chesscomAnalysisUrl, chesscomHandoff, lichessAnalysisUrl, platformNote } from '../services/platform';

export interface ExportPanelProps {
  fen: string;
  valid: boolean;
  platform: Platform;
  onPlatformChange: (platform: Platform) => void;
  copied: boolean;
  onCopyFen: () => void;
  onOpen: () => void;
}

export function ExportPanel({ fen, valid, platform, onPlatformChange, copied, onCopyFen, onOpen }: ExportPanelProps) {
  const handoff = chesscomHandoff(fen);

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2.5">
        <span className="display-title text-2xl text-pine">Send this position to</span>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Analysis platform">
          {(['lichess', 'chesscom'] as const).map((option) => {
            const active = platform === option;
            return (
              <button
                key={option}
                type="button"
                aria-pressed={active}
                onClick={() => onPlatformChange(option)}
                className={`flex flex-col items-start gap-0.5 border-[1.5px] px-3 py-2.5 text-left transition-colors ${
                  active ? 'border-brand bg-brand text-on-brand' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2'
                }`}
              >
                <span className="text-sm font-extrabold">{option === 'lichess' ? 'Lichess' : 'Chess.com'}</span>
                <span className={`text-[11px] font-medium ${active ? 'text-on-brand/75' : 'text-muted'}`}>
                  {option === 'lichess' ? 'Exact FEN link' : 'FEN link + play vs computer'}
                </span>
              </button>
            );
          })}
        </div>
        <p className="text-xs leading-relaxed text-muted">{platformNote(platform)}</p>
      </section>

      {!valid && (
        <p role="alert" className="border border-danger/40 bg-danger-soft px-3 py-2 text-xs font-semibold text-danger">
          This position is not legal yet. Fix the problems in the Position tab before sending it to {platform === 'lichess' ? 'Lichess' : 'Chess.com'}.
        </p>
      )}

      {platform === 'lichess' ? (
        <section className="flex flex-col gap-2.5 border-t border-line pt-4">
          <span className="label">Analysis link</span>
          <code className="block break-all border border-line bg-surface-2 px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">
            {lichessAnalysisUrl(fen)}
          </code>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-accent" disabled={!valid} onClick={onOpen}>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Open in Lichess analysis
            </button>
            <button type="button" className="btn btn-secondary" onClick={onCopyFen}>
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copied ? 'FEN copied' : 'Copy FEN'}
            </button>
          </div>
        </section>
      ) : (
        <section className="flex flex-col gap-2.5 border-t border-line pt-4">
          <span className="label">Analysis link</span>
          <code className="block break-all border border-line bg-surface-2 px-3 py-2 font-mono text-[11px] leading-relaxed text-muted">
            {chesscomAnalysisUrl(fen)}
          </code>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-accent" disabled={!valid} onClick={onOpen}>
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              Open in Chess.com analysis
            </button>
            <button type="button" className="btn btn-secondary" onClick={onCopyFen}>
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              {copied ? 'FEN copied' : 'Copy FEN only'}
            </button>
          </div>
          <p className="text-xs leading-relaxed text-muted">{handoff.playHint}</p>
          <div className="border border-line bg-surface-2 px-4 py-3">
            <p className="text-[11px] font-semibold text-muted">Opening the link also copies the FEN as a fallback.</p>
            <ol className="mt-1.5 list-decimal space-y-1.5 pl-4 text-xs font-medium leading-relaxed text-muted">
              {handoff.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          <p className="text-[11px] leading-relaxed text-faint">
            Chess.com’s analysis link carries the FEN directly; if the site changes its format, the clipboard copy and the
            Load FEN steps above still get you to the same position.
          </p>
        </section>
      )}

      <p className="flex gap-1.5 text-[11px] leading-relaxed text-muted">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pine" aria-hidden="true" />
        BoardLens only sends the FEN text when you click an open button. Nothing is uploaded automatically.
      </p>
    </div>
  );
}
