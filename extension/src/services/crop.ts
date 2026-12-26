import type { PickedRect } from '../shared/messages';
import { computePixelCrop } from '../utils/crop';
import { dataUrlToBlob } from '../utils/image';

export interface CroppedImage {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return `data:${blob.type || 'image/png'};base64,${btoa(binary)}`;
}

/**
 * Crop a viewport screenshot (data URL) to a CSS-pixel rect using OffscreenCanvas.
 * Runs in the service worker, keeping image decoding off extension page threads.
 */
export async function cropScreenshot(dataUrl: string, rect: PickedRect): Promise<CroppedImage> {
  const blob = await dataUrlToBlob(dataUrl);
  const bitmap = await createImageBitmap(blob);
  try {
    const crop = computePixelCrop(rect, bitmap.width, bitmap.height);
    const canvas = new OffscreenCanvas(crop.sw, crop.sh);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not create an offscreen canvas for cropping.');
    context.drawImage(bitmap, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.sw, crop.sh);
    // PNG keeps piece edges crisp; board crops are small enough to fit session storage.
    const croppedBlob = await canvas.convertToBlob({ type: 'image/png' });
    return {
      blob: croppedBlob,
      dataUrl: await blobToDataUrl(croppedBlob),
      width: crop.sw,
      height: crop.sh,
    };
  } finally {
    bitmap.close();
  }
}

/** Re-encode a full screenshot as JPEG to keep the session capture compact. */
export async function compressScreenshot(dataUrl: string, maxDimension = 2560): Promise<{ dataUrl: string; width: number; height: number }> {
  const blob = await dataUrlToBlob(dataUrl);
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not create an offscreen canvas for compression.');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, width, height);
    const compressed = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.94 });
    return { dataUrl: await blobToDataUrl(compressed), width, height };
  } finally {
    bitmap.close();
  }
}
