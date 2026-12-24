import { hueSaturation, type Pixels } from '../adjust';
import type { RGB } from '../looks';

// Overlapping shifts act on the current colour, so their order affects the result.
const familyOrder = [
  'reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas', 'whites', 'neutrals', 'blacks',
] as const;
export type ColourFamily = typeof familyOrder[number];

/** Each ink shift is a percentage from -100 to 100. */
export type CmykShift = {
  cyan?: number;
  magenta?: number;
  yellow?: number;
  black?: number;
};

export type SelectiveColourOptions = {
  method: 'relative' | 'absolute';
  families: Partial<Record<ColourFamily, CmykShift>>;
};

function familyWeight(
  family: ColourFamily, r: number, g: number, b: number, max: number, mid: number, min: number,
) {
  switch (family) {
    case 'reds': return r === max ? max - mid : 0;
    case 'greens': return g === max ? max - mid : 0;
    case 'blues': return b === max ? max - mid : 0;
    case 'cyans': return r === min ? mid - min : 0;
    case 'magentas': return g === min ? mid - min : 0;
    case 'yellows': return b === min ? mid - min : 0;
    case 'whites': return Math.max(0, min * 2 - 1);
    case 'blacks': return Math.max(0, 1 - max * 2);
    case 'neutrals': return Math.max(0, 1 - (Math.abs(max - 0.5) + Math.abs(min - 0.5)));
  }
}

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value));
}

export function selectiveColour(
  { width, height, data }: Pixels, { method, families }: SelectiveColourOptions,
): Pixels {
  const result = { width, height, data: data.slice() };
  const active = [];
  for (const family of familyOrder) {
    const shift = families[family];
    if (!shift) continue;
    const { cyan = 0, magenta = 0, yellow = 0, black = 0 } = shift;
    if (cyan || magenta || yellow || black) {
      active.push({
        family, cyan: cyan / 100, magenta: magenta / 100, yellow: yellow / 100, black: black / 100,
      });
    }
  }
  if (!active.length) return result;

  function shiftInk(ink: number, change: number) {
    return clamp01(method === 'relative' ? ink * (1 + change) : ink + change);
  }

  function channel(value: number, black: number, colour: number, weight: number) {
    const ink = 1 - value;
    const adjusted = shiftInk(shiftInk(ink, black), colour);
    return clamp01(value - (adjusted - ink) * weight);
  }

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]! / 255, g = data[i + 1]! / 255, b = data[i + 2]! / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const mid = r + g + b - max - min;
    // Overlapping families use the original memberships but shift the current colour in order.
    let red = r, green = g, blue = b;
    for (const shift of active) {
      const weight = familyWeight(shift.family, r, g, b, max, mid, min);
      if (weight <= 0) continue;
      red = channel(red, shift.black, shift.cyan, weight);
      green = channel(green, shift.black, shift.magenta, weight);
      blue = channel(blue, shift.black, shift.yellow, weight);
    }
    result.data[i] = Math.round(red * 255);
    result.data[i + 1] = Math.round(green * 255);
    result.data[i + 2] = Math.round(blue * 255);
  }
  return result;
}

export type ReplaceColourOptions = {
  /** Target RGB colour, each channel 0 to 255. */
  target: RGB;
  /** Tolerance in sRGB distance units, 0 to 255. */
  tolerance: number;
  /** Hue shift in degrees (-180 to 180). Default 0. */
  hue?: number;
  /** Saturation change (-100 to 100). Default 0. */
  saturation?: number;
  /** Lightness change (-100 to 100). Default 0. */
  lightness?: number;
};

function matchWeight(distance: number, tolerance: number) {
  if (distance === 0) return 1;
  if (distance >= tolerance) return 0;
  const t = 1 - distance / tolerance;
  return t * t * (3 - 2 * t);
}

export function replaceColour(
  { width, height, data }: Pixels,
  { target, tolerance, hue = 0, saturation = 0, lightness = 0 }: ReplaceColourOptions,
): Pixels {
  const result = { width, height, data: data.slice() };
  if (!hue && !saturation && !lightness) return result;

  const [red, green, blue] = target;
  // Equal distances share an HSL adjustment. Queue only a small batch of offsets
  // per squared RGB distance, even when every pixel in the photo matches.
  const batchSize = 16;
  const limit = 3 * tolerance ** 2;
  const groupCount = Math.min(width * height, Math.ceil(limit) + 1);
  const indices = new Uint32Array(groupCount * batchSize);
  const counts = new Uint8Array(groupCount);
  const squaredDistances = new Float64Array(groupCount);
  const batches = Array.from({ length: batchSize + 1 }, (_, width) => ({
    width, height: 1, data: new Uint8ClampedArray(4 * width),
  }));

  function flush(group: number) {
    const count = counts[group]!;
    const start = group * batchSize;
    const batch = batches[count]!;
    for (let j = 0; j < count; j++) {
      const i = indices[start + j]!;
      batch.data[4 * j] = data[i]!;
      batch.data[4 * j + 1] = data[i + 1]!;
      batch.data[4 * j + 2] = data[i + 2]!;
    }
    const weight = matchWeight(Math.sqrt(squaredDistances[group]! / 3), tolerance);
    const adjusted = hueSaturation(batch, {
      hue: hue * weight, saturation: saturation * weight, lightness: lightness * weight,
    });
    for (let j = 0; j < count; j++) {
      const i = indices[start + j]!;
      result.data[i] = adjusted.data[4 * j]!;
      result.data[i + 1] = adjusted.data[4 * j + 1]!;
      result.data[i + 2] = adjusted.data[4 * j + 2]!;
    }
    counts[group] = 0;
  }

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]! - red, g = data[i + 1]! - green, b = data[i + 2]! - blue;
    const squared = r * r + g * g + b * b;
    if (squared !== 0 && squared >= limit) continue;

    // Small images and fractional targets can put different distances in the same slot.
    const group = Math.floor(squared) % groupCount;
    if (counts[group] && squaredDistances[group] !== squared) flush(group);
    squaredDistances[group] = squared;
    indices[group * batchSize + counts[group]!] = i;
    counts[group]!++;
    if (counts[group] === batchSize) flush(group);
  }
  for (let group = 0; group < groupCount; group++) {
    if (counts[group]) flush(group);
  }
  return result;
}
