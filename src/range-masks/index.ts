import type { Mask } from '@hubnx/picture-models';
import type { Pixels } from '../adjust';

export type ColourSample = readonly [red: number, green: number, blue: number];

export type ColourRangeOptions = {
  /** One or more picked RGB colours (0–255). Empty returns an all-zero mask. */
  samples: readonly ColourSample[];
  /** Distance threshold in 0–255 sRGB units. Pixels within tolerance are selected. */
  tolerance: number;
  /** Soft roll-off width beyond tolerance in 0–255 units. Default 0 (hard cutoff at tolerance). */
  softness?: number;
};

export type BrightnessRangeOptions = {
  /** Lower luminance bound in 0–255 (inclusive). */
  min: number;
  /** Upper luminance bound in 0–255 (inclusive). */
  max: number;
  /** Soft roll-off below min in luminance units. Default 0. */
  softLow?: number;
  /** Soft roll-off above max in luminance units. Default 0. */
  softHigh?: number;
};

function smoothstep(t: number) {
  return t * t * (3 - 2 * t);
}

export function colourRangeMask(image: Pixels, options: ColourRangeOptions): Mask {
  const { width, height, data } = image;
  const { samples, tolerance, softness = 0 } = options;
  const values = new Uint8ClampedArray(width * height);
  if (samples.length === 0) return { width, height, values };

  const outer = tolerance + softness;
  for (let i = 0; i < values.length; i++) {
    const offset = i * 4;
    const alpha = data[offset + 3]!;
    if (alpha === 0) continue;
    const red = data[offset]!, green = data[offset + 1]!, blue = data[offset + 2]!;
    let nearest = Infinity;
    for (let j = 0; j < samples.length; j++) {
      const sample = samples[j]!;
      const sumOfSquares = (red - sample[0]) ** 2 + (green - sample[1]) ** 2 + (blue - sample[2]) ** 2;
      // Normalise before taking the square root so exact matches at the cutoff stay inclusive.
      nearest = Math.min(nearest, Math.sqrt(sumOfSquares / 3));
      if (nearest <= tolerance) break;
    }

    if (nearest <= tolerance) values[i] = alpha;
    else if (softness > 0 && nearest < outer) {
      const coverage = smoothstep(1 - (nearest - tolerance) / softness);
      values[i] = Math.round(coverage * alpha);
    }
  }
  return { width, height, values };
}

export function brightnessRangeMask(image: Pixels, options: BrightnessRangeOptions): Mask {
  const { width, height, data } = image;
  const { min, max, softLow = 0, softHigh = 0 } = options;
  const values = new Uint8ClampedArray(width * height);
  const lowerEdge = min - softLow;
  const upperEdge = max + softHigh;
  for (let i = 0; i < values.length; i++) {
    const offset = i * 4;
    const alpha = data[offset + 3]!;
    if (alpha === 0) continue;
    const red = data[offset]!, green = data[offset + 1]!, blue = data[offset + 2]!;
    const luminance = (2126 * red + 7152 * green + 722 * blue) / 10000;
    let low = 1, high = 1;
    if (luminance < min) {
      if (softLow <= 0 || luminance <= lowerEdge) continue;
      low = smoothstep((luminance - lowerEdge) / softLow);
    }
    if (luminance > max) {
      if (softHigh <= 0 || luminance >= upperEdge) continue;
      high = smoothstep((upperEdge - luminance) / softHigh);
    }
    values[i] = Math.round(low * high * alpha);
  }
  return { width, height, values };
}
