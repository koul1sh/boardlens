import type { DetectionResult } from '../shared/types';
import type { VisionWorkerRequest, VisionWorkerResponse } from '../shared/messages';
import { dataUrlToBlob } from '../utils/image';

interface PendingDetection {
  resolve: (result: DetectionResult) => void;
  reject: (error: Error) => void;
  onProgress?: (percent: number, label: string) => void;
  timer: ReturnType<typeof setTimeout>;
}

export type WorkerFactory = () => Worker;

const defaultFactory: WorkerFactory = () => {
  const url = typeof chrome !== 'undefined' && chrome.runtime?.getURL
    ? chrome.runtime.getURL('vision.worker.js')
    : '/vision.worker.js';
  return new Worker(url);
};

/**
 * Lazy client for the packaged vision worker. The worker (pure-JS detection +
 * ONNX Runtime + model) is only created on the first detection and is reused
 * for later captures.
 */
export class VisionClient {
  private worker: Worker | null = null;
  private readonly pending = new Map<string, PendingDetection>();
  private counter = 0;

  constructor(private readonly createWorker: WorkerFactory = defaultFactory) {}

  async detect(
    dataUrl: string,
    onProgress?: (percent: number, label: string) => void,
    timeoutMs = 90_000,
  ): Promise<DetectionResult> {
    const blob = await dataUrlToBlob(dataUrl);
    const buffer = await blob.arrayBuffer();
    const worker = this.ensureWorker();
    const id = `vision-${Date.now()}-${(this.counter += 1)}`;

    return new Promise<DetectionResult>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Recognition timed out. The image may be too large — try a tighter crop.'));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, onProgress, timer });
      const request: VisionWorkerRequest = { type: 'DETECT', id, buffer, mime: blob.type || 'image/png' };
      try {
        worker.postMessage(request, [buffer]);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error('Could not send the image to the vision worker.'));
      }
    });
  }

  /** Cancel all in-flight work and release the worker's WASM memory. */
  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Recognition was cancelled.'));
    }
    this.pending.clear();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = this.createWorker();
    worker.onmessage = (event: MessageEvent<VisionWorkerResponse>) => this.handleMessage(event.data);
    worker.onerror = (event) => {
      const message = event.message || 'The vision worker crashed.';
      this.failAll(new Error(message));
      worker.terminate();
      if (this.worker === worker) this.worker = null;
    };
    this.worker = worker;
    return worker;
  }

  private handleMessage(message: VisionWorkerResponse): void {
    const entry = this.pending.get(message.id);
    if (!entry) return;
    if (message.type === 'PROGRESS') {
      entry.onProgress?.(message.percent, message.label);
      return;
    }
    clearTimeout(entry.timer);
    this.pending.delete(message.id);
    if (message.type === 'RESULT') entry.resolve(message.result);
    else entry.reject(new Error(message.message));
  }

  private failAll(error: Error): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }
}

export const visionClient = new VisionClient();
