import type { Pixels } from '../adjust';

export type BlendMode =
  | 'normal' | 'dissolve'
  | 'darken' | 'multiply' | 'colour-burn' | 'linear-burn' | 'darker-colour'
  | 'lighten' | 'screen' | 'colour-dodge' | 'linear-dodge' | 'lighter-colour';

export type BlendOptions = {
  /** Layer opacity in [0, 1]. Default 1. */
  opacity?: number;
  /** Deterministic seed used by 'dissolve'. Default 0. */
  seed?: number;
};

type Rgb = [number, number, number];
type ChannelBlend = (backdrop: number, source: number) => number;
type RgbBlend = (
  br: number, bg: number, bb: number,
  sr: number, sg: number, sb: number,
  out: Rgb,
) => void;

function clamp01(value: number) {
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

// W3C Compositing and Blending / Photoshop luminance weights (shared with future Component modes).
function luminance(red: number, green: number, blue: number) {
  return 0.30 * red + 0.59 * green + 0.11 * blue;
}

function perChannel(blendChannel: ChannelBlend): RgbBlend {
  return (br, bg, bb, sr, sg, sb, out) => {
    out[0] = blendChannel(br, sr);
    out[1] = blendChannel(bg, sg);
    out[2] = blendChannel(bb, sb);
  };
}

function byLuminance(preferSource: (sourceLum: number, backdropLum: number) => boolean): RgbBlend {
  return (br, bg, bb, sr, sg, sb, out) => {
    const useSource = preferSource(luminance(sr, sg, sb), luminance(br, bg, bb));
    out[0] = useSource ? sr : br;
    out[1] = useSource ? sg : bg;
    out[2] = useSource ? sb : bb;
  };
}

// Dispatch map for all non-dissolve modes so g14-blend-modes-2 can register 15 more modes without touching blend().
const BLEND_MODES: Record<Exclude<BlendMode, 'dissolve'>, RgbBlend> = {
  normal: perChannel((_, cs) => cs),
  darken: perChannel((cb, cs) => Math.min(cb, cs)),
  multiply: perChannel((cb, cs) => cb * cs),
  'colour-burn': perChannel((cb, cs) => (cb === 1 ? 1 : cs === 0 ? 0 : 1 - Math.min(1, (1 - cb) / cs))),
  'linear-burn': perChannel((cb, cs) => Math.max(0, cb + cs - 1)),
  'darker-colour': byLuminance((sourceLum, backdropLum) => sourceLum < backdropLum),
  lighten: perChannel((cb, cs) => Math.max(cb, cs)),
  screen: perChannel((cb, cs) => cb + cs - cb * cs),
  'colour-dodge': perChannel((cb, cs) => (cb === 0 ? 0 : cs === 1 ? 1 : Math.min(1, cb / (1 - cs)))),
  'linear-dodge': perChannel((cb, cs) => Math.min(1, cb + cs)),
  'lighter-colour': byLuminance((sourceLum, backdropLum) => sourceLum > backdropLum),
};

function dissolveHash(x: number, y: number, seed: number) {
  let hash = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041) + 0x9e3779b9) >>> 0;
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 2246822519) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 3266489917) >>> 0;
  hash ^= hash >>> 16;
  return (hash >>> 0) / 0x100000000;
}

function copyPixel(from: Uint8ClampedArray, to: Uint8ClampedArray, offset: number) {
  to[offset] = from[offset]!;
  to[offset + 1] = from[offset + 1]!;
  to[offset + 2] = from[offset + 2]!;
  to[offset + 3] = from[offset + 3]!;
}

export function premultiply({ width, height, data }: Pixels): Pixels {
  const result = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]!;
    result[i] = Math.round(data[i]! * alpha / 255);
    result[i + 1] = Math.round(data[i + 1]! * alpha / 255);
    result[i + 2] = Math.round(data[i + 2]! * alpha / 255);
    result[i + 3] = alpha;
  }
  return { width, height, data: result };
}

