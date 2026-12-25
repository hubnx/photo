import { modelsAreBundled, PictureModelsError, type Progress } from '@hubnx/picture-models';
import { MORE_ROOM, pictureWord } from '../../core/phone';
import type { StepName } from '../../core/types';

export type UpscaleFactor = 2 | 4;

export const UPSCALE_FACTORS: readonly UpscaleFactor[] = [2, 4];
export const DEFAULT_UPSCALE_FACTOR: UpscaleFactor = 2;

/** Output above 64 megapixels warns the user that the browser may run out of memory. */
export const MEMORY_WARNING_MEGAPIXELS = 64;
export const MEMORY_WARNING_PIXELS = MEMORY_WARNING_MEGAPIXELS * 1_000_000;

export const DOWNLOAD_SIZE_TEXT = 'Downloads 5 MB once';

export interface UpscaleSize {
  width: number;
  height: number;
  pixels: number;
}

export interface UpscaleWarning {
  message: string;
  offer2x: boolean;
}

export interface UpscaleErrorMessage {
  message: string;
  offer2x: boolean;
}

export interface UpscaleProgressView {
  message: string;
  /** 0 to 1 when determinate, or null when only the stage is known. */
  ratio: number | null;
}

/** Computes the output dimensions and pixel count for the given scale factor. */
export function upscaleDimensions(width: number, height: number, factor: UpscaleFactor): UpscaleSize {
  const outWidth = Math.max(0, Math.round(width * factor));
  const outHeight = Math.max(0, Math.round(height * factor));
  return {
    width: outWidth,
    height: outHeight,
    pixels: outWidth * outHeight,
  };
}

/** Formats the output dimensions shown before upscaling, e.g. "4000 × 3000 px". */
export function formatUpscaleSize(width: number, height: number, factor: UpscaleFactor): string {
  const size = upscaleDimensions(width, height, factor);
  return `${size.width} × ${size.height} px`;
}

/** History step name committed to the editor: "Upscale 2×" or "Upscale 4×". */
export function upscaleStepName(factor: UpscaleFactor): StepName {
  return `Upscale ${factor}×`;
}

/** True when the output exceeds 64 megapixels (strictly greater than 64,000,000 pixels). */
export function isOverMemoryLimit(width: number, height: number, factor: UpscaleFactor): boolean {
  return upscaleDimensions(width, height, factor).pixels > MEMORY_WARNING_PIXELS;
}

function formatMegapixelsOverLimit(pixels: number): string {
  const megapixels = pixels / 1_000_000;
  if (megapixels >= 100) return `${Math.round(megapixels)} MP`;
  // Round up to the nearest tenth so values just above 64,000,000 never display as "64 MP".
  const roundedUp = Math.ceil(megapixels * 10) / 10;
  return Number.isInteger(roundedUp) ? `${roundedUp} MP` : `${roundedUp.toFixed(1)} MP`;
}

/** Returns a memory warning when output exceeds 64 megapixels, offering 2× when 4× is selected. */
export function memoryWarning(width: number, height: number, factor: UpscaleFactor): UpscaleWarning | null {
  const { pixels } = upscaleDimensions(width, height, factor);
  if (pixels <= MEMORY_WARNING_PIXELS) return null;

  const megapixels = formatMegapixelsOverLimit(pixels);
  if (factor === 4) {
    return {
      message: `Output is ${megapixels} and may run out of memory. Try 2× instead.`,
      offer2x: true,
    };
  }
  return {
    message: `Output is ${megapixels} and may run out of memory. Make the picture smaller first if it fails.`,
    offer2x: false,
  };
}

/** Formats a byte count in decimal megabytes, matching the model download sizes (e.g. "4.8 MB", "40 MB"). */
export function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const megabytes = bytes / 1_000_000;
  if (megabytes >= 10) return `${Math.round(megabytes)} MB`;
  const rounded = Math.round(megabytes * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded} MB` : `${rounded.toFixed(1)} MB`;
}

/** Formats initial busy text before the model reports its first progress event. */
export function initialUpscaleBusyMessage(factor: UpscaleFactor): string {
  return `Upscaling ${factor}×…`;
}

/** Translates a picture-models Progress event into busy text and an optional 0–1 progress ratio. */
export function formatUpscaleProgress(progress: Progress, factor: UpscaleFactor): UpscaleProgressView {
  if (progress.stage === 'downloading') {
    const { loadedBytes, totalBytes } = progress;
    if (loadedBytes !== undefined && totalBytes !== undefined && totalBytes > 0) {
      const clampedLoaded = Math.max(0, Math.min(loadedBytes, totalBytes));
      return {
        message: `Downloading the model, ${formatMegabytes(clampedLoaded)} of ${formatMegabytes(totalBytes)}`,
        ratio: clampedLoaded / totalBytes,
      };
    }
    if (loadedBytes !== undefined) {
      return {
        message: `Downloading the model, ${formatMegabytes(Math.max(0, loadedBytes))}`,
        ratio: null,
      };
    }
    return { message: 'Downloading the model…', ratio: null };
  }

  if (progress.stage === 'preparing') {
    return { message: 'Preparing upscaler…', ratio: null };
  }

  const { loadedBytes, totalBytes } = progress;
  if (loadedBytes !== undefined && totalBytes !== undefined && totalBytes > 0) {
    const ratio = Math.max(0, Math.min(1, loadedBytes / totalBytes));
    return {
      message: `Upscaling ${factor}× (${Math.round(ratio * 100)}%)…`,
      ratio,
    };
  }
  return { message: `Upscaling ${factor}×…`, ratio: null };
}

/** Returns true if an error represents a user-triggered cancellation. */
export function isCancellationError(error: unknown): boolean {
  if (error instanceof PictureModelsError && error.code === 'cancelled') return true;
  if (error instanceof Error && error.name === 'AbortError') return true;
  return false;
}

/** Maps a failed upscale error to a plain cause-and-fix message, or null for cancellation. */
export function formatUpscaleError(error: unknown, factor: UpscaleFactor): UpscaleErrorMessage | null {
  if (isCancellationError(error)) return null;

  if (error instanceof PictureModelsError) {
    switch (error.code) {
      case 'download-failed':
        if (modelsAreBundled()) return { message: "Upscaling didn't work. Try again.", offer2x: false };
        return {
          message: 'Upscaling needs one download first (5 MB). Connect to the internet and try again.',
          offer2x: false,
        };
      case 'out-of-memory':
        if (factor === 4) {
          return {
            message: `This picture is too large for this ${pictureWord('browser')}'s memory at 4×. Try 2× instead, or make it smaller first.`,
            offer2x: true,
          };
        }
        return {
          message: `This picture is too large for this ${pictureWord('browser')}'s memory. Make it smaller, then try again.`,
          offer2x: false,
        };
      case 'no-room-for-model':
        return { message: `This ${pictureWord('browser')} has too little memory left to upscale. ${MORE_ROOM}`, offer2x: false };
      case 'picture-too-small':
        return {
          message: 'This picture is too small to upscale. Open a larger picture and try again.',
          offer2x: false,
        };
      case 'failed':
        return { message: "Upscaling didn't work. Try again, or open a different picture.", offer2x: false };
      default:
        break;
    }
  }

  const detail = error instanceof Error ? error.message.trim() : typeof error === 'string' ? error.trim() : '';
  return {
    message: detail ? `Upscaling didn't work: ${detail}` : "Upscaling didn't work. Try again.",
    offer2x: false,
  };
}
