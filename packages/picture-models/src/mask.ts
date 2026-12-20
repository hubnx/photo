// Pure mask and tensor maths: opacity conversion, thresholds, resizing, blank-mask checks, and float16 conversion.

import type { Mask, Point } from './types';

export interface CropRegion {
  width: number;
  height: number;
}

/**
 * Converts a model output (probabilities in [0, 1] or raw logits) to a 0–255 opacity array.
 * Matches BiRefNet's export behaviour, which may emit either raw logits or post-sigmoid probabilities.
 */
export function outputToOpacityMask(values: ArrayLike<number>): Uint8ClampedArray {
  const length = values.length;
  const opacity = new Uint8ClampedArray(length);
  if (length === 0) return opacity;

  let smallest = Infinity;
  let largest = -Infinity;
  for (let index = 0; index < length; index++) {
    const value = values[index] ?? 0;
    if (value < smallest) smallest = value;
    if (value > largest) largest = value;
  }

  const isProbability = smallest >= 0 && largest <= 1;
  for (let index = 0; index < length; index++) {
    const value = values[index] ?? 0;
    const probability = isProbability ? value : 1 / (1 + Math.exp(-value));
    opacity[index] = Math.round(probability * 255);
  }
  return opacity;
}

/** Returns true when raw model output has the wrong element count or contains any NaN value. */
export function isBrokenOutput(values: ArrayLike<number>, expectedLength: number): boolean {
  if (values.length !== expectedLength) return true;
  for (let index = 0; index < values.length; index++) {
    if (Number.isNaN(values[index])) return true;
  }
  return false;
}

/**
 * Returns true when a mask has no pixel above the given threshold (default 0: no value over 0).
 * Empty arrays are treated as blank.
 */
export function isBlankMask(values: Uint8ClampedArray, threshold = 0): boolean {
  for (let index = 0; index < values.length; index++) {
    if ((values[index] ?? 0) > threshold) return false;
  }
  return true;
}

/** Binarises a mask so pixels strictly above `threshold` become 255 and the rest become 0. */
export function thresholdMask(mask: Mask, threshold = 127): Mask {
  const values = new Uint8ClampedArray(mask.values.length);
  for (let index = 0; index < mask.values.length; index++) {
    values[index] = (mask.values[index] ?? 0) > threshold ? 255 : 0;
  }
  return { width: mask.width, height: mask.height, values };
}

/** Converts a binary-logit mask (e.g. SlimSAM pred_masks slice) to 0 or 255 using threshold > 0. */
export function logitsToBinaryMask(
  values: ArrayLike<number>,
  offset: number,
  width: number,
  height: number,
  logitThreshold = 0,
): Mask {
  const length = width * height;
  const output = new Uint8ClampedArray(length);
  for (let index = 0; index < length; index++) {
    output[index] = (values[offset + index] ?? 0) > logitThreshold ? 255 : 0;
  }
  return { width, height, values: output };
}

/**
 * Converts a brushed hole mask (255 = remove) to MI-GAN's strictly binary keep mask (255 = keep, 0 = remove).
 */
export function invertMaskToKeep(values: Uint8ClampedArray, threshold = 127): Uint8Array {
  const keep = new Uint8Array(values.length);
  for (let index = 0; index < values.length; index++) {
    keep[index] = (values[index] ?? 0) > threshold ? 0 : 255;
  }
  return keep;
}

/**
 * Bilinearly resizes a mask (or a top-left sub-region of it, for padded SAM outputs) to targetWidth × targetHeight.
 * Uses half-pixel center alignment so constant masks stay constant and edges stay centered without half-pixel drift.
 */
export function resizeMask(
  source: Mask,
  targetWidth: number,
  targetHeight: number,
  crop?: CropRegion,
): Mask {
  if (targetWidth <= 0 || targetHeight <= 0) {
    throw new RangeError(`picture-models.resize-mask: invalid target size ${targetWidth}×${targetHeight}`);
  }
  if (source.width <= 0 || source.height <= 0 || source.values.length !== source.width * source.height) {
    throw new RangeError(
      `picture-models.resize-mask: source mask size ${source.width}×${source.height} does not match ${source.values.length} values`,
    );
  }

  const cropWidth = crop ? Math.min(source.width, Math.max(1e-6, crop.width)) : source.width;
  const cropHeight = crop ? Math.min(source.height, Math.max(1e-6, crop.height)) : source.height;

  if (!crop && source.width === targetWidth && source.height === targetHeight) {
    return {
      width: targetWidth,
      height: targetHeight,
      values: new Uint8ClampedArray(source.values),
    };
  }

  const result = new Uint8ClampedArray(targetWidth * targetHeight);
  const scaleX = cropWidth / targetWidth;
  const scaleY = cropHeight / targetHeight;
  const maxX = source.width - 1;
  const maxY = source.height - 1;
  const sourceValues = source.values;
  const sourceWidth = source.width;

  for (let targetY = 0; targetY < targetHeight; targetY++) {
    const rawY = (targetY + 0.5) * scaleY - 0.5;
    const clampedY = rawY < 0 ? 0 : rawY > maxY ? maxY : rawY;
    const y0 = Math.floor(clampedY);
    const y1 = y0 < maxY ? y0 + 1 : maxY;
    const fy = clampedY - y0;
    const row0 = y0 * sourceWidth;
    const row1 = y1 * sourceWidth;
    const targetRow = targetY * targetWidth;

    for (let targetX = 0; targetX < targetWidth; targetX++) {
      const rawX = (targetX + 0.5) * scaleX - 0.5;
      const clampedX = rawX < 0 ? 0 : rawX > maxX ? maxX : rawX;
      const x0 = Math.floor(clampedX);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const fx = clampedX - x0;

      const top = (sourceValues[row0 + x0] ?? 0) * (1 - fx) + (sourceValues[row0 + x1] ?? 0) * fx;
      const bottom = (sourceValues[row1 + x0] ?? 0) * (1 - fx) + (sourceValues[row1 + x1] ?? 0) * fx;
      result[targetRow + targetX] = Math.round(top * (1 - fy) + bottom * fy);
    }
  }

  return { width: targetWidth, height: targetHeight, values: result };
}