export function unpremultiply({ width, height, data }: Pixels): Pixels {
  const result = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3]!;
    if (alpha === 0) continue;
    result[i] = Math.min(255, Math.round(data[i]! * 255 / alpha));
    result[i + 1] = Math.min(255, Math.round(data[i + 1]! * 255 / alpha));
    result[i + 2] = Math.min(255, Math.round(data[i + 2]! * 255 / alpha));
    result[i + 3] = alpha;
  }
  return { width, height, data: result };
}

/** Composite premultiplied RGBA source over premultiplied RGBA backdrop using the named blend mode. */
export function blend(backdrop: Pixels, source: Pixels, mode: BlendMode, options?: BlendOptions): Pixels {
  const { width, height, data: backdropData } = backdrop;
  const rawOpacity = options?.opacity ?? 1;
  if (rawOpacity <= 0) return { width, height, data: backdropData.slice() };

  const opacity = Math.min(1, rawOpacity);
  const seed = options?.seed ?? 0;
  const sourceData = source.data;
  const result = new Uint8ClampedArray(backdropData.length);
  const blended: Rgb = [0, 0, 0];
  const blendRgb = mode === 'dissolve' ? null : BLEND_MODES[mode];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const sourceAlphaByte = sourceData[i + 3]!;
      const sourceAlpha = (sourceAlphaByte / 255) * opacity;
      if (sourceAlpha === 0) {
        copyPixel(backdropData, result, i);
        continue;
      }

      if (blendRgb === null) {
        if (dissolveHash(x, y, seed) < sourceAlpha) {
          result[i] = Math.round(clamp01(sourceData[i]! / sourceAlphaByte) * 255);
          result[i + 1] = Math.round(clamp01(sourceData[i + 1]! / sourceAlphaByte) * 255);
          result[i + 2] = Math.round(clamp01(sourceData[i + 2]! / sourceAlphaByte) * 255);
          result[i + 3] = 255;
        } else {
          copyPixel(backdropData, result, i);
        }
        continue;
      }

      const sourceRed = (sourceData[i]! / 255) * opacity;
      const sourceGreen = (sourceData[i + 1]! / 255) * opacity;
      const sourceBlue = (sourceData[i + 2]! / 255) * opacity;
      const backdropAlphaByte = backdropData[i + 3]!;
      if (backdropAlphaByte === 0) {
        result[i] = Math.round(clamp01(sourceRed) * 255);
        result[i + 1] = Math.round(clamp01(sourceGreen) * 255);
        result[i + 2] = Math.round(clamp01(sourceBlue) * 255);
        result[i + 3] = Math.round(clamp01(sourceAlpha) * 255);
        continue;
      }

      const backdropRed = backdropData[i]! / 255;
      const backdropGreen = backdropData[i + 1]! / 255;
      const backdropBlue = backdropData[i + 2]! / 255;
      const backdropAlpha = backdropAlphaByte / 255;
      // Divide directly by the alpha byte so opaque channels stay exact and opacity cancels out.
      blendRgb(
        clamp01(backdropData[i]! / backdropAlphaByte),
        clamp01(backdropData[i + 1]! / backdropAlphaByte),
        clamp01(backdropData[i + 2]! / backdropAlphaByte),
        clamp01(sourceData[i]! / sourceAlphaByte),
        clamp01(sourceData[i + 1]! / sourceAlphaByte),
        clamp01(sourceData[i + 2]! / sourceAlphaByte),
        blended,
      );
      const keepBackdrop = 1 - sourceAlpha;
      const keepSource = 1 - backdropAlpha;
      const overlap = sourceAlpha * backdropAlpha;
      result[i] = Math.round(clamp01(keepBackdrop * backdropRed + keepSource * sourceRed + overlap * blended[0]) * 255);
      result[i + 1] = Math.round(clamp01(keepBackdrop * backdropGreen + keepSource * sourceGreen + overlap * blended[1]) * 255);
      result[i + 2] = Math.round(clamp01(keepBackdrop * backdropBlue + keepSource * sourceBlue + overlap * blended[2]) * 255);
      result[i + 3] = Math.round(clamp01(sourceAlpha + backdropAlpha - overlap) * 255);
    }
  }
  return { width, height, data: result };
}
