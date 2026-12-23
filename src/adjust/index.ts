export type Pixels = { width: number; height: number; data: Uint8ClampedArray };

/** What each of a channel's 256 values becomes. */
export function table(map: (value: number) => number) {
  const values = new Uint8ClampedArray(256);
  for (let i = 0; i < 256; i++) values[i] = map(i);
  return values;
}

/** Changes every pixel by one table, or by one for each channel. */
export function applyTable({ width, height, data }: Pixels, red: Uint8ClampedArray, green = red, blue = red) {
  const result = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    result[i] = red[data[i]!]!;
    result[i + 1] = green[data[i + 1]!]!;
    result[i + 2] = blue[data[i + 2]!]!;
    result[i + 3] = data[i + 3]!;
  }
  return { width, height, data: result };
}

export type Levels = {
  inBlack: number;
  inWhite: number;
  gamma: number;
  outBlack: number;
  outWhite: number;
};

/** One value from 0 to 255, not rounded, so that it can go on into another step. */
export function levelsValue(value: number, { inBlack, inWhite, gamma, outBlack, outWhite }: Levels): number {
  const fraction = (value - inBlack) / (inWhite - inBlack);
  return outBlack + (outWhite - outBlack) * Math.max(0, Math.min(1, fraction)) ** (1 / gamma);
}

const levelsTable = (settings: Levels) => table(value => levelsValue(value, settings));

export function levels(image: Pixels, settings: Levels | { r: Levels; g: Levels; b: Levels }) {
  if ('inBlack' in settings) return applyTable(image, levelsTable(settings));
  return applyTable(image, levelsTable(settings.r), levelsTable(settings.g), levelsTable(settings.b));
}

type Point = readonly [input: number, output: number];

/** Points run from left to right in byte coordinates. Hold the end values beyond the curve. */
export function curves(image: Pixels, points: readonly Point[]) {
  // No points means no curve: the picture unchanged.
  if (points.length === 0) return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
  const last = points.length - 1;
  const slopes = points.slice(1).map(([x, y], i) => {
    const [start, value] = points[i]!;
    return (y - value) / (x - start);
  });
  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0]!;
    if (i === last) return slopes[last - 1]!;
    const left = slopes[i - 1]!;
    const right = slopes[i]!;
    // The harmonic mean limits overshoot. A flat segment or reversal needs a horizontal tangent.
    return left * right <= 0 ? 0 : 2 * left * right / (left + right);
  });

  let segment = 0;
  const curve = table(x => {
    if (x <= points[0]![0]) return points[0]![1];
    if (x >= points[last]![0]) return points[last]![1];
    while (x > points[segment + 1]![0]) segment++;
    const [start, from] = points[segment]!;
    const [end, to] = points[segment + 1]!;
    const t = (x - start) / (end - start);
    const blend = t * t * (3 - 2 * t);
    const slope = (1 - t) * tangents[segment]! - t * tangents[segment + 1]!;
    return from + (to - from) * blend + (end - start) * t * (1 - t) * slope;
  });
  return applyTable(image, curve);
}

/** Not rounded, and over 255 where the light clips. */
export function exposureValue(value: number, stops: number): number {
  const encoded = value / 255;
  const linear = encoded <= 0.04045 ? encoded / 12.92 : ((encoded + 0.055) / 1.055) ** 2.4;
  const light = linear * 2 ** stops;
  return 255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055);
}

const exposureTable = (stops: number) => table(value => exposureValue(value, stops));

export function exposure(image: Pixels, stops: number) {
  return applyTable(image, exposureTable(stops));
}

/** Full travel is one stop per affected channel. Positive tint moves toward magenta. */
export function whiteBalance(image: Pixels, settings: { temperature: number; tint: number }) {
  const warmth = settings.temperature / 100;
  return applyTable(image, exposureTable(warmth), exposureTable(-settings.tint / 100), exposureTable(-warmth));
}

