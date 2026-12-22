import type { Point } from '@hubnx/picture-models';
import type { Pixels } from '../adjust';
import type { Rect } from '../selection';

export type StampOptions = {
  /** Vector added to a destination pixel (x, y) to find its source pixel (x + dx, y + dy). */
  sourceOffset: Point;
  /** Brush diameter in pixels (> 0). */
  size: number;
  /** Softness transition in [0, 1] (1 = hard edge, 0 = soft to centre). Default 0.5. */
  hardness?: number;
  /** Overall stroke opacity in [0, 1]. Default 1. */
  opacity?: number;
  /** Optional separate source pixels (defaults to a snapshot of image). */
  source?: Pixels;
};

/** Clamped union bounding box and per-pixel maximum radial smoothstep weight in [0, 1]. */
export function dabCoverage(
  width: number,
  height: number,
  centres: readonly Point[],
  size: number,
  hardness: number,
): { bounds: Rect; weights: Float32Array } | null {
  const radius = size / 2;
  if (centres.length === 0 || radius <= 0 || width <= 0 || height <= 0) return null;

  let left = width, top = height, right = -1, bottom = -1;
  for (const { x, y } of centres) {
    const firstCol = Math.max(0, Math.ceil(x - radius));
    const lastCol = Math.min(width - 1, Math.floor(x + radius));
    const firstRow = Math.max(0, Math.ceil(y - radius));
    const lastRow = Math.min(height - 1, Math.floor(y + radius));
    if (firstCol > lastCol || firstRow > lastRow) continue;
    if (firstCol < left) left = firstCol;
    if (lastCol > right) right = lastCol;
    if (firstRow < top) top = firstRow;
    if (lastRow > bottom) bottom = lastRow;
  }
  if (right < left || bottom < top) return null;

  const boundsWidth = right - left + 1;
  const boundsHeight = bottom - top + 1;
  const weights = new Float32Array(boundsWidth * boundsHeight);
  const radiusSquared = radius * radius;
  const core = radius * hardness;
  const coreSquared = core * core;

  // Taking the max weight per pixel keeps soft edges uniform along overlapping dabs.
  for (const { x, y } of centres) {
    const firstCol = Math.max(left, Math.ceil(x - radius));
    const lastCol = Math.min(right, Math.floor(x + radius));
    const firstRow = Math.max(top, Math.ceil(y - radius));
    const lastRow = Math.min(bottom, Math.floor(y + radius));
    if (firstCol > lastCol || firstRow > lastRow) continue;

    for (let row = firstRow; row <= lastRow; row++) {
      const dySquared = (row - y) ** 2;
      const rowOffset = (row - top) * boundsWidth;
      for (let col = firstCol; col <= lastCol; col++) {
        const squared = (col - x) ** 2 + dySquared;
        const index = rowOffset + (col - left);
        if (squared <= coreSquared) {
          weights[index] = 1;
        } else if (squared < radiusSquared) {
          const t = (radius - Math.sqrt(squared)) / (radius - core);
          const weight = t * t * (3 - 2 * t);
          if (weight > weights[index]!) weights[index] = weight;
        }
      }
    }
  }
  return { bounds: { x: left, y: top, width: boundsWidth, height: boundsHeight }, weights };
}

export function cloneStamp(image: Pixels, centres: readonly Point[], options: StampOptions): Pixels {
  const { width, height, data } = image;
  const result = data.slice();
  const opacity = options.opacity ?? 1;
  if (opacity <= 0) return { width, height, data: result };

  const coverage = dabCoverage(width, height, centres, options.size, options.hardness ?? 0.5);
  if (!coverage) return { width, height, data: result };

  // Reading from the unmodified snapshot prevents self-echoing when sourceOffset < radius.
  const src = options.source ?? image;
  const ox = Math.round(options.sourceOffset.x);
  const oy = Math.round(options.sourceOffset.y);
  const { bounds, weights } = coverage;

  for (let row = 0; row < bounds.height; row++) {
    const y = bounds.y + row;
    const sy = y + oy;
    if (sy < 0 || sy >= src.height) continue;
    const weightRow = row * bounds.width;
    const dstRow = y * width;
    const srcRow = sy * src.width;

    for (let col = 0; col < bounds.width; col++) {
      const weight = weights[weightRow + col]!;
      if (weight === 0) continue;
      const x = bounds.x + col;
      const sx = x + ox;
      if (sx < 0 || sx >= src.width) continue;

      const amount = weight * opacity;
      const dstIndex = (dstRow + x) * 4;
      const srcIndex = (srcRow + sx) * 4;

      // Blend in premultiplied-alpha space so transparent pixels never cause dark fringing.
      const dstWeight = data[dstIndex + 3]! * (1 - amount);
      const srcWeight = src.data[srcIndex + 3]! * amount;
      const outAlpha = dstWeight + srcWeight;
      result[dstIndex + 3] = outAlpha;
      if (result[dstIndex + 3] === 0) {
        result[dstIndex] = result[dstIndex + 1] = result[dstIndex + 2] = 0;
      } else {
        for (let channel = 0; channel < 3; channel++) {
          result[dstIndex + channel] =
            (data[dstIndex + channel]! * dstWeight + src.data[srcIndex + channel]! * srcWeight) / outAlpha;
        }
      }
    }
  }
  return { width, height, data: result };
}
