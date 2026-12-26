/** Browser-side image helpers shared by the popup, service worker and workspace. */

export async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
  const [header, payload] = dataUrl.split(',', 2);
  if (!header || payload === undefined) throw new Error('Invalid data URL.');
  const mime = /data:([^;]+)/.exec(header)?.[1] ?? 'application/octet-stream';
  if (!header.includes(';base64')) return new Blob([decodeURIComponent(payload)], { type: mime });
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read image data.'));
    reader.readAsDataURL(blob);
  });
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export interface NormalizedImage {
  dataUrl: string;
  width: number;
  height: number;
}

interface DecodedBitmap {
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}

async function decodeBlob(blob: Blob): Promise<DecodedBitmap> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
  }
  // Fallback for contexts without createImageBitmap (older browsers, jsdom).
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('The image could not be decoded.'));
      image.src = url;
    });
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

function drawToCanvas(source: CanvasImageSource, width: number, height: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('2D canvas is unavailable.');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    // Transparent PNG diagrams are common; flatten onto white for JPEG and
    // predictable recognition.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.drawImage(source, 0, 0, width, height);
    return canvas;
  }
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas is unavailable.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.drawImage(source, 0, 0, width, height);
  return canvas;
}

async function canvasToBlob(canvas: HTMLCanvasElement | OffscreenCanvas, type: string, quality?: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Canvas encoding failed.'))), type, quality);
  });
}

/**
 * Decode, flatten onto white and resize an image so its longest side is at most
 * `maxDimension`. PNG diagrams that are already small stay lossless; large or
 * opaque captures are encoded as high-quality JPEG to respect session storage
 * quotas without hurting recognition.
 */
export async function normalizeImageBlob(
  blob: Blob,
  options: { maxDimension?: number; forceJpeg?: boolean; quality?: number } = {},
): Promise<NormalizedImage> {
  const maxDimension = options.maxDimension ?? 2560;
  const quality = options.quality ?? 0.94;
  const decoded = await decodeBlob(blob);
  try {
    const scale = Math.min(1, maxDimension / Math.max(decoded.width, decoded.height));
    const width = Math.max(1, Math.round(decoded.width * scale));
    const height = Math.max(1, Math.round(decoded.height * scale));
    const canvas = drawToCanvas(decoded.source, width, height);
    const isPng = blob.type === 'image/png';
    const keepPng = !options.forceJpeg && isPng && blob.size <= 2.5 * 1024 * 1024 && width * height <= 3_000_000;
    const type = keepPng ? 'image/png' : 'image/jpeg';
    const encoded = await canvasToBlob(canvas, type, keepPng ? undefined : quality);
    return { dataUrl: await blobToDataUrl(encoded), width, height };
  } finally {
    decoded.close();
  }
}

export async function normalizeImageDataUrl(
  dataUrl: string,
  options: { maxDimension?: number; forceJpeg?: boolean; quality?: number } = {},
): Promise<NormalizedImage> {
  return normalizeImageBlob(await dataUrlToBlob(dataUrl), options);
}

/** Read a File/Blob as a normalized capture, rejecting non-images and tiny files. */
export async function readImageFile(file: File): Promise<NormalizedImage> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file (PNG, JPEG, WebP, GIF or BMP).');
  if (file.size === 0) throw new Error('That image file is empty.');
  return normalizeImageBlob(file);
}

/** Downscale an already-encoded data URL to JPEG. Used for full-viewport screenshots. */
export async function encodeViewportScreenshot(dataUrl: string, maxDimension = 2560): Promise<NormalizedImage> {
  return normalizeImageDataUrl(dataUrl, { maxDimension, forceJpeg: true, quality: 0.94 });
}