// HSL to RGB uses the same trapezoid for each channel, offset by a third of the wheel.
function hslChannel(position: number, lightness: number, amplitude: number) {
  if (position >= 12) position -= 12;
  return lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1));
}

function adjustHsl(
  { width, height, data }: Pixels,
  rotation: number,
  lightness: number,
  saturation: (value: number, hue: number) => number,
) {
  const result = new Uint8ClampedArray(data.length);
  const shift = (rotation + 360) % 360;
  const scale = 1 - Math.abs(lightness);
  const offset = 255 * Math.max(0, lightness);
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const range = max - min;
    const middle = (max + min) / 2;
    const light = middle * scale + offset;
    let hue = 0;
    let amplitude = 0;
    if (range > 0) {
      if (max === r) hue = 60 * (g - b) / range;
      else if (max === g) hue = 120 + 60 * (b - r) / range;
      else hue = 240 + 60 * (r - g) / range;
      if (hue < 0) hue += 360;
      const value = range / (2 * Math.min(middle, 255 - middle));
      amplitude = saturation(value, hue) * Math.min(light, 255 - light);
      hue += shift;
      if (hue >= 360) hue -= 360;
    }
    const position = hue / 30;
    result[i] = hslChannel(position, light, amplitude);
    result[i + 1] = hslChannel(position + 8, light, amplitude);
    result[i + 2] = hslChannel(position + 4, light, amplitude);
    result[i + 3] = data[i + 3]!;
  }
  return { width, height, data: result };
}

type HueSaturation = { hue: number; saturation: number; lightness: number };

export function hueSaturation(image: Pixels, { hue, saturation, lightness }: HueSaturation) {
  const change = saturation / 100;
  return adjustHsl(image, hue, lightness / 100, value =>
    change > 0 ? value + change * (1 - value) : value * (1 + change));
}

/** Amount runs from -100 to 100. Scale the boost by saturation to leave grays neutral. */
export function vibrance(image: Pixels, amount: number) {
  const change = amount / 100;
  return adjustHsl(image, 0, 0, (value, hue) => {
    const strength = hue >= 20 && hue <= 50 ? change / 4 : change;
    return value + strength * value * (1 - value) ** 2;
  });
}

export function histogram({ data }: Pixels) {
  const r = new Uint32Array(256), g = new Uint32Array(256), b = new Uint32Array(256);
  const luminance = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 4) {
    const red = data[i]!, green = data[i + 1]!, blue = data[i + 2]!;
    r[red]!++;
    g[green]!++;
    b[blue]!++;
    // Integer Rec. 709 weights keep half-bin ties exact until rounding.
    const value = (2126 * red + 7152 * green + 722 * blue) / 10000;
    luminance[Math.round(value)]!++;
  }
  return { r, g, b, luminance };
}

/** A channel's darkest and brightest values, once the `discard` most extreme pixels at each end are left out. */
export function channelEnds(bins: Uint32Array, discard: number): [darkest: number, brightest: number] {
  let darkest = 0, brightest = 255;
  let low = discard, high = discard;
  while (low >= bins[darkest]!) {
    low -= bins[darkest]!;
    darkest++;
  }
  while (high >= bins[brightest]!) {
    high -= bins[brightest]!;
    brightest--;
  }
  return [darkest, brightest];
}

export function autoLevels(image: Pixels, clip = 0.005) {
  const { r, g, b } = histogram(image);
  const discard = Math.floor(image.width * image.height * clip);
  function stretch(bins: Uint32Array): Levels {
    let [inBlack, inWhite] = channelEnds(bins, discard);
    // A constant channel has no contrast to stretch.
    if (inBlack >= inWhite) [inBlack, inWhite] = [0, 255];
    return { inBlack, inWhite, gamma: 1, outBlack: 0, outWhite: 255 };
  }
  return { r: stretch(r), g: stretch(g), b: stretch(b) };
}
