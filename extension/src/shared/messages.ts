import type { BoundingBox, CaptureKind, DetectionResult, PendingCapture } from './types';

/** Messages exchanged between popup/workspace, the service worker and content scripts. */

export type PopupToBackground =
  | { type: 'START_VIEWPORT_CAPTURE'; tabId: number }
  | { type: 'START_PICKER'; tabId: number; mode: 'elements' | 'region' };

export type BackgroundToContent =
  | { type: 'BOARDLENS_START_PICKER'; mode: 'elements' | 'region' }
  | { type: 'BOARDLENS_STOP_PICKER' };

export interface PickedRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

export type ContentToBackground =
  | {
      type: 'BOARDLENS_PICKED';
      payload: {
        rect: PickedRect;
        kind: CaptureKind;
        label?: string;
        url?: string;
        title?: string;
        scrollIntoView?: boolean;
      };
    }
  | { type: 'BOARDLENS_CANCELLED' };

export type BackgroundResponse =
  | { ok: true; captureId?: string }
  | { ok: false; error: string };

export type WorkspaceToBackground =
  | { type: 'BOARDLENS_GET_CAPTURE'; captureId: string }
  | { type: 'BOARDLENS_CLEAR_CAPTURE'; captureId?: string }
  | { type: 'BOARDLENS_OPEN_WORKSPACE' }
  | { type: 'BOARDLENS_WRITE_CLIPBOARD'; text: string };

export type WorkspaceBackgroundResponse =
  | { ok: true; capture?: PendingCapture | null; written?: boolean }
  | { ok: false; error: string };

/** Messages between the workspace and the vision worker. */
export type VisionWorkerRequest = {
  type: 'DETECT';
  id: string;
  buffer: ArrayBuffer;
  mime: string;
};

export type VisionWorkerResponse =
  | { type: 'PROGRESS'; id: string; percent: number; label: string }
  | { type: 'RESULT'; id: string; result: DetectionResult }
  | { type: 'ERROR'; id: string; message: string };

export type PickedElementInfo = {
  rect: BoundingBox;
  label: string;
  kind: CaptureKind;
  url?: string;
};
