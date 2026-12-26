import { useEffect } from 'react';
import type { Dispatch } from 'react';
import { visionClient } from '../services/visionClient';
import type { WorkspaceAction, WorkspaceState } from '../workspace/state';

function messageOf(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

/**
 * Kicks off recognition whenever a capture enters the `detecting` stage. The
 * vision worker is a lazy singleton owned by `visionClient`; it stays warm for
 * subsequent captures so the ONNX session is only loaded once.
 */
export function useVisionDetection(state: WorkspaceState, dispatch: Dispatch<WorkspaceAction>): void {
  const capture = state.capture;
  const stage = state.stage;

  useEffect(() => {
    if (stage !== 'detecting' || !capture) return undefined;
    let alive = true;
    dispatch({ type: 'DETECT_PROGRESS', percent: 2, label: 'Preparing image' });
    visionClient
      .detect(capture.dataUrl, (percent, label) => {
        if (alive) dispatch({ type: 'DETECT_PROGRESS', percent, label });
      })
      .then((result) => {
        if (alive) dispatch({ type: 'DETECT_SUCCEEDED', result });
      })
      .catch((error: unknown) => {
        if (alive) dispatch({ type: 'DETECT_FAILED', error: messageOf(error, 'Recognition failed unexpectedly.') });
      });
    return () => {
      alive = false;
    };
  }, [stage, capture, dispatch]);
}
