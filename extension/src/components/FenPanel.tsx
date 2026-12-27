import type { Dispatch } from 'react';
import { Check, ClipboardPaste, Copy, FileInput, TriangleAlert } from 'lucide-react';
import { positionToFen } from '../chess/position';
import type { WorkspaceAction, WorkspaceState } from '../workspace/state';

export interface FenPanelProps {
  state: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
  copied: boolean;
  onCopyFen: () => void;
}

export function FenPanel({ state, dispatch, copied, onCopyFen }: FenPanelProps) {
  const currentFen = positionToFen(state.position);
  const pending = state.fenInput.trim();
  const canLoad = pending.length > 0 && pending !== currentFen;

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2.5">
        <label htmlFor="fen-input" className="display-title text-2xl text-cobalt">
          Load a position from FEN
        </label>
        <textarea
          id="fen-input"
          className="input min-h-[5.5rem] resize-y font-mono text-xs leading-relaxed"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
          value={state.fenInput}
          onChange={(event) => dispatch({ type: 'SET_FEN_INPUT', value: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              dispatch({ type: 'LOAD_FEN' });
            }
          }}
        />
        {state.fenError && (
          <p role="alert" className="flex gap-1.5 border border-danger/40 bg-danger-soft px-3 py-2 text-xs font-semibold leading-relaxed text-danger">
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {state.fenError}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!canLoad}
            onClick={() => dispatch({ type: 'LOAD_FEN' })}
          >
            <FileInput className="h-3.5 w-3.5" aria-hidden="true" />
            Load FEN
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCopyFen}>
            {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copied ? 'Copied' : 'Copy current FEN'}
          </button>
          <span className="text-[11px] text-muted">
            <span className="kbd">Ctrl</span> + <span className="kbd">Enter</span> loads
          </span>
        </div>
        <p className="flex gap-1.5 text-xs leading-relaxed text-muted">
          <ClipboardPaste className="mt-0.5 h-3.5 w-3.5 shrink-0 text-pine" aria-hidden="true" />
          Only legal positions are accepted. A placement-only FEN is padded with White to move and no castling, en passant or
          clocks. A rejected FEN never changes the board.
        </p>
      </section>

      <section className="flex flex-col gap-1.5 border-t border-line pt-4">
        <span className="label">Current position</span>
        <code className="block break-all border border-line bg-surface-2 px-3 py-2 font-mono text-[11px] leading-relaxed text-ink">
          {currentFen}
        </code>
      </section>
    </div>
  );
}
