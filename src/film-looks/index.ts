import type { Pixels } from '../adjust';
import { gaussianBlur } from '../filters';

const copy = ({ width, height, data }: Pixels): Pixels => ({ width, height, data: data.slice() });
const luminance = (red: number, green: number, blue: number) => (2126 * red + 7152 * green + 722 * blue) / 10000;
const screen = (base: number, blend: number) => 255 - ((255 - base) * (255 - blend)) / 255;

function smooth(value: number) {
  const clamped = value <= 0 ? 0 : value >= 1 ? 1 : value;
  return clamped * clamped * (3 - 2 * clamped);
}

export type GlowOptions = {
  /** Glow intensity in [0, 1]. */
  amount: number;
  /** Blur radius of the glow halo in pixels. */
  radius?: number;
  /** Rec. 709 luminance threshold in [0, 255] above which pixels glow. Default 200. */
  threshold?: number;
};

function highlightGlow(
  image: Pixels,
  amount: number,
  radius: number,
  threshold: number,
  [tintRed, tintGreen, tintBlue]: readonly [number, number, number],
): Pixels {
  if (amount === 0) return copy(image);
  const { width, height, data } = image;
  const highlights = new Uint8ClampedArray(data.length);
  const span = 255 - threshold;
  let hasHighlight = false;

  for (let i = 0; i < data.length; i += 4) {
    const red = data[i]!, green = data[i + 1]!, blue = data[i + 2]!;
    const lum = luminance(red, green, blue);
    if (lum > threshold) {
      const excess = (lum - threshold) / span;
      highlights[i] = red * excess * tintRed;
      highlights[i + 1] = green * excess * tintGreen;
      highlights[i + 2] = blue * excess * tintBlue;
      hasHighlight = true;
    }
    // Keep alpha opaque so gaussianBlur attenuates highlights against dark pixels instead of dividing by zero coverage.
    highlights[i + 3] = 255;
  }

  if (!hasHighlight) return copy(image);
  const halo = gaussianBlur({ width, height, data: highlights }, radius).data;
  const result = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    result[i] = screen(data[i]!, halo[i]! * amount);
    result[i + 1] = screen(data[i + 1]!, halo[i + 1]! * amount);
    result[i + 2] = screen(data[i + 2]!, halo[i + 2]! * amount);
    result[i + 3] = data[i + 3]!;
  }
  return { width, height, data: result };
}

export function halation(image: Pixels, { amount, radius = 6, threshold = 200 }: GlowOptions): Pixels {
  return highlightGlow(image, amount, radius, threshold, [1, 0.25, 0.05]);
}

export function bloom(image: Pixels, { amount, radius = 8, threshold = 200 }: GlowOptions): Pixels {
  return highlightGlow(image, amount, radius, threshold, [1, 1, 1]);
}

export type GrainOptions = {
  /** Grain intensity in [0, 1]. */
  amount: number;
  /** Deterministic 32-bit seed so results and tests are repeatable. */
  seed: number;
  /** True for monochrome film grain, false for per-channel colour grain. Default true. */
  monochrome?: boolean;
};

export function grain(image: Pixels, { amount, seed, monochrome = true }: GrainOptions): Pixels {
  if (amount === 0) return copy(image);
  const { width, height, data } = image;
  const result = new Uint8ClampedArray(data.length);
  const scale = amount * 48;
  let state = seed;

  function sample() {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0x80000000 - 1;
  }

  for (let i = 0; i < data.length; i += 4) {
    const red = data[i]!, green = data[i + 1]!, blue = data[i + 2]!;
    const lum = luminance(red, green, blue) / 255;
    const amplitude = scale * (0.2 + 0.8 * 4 * lum * (1 - lum));
    const delta = sample() * amplitude;
    result[i] = red + delta;
    result[i + 1] = green + (monochrome ? delta : sample() * amplitude);
    result[i + 2] = blue + (monochrome ? delta : sample() * amplitude);
    result[i + 3] = data[i + 3]!;
  }
  return { width, height, data: result };
}

export type LightLeakOptions = {
  /** Strength in [0, 1]. */
  amount: number;
  /** Frame edge the leak washes in from. Default 'left'. */
  edge?: 'left' | 'right' | 'top' | 'bottom';
  /** Leak RGB colour. Default [255, 110, 40]. */
  colour?: readonly [red: number, green: number, blue: number];
};

export function lightLeak(
  image: Pixels,
  { amount, edge = 'left', colour = [255, 110, 40] }: LightLeakOptions,
): Pixels {
  if (amount === 0) return copy(image);
  const { width, height, data } = image;
  const result = new Uint8ClampedArray(data.length);
  const [leakRed, leakGreen, leakBlue] = colour;
  const horizontal = edge === 'left' || edge === 'right';
  const mainLength = horizontal ? width : height;
  const crossLength = horizontal ? height : width;
  const fromEnd = edge === 'right' || edge === 'bottom';
  const mainWeights = new Float64Array(mainLength);
  const crossWeights = new Float64Array(crossLength);

  for (let i = 0; i < mainLength; i++) {
    const distance = (fromEnd ? mainLength - i - 0.5 : i + 0.5) / mainLength;
    mainWeights[i] = smooth(1 - distance / 0.55);
  }
  for (let i = 0; i < crossLength; i++) {
    crossWeights[i] = (0.7 + 0.3 * Math.sin(((i + 0.5) / crossLength) * Math.PI)) * amount;
  }

  const xWeights = horizontal ? mainWeights : crossWeights;
  const yWeights = horizontal ? crossWeights : mainWeights;
  for (let y = 0; y < height; y++) {
    const rowWeight = yWeights[y]!;
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const strength = xWeights[x]! * rowWeight;
      const i = rowOffset + x * 4;
      result[i] = screen(data[i]!, leakRed * strength);
      result[i + 1] = screen(data[i + 1]!, leakGreen * strength);
      result[i + 2] = screen(data[i + 2]!, leakBlue * strength);
      result[i + 3] = data[i + 3]!;
    }
  }
  return { width, height, data: result };
}

export type VignetteOptions = {
  /** Corner darkening strength in [0, 1]. */
  amount: number;
  /** Elliptical radius where darkening begins (0 to 1, relative to half-side). Default 0.5. */
  midpoint?: number;
  /** Softness of transition past midpoint (0 to 1). Default 0.5. */
  feather?: number;
};

export function vignette(
  image: Pixels,
  { amount, midpoint = 0.5, feather = 0.5 }: VignetteOptions,
): Pixels {
  if (amount === 0) return copy(image);
  const { width, height, data } = image;
  const result = new Uint8ClampedArray(data.length);
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const span = Math.max(0.01, feather) * (Math.SQRT2 - midpoint);

  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5 - halfHeight) / halfHeight;
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5 - halfWidth) / halfWidth;
      const gain = 1 - amount * smooth((Math.hypot(nx, ny) - midpoint) / span);
      const i = rowOffset + x * 4;
      result[i] = data[i]! * gain;
      result[i + 1] = data[i + 1]! * gain;
      result[i + 2] = data[i + 2]! * gain;
      result[i + 3] = data[i + 3]!;
    }
  }
  return { width, height, data: result };
}
