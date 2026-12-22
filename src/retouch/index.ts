import type { Mask, Point } from '@hubnx/picture-models';
import type { Pixels } from '../adjust';

export type TonalRange = 'shadows' | 'midtones' | 'highlights';

export type DodgeBurnOptions = {
  range: TonalRange;
  /** Strength in [0, 1]. */
  exposure: number;
};

export type SpongeOptions = {
  mode: 'saturate' | 'desaturate';
  /** Strength in [0, 1]. */
  flow: number;
};

export type RedEyeOptions = {
  center: Point;
  /** Circle radius in pixels (> 0). */
  radius: number;
  /** How strongly to darken detected red-eye pixels, 0 to 1. Default 0.5. */
  darken?: number;
};

function clamp01(value: number) {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function smoothstep(edge0: number, edge1: number, value: number) {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function toneWeight(luminance: number, range: TonalRange) {
  if (range === 'shadows') return 1 - smoothstep(0, 0.5, luminance);
  if (range === 'highlights') return smoothstep(0.5, 1, luminance);
  return 4 * luminance * (1 - luminance);
}

function applyTone(
  { width, height, data }: Pixels,
  mask: Mask,
  { range, exposure }: DodgeBurnOptions,
  mode: 'dodge' | 'burn',
): Pixels {
  const result = data.slice();
  if (exposure === 0) return { width, height, data: result };

  const pixelCount = width * height;
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const coverage = mask.values[pixel]!;
    if (coverage === 0) continue;

    const index = pixel * 4;
    const red = data[index]!;
    const green = data[index + 1]!;
    const blue = data[index + 2]!;
    // Normalized Rec. 709 luminance matching src/adjust/index.ts.
    const luminance = (2126 * red + 7152 * green + 722 * blue) / 2_550_000;
    const strength = (coverage / 255) * exposure * toneWeight(luminance, range);
    if (strength === 0) continue;

    if (mode === 'dodge') {
      // Blend toward white so shadow dodging lifts near-black pixels instead of stalling at zero.
      result[index] = red + (255 - red) * strength;
      result[index + 1] = green + (255 - green) * strength;
      result[index + 2] = blue + (255 - blue) * strength;
    } else {
      const keep = 1 - strength;
      result[index] = red * keep;
      result[index + 1] = green * keep;
      result[index + 2] = blue * keep;
    }
  }
  return { width, height, data: result };
}

export function dodge(image: Pixels, mask: Mask, options: DodgeBurnOptions): Pixels {
  return applyTone(image, mask, options, 'dodge');
}

export function burn(image: Pixels, mask: Mask, options: DodgeBurnOptions): Pixels {
  return applyTone(image, mask, options, 'burn');
}

// HSL to RGB uses the same trapezoid for each channel, offset by a third of the wheel.
function hslChannel(position: number, lightness: number, amplitude: number) {
  if (position >= 12) position -= 12;
  return lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1));
}

export function sponge({ width, height, data }: Pixels, mask: Mask, { mode, flow }: SpongeOptions): Pixels {
  const result = data.slice();
  if (flow === 0) return { width, height, data: result };

  const pixelCount = width * height;
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const coverage = mask.values[pixel]!;
    if (coverage === 0) continue;

    const index = pixel * 4;
    const red = data[index]!;
    const green = data[index + 1]!;
    const blue = data[index + 2]!;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const range = max - min;
    // Neutral greys have no hue; leave them achromatic instead of tinting them red.
    if (range === 0) continue;

    const lightness = (max + min) / 2;
    const chromaLimit = Math.min(lightness, 255 - lightness);
    const saturation = range / (2 * chromaLimit);
    const strength = (coverage / 255) * flow;
    const nextSaturation = mode === 'saturate'
      ? saturation + strength * (1 - saturation)
      : saturation * (1 - strength);

    let hue: number;
    if (max === red) hue = 60 * (green - blue) / range;
    else if (max === green) hue = 120 + 60 * (blue - red) / range;
    else hue = 240 + 60 * (red - green) / range;
    if (hue < 0) hue += 360;

    const position = hue / 30;
    const amplitude = nextSaturation * chromaLimit;
    result[index] = hslChannel(position, lightness, amplitude);
    result[index + 1] = hslChannel(position + 8, lightness, amplitude);
    result[index + 2] = hslChannel(position + 4, lightness, amplitude);
  }
  return { width, height, data: result };
}

export function redEye({ width, height, data }: Pixels, { center, radius, darken = 0.5 }: RedEyeOptions): Pixels {
  const result = data.slice();
  const minX = Math.max(0, Math.floor(center.x - radius));
  const maxX = Math.min(width - 1, Math.ceil(center.x + radius) - 1);
  const minY = Math.max(0, Math.floor(center.y - radius));
  const maxY = Math.min(height - 1, Math.ceil(center.y + radius) - 1);
  const darkenFactor = 1 - darken * 0.6;
  const edgeInner = radius * 0.85;

  for (let y = minY; y <= maxY; y++) {
    const dy = y + 0.5 - center.y;
    const rowStart = y * width;
    for (let x = minX; x <= maxX; x++) {
      const distance = Math.hypot(x + 0.5 - center.x, dy);
      if (distance >= radius) continue;

      const index = (rowStart + x) * 4;
      const red = data[index]!;
      const green = data[index + 1]!;
      const blue = data[index + 2]!;
      const averageGreenBlue = (green + blue) / 2;
      if (red <= 30 || red <= averageGreenBlue * 1.5) continue;

      const redWeight = clamp01((red / Math.max(1, averageGreenBlue) - 1.5) / 0.7);
      const edgeWeight = 1 - smoothstep(edgeInner, radius, distance);
      const weight = redWeight * edgeWeight;

      const targetRed = averageGreenBlue * darkenFactor;
      const targetGreen = green * darkenFactor;
      const targetBlue = blue * darkenFactor;
      result[index] = red + (targetRed - red) * weight;
      result[index + 1] = green + (targetGreen - green) * weight;
      result[index + 2] = blue + (targetBlue - blue) * weight;
    }
  }
  return { width, height, data: result };
}
