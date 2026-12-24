import type { Pixels } from '../adjust';

// Repeat red to close the interval from magenta back to red.
const centres = [
  ['red', 0], ['orange', 30], ['yellow', 60], ['green', 120],
  ['aqua', 180], ['blue', 240], ['purple', 270], ['magenta', 315], ['red', 360],
] as const;

export type HueBand = typeof centres[number][0];

export type BandShift = {
  /** Hue shift in degrees, -100 to 100. */
  hue?: number;
  /** Saturation change, -100 to 100. */
  saturation?: number;
  /** Lightness change, -100 to 100. */
  luminance?: number;
};

export type ColourMixerSettings = Partial<Record<HueBand, BandShift>>;

export type GradeWheel = {
  /** Tint hue in degrees, 0 to 360. */
  hue: number;
  /** Tint strength, 0 to 100. */
  amount: number;
};

export type ColourGradeSettings = {
  shadows?: GradeWheel;
  midtones?: GradeWheel;
  highlights?: GradeWheel;
  /** Favors shadows at -100 and highlights at 100. Default 0. */
  balance?: number;
  /** Tonal overlap from tight (0) to wide (100). Default 50. */
  blending?: number;
};

function copy({ width, height, data }: Pixels) {
  return { width, height, data: data.slice() };
}

function clampUnit(value: number) {
  return Math.max(0, Math.min(1, value));
}

function shift(value: number, change: number) {
  return clampUnit(change > 0 ? value + change * (1 - value) : value * (1 + change));
}

// Same HSL trapezoid as adjust, with one turn split into twelve steps.
function hslChannel(position: number, lightness: number, amplitude: number) {
  if (position >= 12) position -= 12;
  return lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1));
}

export function colourMixer(image: Pixels, settings: ColourMixerSettings): Pixels {
  const result = copy(image);
  const { data } = result;
  const bands = centres.map(([name, centre]) => {
    const { hue = 0, saturation = 0, luminance = 0 } = settings[name] ?? {};
    return { centre, hue, saturation, luminance };
  });
  if (bands.every(band => !band.hue && !band.saturation && !band.luminance)) return result;

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const range = max - min;
    if (range === 0) continue;

    let hue: number;
    if (max === r) hue = 60 * (g - b) / range;
    else if (max === g) hue = 120 + 60 * (b - r) / range;
    else hue = 240 + 60 * (r - g) / range;
    if (hue < 0) hue += 360;
    const lightness = (max + min) / 510;
    const saturation = range / Math.min(max + min, 510 - max - min);

    let next = 1;
    while (hue > bands[next]!.centre) next++;
    const left = bands[next - 1]!, right = bands[next]!;
    const t = (hue - left.centre) / (right.centre - left.centre);
    const fade = Math.min(1, saturation / 0.05);
    const leftWeight = (1 - t) * fade, rightWeight = t * fade;
    const rotation = leftWeight * left.hue + rightWeight * right.hue;
    const saturationChange = leftWeight * left.saturation + rightWeight * right.saturation;
    const lightnessChange = leftWeight * left.luminance + rightWeight * right.luminance;
    const adjustedSaturation = shift(saturation, saturationChange / 100);
    const light = shift(lightness, lightnessChange / 100);

    const position = ((hue + rotation + 360) % 360) / 30;
    const amplitude = adjustedSaturation * Math.min(light, 1 - light);
    data[i] = 255 * hslChannel(position, light, amplitude);
    data[i + 1] = 255 * hslChannel(position + 8, light, amplitude);
    data[i + 2] = 255 * hslChannel(position + 4, light, amplitude);
  }
  return result;
}

function luminance(r: number, g: number, b: number) {
  return (2126 * r + 7152 * g + 722 * b) / 10000;
}

function tint(wheel?: GradeWheel) {
  if (!wheel?.amount) return [0, 0, 0];
  const position = wheel.hue / 30;
  const r = hslChannel(position, 0.5, 0.5);
  const g = hslChannel(position + 8, 0.5, 0.5);
  const b = hslChannel(position + 4, 0.5, 0.5);
  // Removing the target's luminance keeps the tint neutral in Rec. 709 until a channel clips.
  const light = luminance(r, g, b);
  const strength = (wheel.amount / 100) * 0.5 * 255;
  return [r, g, b].map(channel => (channel - light) * strength);
}

function smoothstep(start: number, end: number, value: number) {
  const t = clampUnit((value - start) / (end - start));
  return t * t * (3 - 2 * t);
}

export function colourGrade(image: Pixels, settings: ColourGradeSettings): Pixels {
  const result = copy(image);
  const { data } = result;
  const { shadows, midtones, highlights, balance = 0, blending = 50 } = settings;
  if (!shadows?.amount && !midtones?.amount && !highlights?.amount) return result;

  const pivot = 0.5 - (balance / 100) * 0.25;
  const halfWidth = 0.1 + (blending / 100) * 0.4;
  const start = pivot - halfWidth, end = pivot + halfWidth;
  const dark = tint(shadows), middle = tint(midtones), bright = tint(highlights);
  for (let i = 0; i < data.length; i += 4) {
    const light = luminance(data[i]!, data[i + 1]!, data[i + 2]!) / 255;
    const highlight = smoothstep(start, end, light);
    const shadow = 1 - highlight;
    const midtone = 4 * shadow * highlight;
    const taper = Math.min(1, light / 0.05, (1 - light) / 0.05);
    for (let c = 0; c < 3; c++) {
      const delta = shadow * dark[c]! + midtone * middle[c]! + highlight * bright[c]!;
      data[i + c]! += taper * delta;
    }
  }
  return result;
}
