/// <reference lib="webworker" />

import type { VisionWorkerRequest, VisionWorkerResponse } from '../shared/messages';
import { runVisionPipeline, type VisionDeps } from '../vision/pipeline';
import type { RgbaImage } from '../vision/sceneSearch';

// Classic worker: ONNX Runtime's ESM build is loaded with dynamic import(),
// which resolves to a packaged chrome-extension:// URL. Everything else in the
// pipeline (detection, perspective warping, classification) is local code, so
// the worker never needs eval()/new Function() and runs under the MV3 CSP.

type OrtRuntime = VisionDeps['ort'] & {
  env: { wasm: { wasmPaths: string; numThreads: number; proxy: boolean } };
};

/**
 * Resolve a packaged worker asset. Inside the extension this uses
 * chrome.runtime.getURL(); on the Vite dev server / e2e harness (where chrome
 * APIs are absent) it falls back to an absolute path from the site root.
 */
function extensionAsset(path: string): string {
  if (typeof chrome !== 'undefined' && chrome.runtime?.getURL) return chrome.runtime.getURL(path);
  return new URL(path.replace(/^\/+/, ''), self.location.href).href;
}

let depsPromise: Promise<Omit<VisionDeps, 'onProgress'>> | null = null;

async function loadOrtAndSession(): Promise<{ ort: OrtRuntime; session: VisionDeps['session'] }> {
  const ort = (await import(/* @vite-ignore */ extensionAsset('vendor/ort.wasm.min.mjs'))) as OrtRuntime;
  ort.env.wasm.wasmPaths = extensionAsset('vendor/');
  // Single-threaded WASM inside this worker: no SharedArrayBuffer, no proxy
  // worker, no COOP/COEP requirements, and full MV3 CSP compatibility.
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  const response = await fetch(extensionAsset('models/chess-square-classifier.onnx'));
  if (!response.ok) throw new Error(`Could not load the recognition model (HTTP ${response.status}).`);
  const model = new Uint8Array(await response.arrayBuffer());
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  return { ort, session };
}

async function loadDepsOnce(): Promise<Omit<VisionDeps, 'onProgress'>> {
  if (!depsPromise) {
    depsPromise = loadOrtAndSession();
    depsPromise.catch(() => {
      depsPromise = null;
    });
  }
  return depsPromise;
}

async function decodeImage(buffer: ArrayBuffer, mime: string): Promise<RgbaImage> {
  const bitmap = await createImageBitmap(new Blob([buffer], { type: mime || 'image/png' }));
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    bitmap.close();
    throw new Error('This browser could not create a 2D canvas for image decoding.');
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const imageData = context.getImageData(0, 0, width, height);
  return { width, height, data: imageData.data };
}

function post(message: VisionWorkerResponse): void {
  (self as unknown as DedicatedWorkerGlobalScope).postMessage(message);
}

self.onmessage = async (event: MessageEvent<VisionWorkerRequest>) => {
  const request = event.data;
  if (!request || request.type !== 'DETECT') return;
  try {
    post({ type: 'PROGRESS', id: request.id, percent: 2, label: 'Loading the on-device vision engine' });
    const deps = await loadDepsOnce();
    const image = await decodeImage(request.buffer, request.mime);
    const result = await runVisionPipeline(image, {
      ...deps,
      onProgress: (percent, label) => post({ type: 'PROGRESS', id: request.id, percent, label }),
    });
    post({ type: 'RESULT', id: request.id, result });
  } catch (error) {
    post({
      type: 'ERROR',
      id: request.id,
      message: error instanceof Error ? error.message : 'Recognition failed unexpectedly.',
    });
  }
};