/** Encodes include (1) and exclude (0) click coordinates scaled into SlimSAM's 1024-pixel space. */
export function encodeSelectionPoints(
  points: { include: readonly Point[]; exclude?: readonly Point[] },
  scale: number,
): { coords: Float32Array; labels: BigInt64Array; count: number } {
  const exclude = points.exclude ?? [];
  const count = points.include.length + exclude.length;
  const coords = new Float32Array(count * 2);
  const labels = new BigInt64Array(count);

  let index = 0;
  for (const point of points.include) {
    coords[index * 2] = point.x * scale;
    coords[index * 2 + 1] = point.y * scale;
    labels[index] = 1n;
    index++;
  }
  for (const point of exclude) {
    coords[index * 2] = point.x * scale;
    coords[index * 2 + 1] = point.y * scale;
    labels[index] = 0n;
    index++;
  }
  return { coords, labels, count };
}

const scratchFloat32 = new Float32Array(1);
const scratchUint32 = new Uint32Array(scratchFloat32.buffer);

/** Converts a single float32 number to IEEE 754 binary16 bit representation. */
export function float32ToFloat16Bits(value: number): number {
  scratchFloat32[0] = value;
  const bits = scratchUint32[0] ?? 0;
  const sign = (bits >>> 16) & 0x8000;
  const exponent = ((bits >>> 23) & 0xff) - 112;
  const mantissa = bits & 0x007fffff;

  if (exponent <= 0) {
    if (exponent < -10) return sign;
    const shifted = (mantissa | 0x00800000) >>> (1 - exponent);
    return sign | ((shifted + 0x00001000) >>> 13);
  }
  if (exponent === 143) {
    // Infinity or NaN
    return mantissa === 0 ? sign | 0x7c00 : sign | 0x7c00 | (mantissa >>> 13) | 1;
  }
  const rounded = mantissa + 0x00001000;
  if (rounded & 0x00800000) {
    const nextExponent = exponent + 1;
    if (nextExponent > 30) return sign | 0x7c00;
    return sign | (nextExponent << 10);
  }
  if (exponent > 30) return sign | 0x7c00;
  return sign | (exponent << 10) | (rounded >>> 13);
}

/** Decodes an IEEE 754 binary16 bit pattern to a JavaScript number. */
export function float16BitsToFloat32(bits: number): number {
  const sign = (bits & 0x8000) !== 0 ? -1 : 1;
  const exponent = (bits >>> 10) & 0x1f;
  const mantissa = bits & 0x03ff;

  if (exponent === 0) {
    return mantissa === 0 ? sign * 0 : sign * Math.pow(2, -14) * (mantissa / 1024);
  }
  if (exponent === 31) {
    return mantissa === 0 ? sign * Infinity : NaN;
  }
  return sign * Math.pow(2, exponent - 15) * (1 + mantissa / 1024);
}

/**
 * Converts a Float32Array into a Uint16Array of IEEE 754 binary16 bit patterns, which onnxruntime-web accepts
 * for 'float16' tensors in browsers both with and without native Float16Array.
 */
export function float32ArrayToFloat16Bits(values: Float32Array): Uint16Array {
  const output = new Uint16Array(values.length);
  for (let index = 0; index < values.length; index++) {
    output[index] = float32ToFloat16Bits(values[index] ?? 0);
  }
  return output;
}

/** Decodes an array of float16 bit patterns (Uint16Array) to a Float32Array. */
export function float16BitsArrayToFloat32(bits: Uint16Array): Float32Array {
  const output = new Float32Array(bits.length);
  for (let index = 0; index < bits.length; index++) {
    output[index] = float16BitsToFloat32(bits[index] ?? 0);
  }
  return output;
}
