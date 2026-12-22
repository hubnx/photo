import type { Pixels } from '../adjust';
import { feather, grow, shrink, subtract, type Mask } from '../selection';

export type Colour = readonly [red: number, green: number, blue: number];

export type StyledLayer = {
  /** Straight RGBA pixels large enough to hold the layer and the style. */
  image: Pixels;
  /** X coordinate of the original layer's (0, 0) inside image (>= 0). */
  offsetX: number;
  /** Y coordinate of the original layer's (0, 0) inside image (>= 0). */
  offsetY: number;
};

export type OuterGlowOptions = {
  /** Blur radius in pixels (>= 0). */
  blur: number;
  /** Extra dilation in pixels before blurring (>= 0). Default 0. */
  spread?: number;
  colour: Colour;
  /** 0 to 1. Default 1. */
  opacity?: number;
};

export type DropShadowOptions = OuterGlowOptions & {
  offsetX: number;
  offsetY: number;
};

export type StrokeOptions = {
  /** Stroke width in pixels (>= 0). */
  width: number;
  position: 'outside' | 'inside' | 'centre';
  colour: Colour;
  opacity?: number;
};

function copy({ width, height, data }: Pixels): Pixels {
  return { width, height, data: data.slice() };
}

function extractAlpha(layer: Pixels, width: number, height: number, dx: number, dy: number): Mask {
  const values = new Uint8ClampedArray(width * height);
  let source = 3;
  for (let y = 0; y < layer.height; y++) {
    const row = (y + dy) * width + dx;
    for (let x = 0; x < layer.width; x++, source += 4) values[row + x] = layer.data[source]!;
  }
  return { width, height, values };
}

function sourceOver(data: Uint8ClampedArray, i: number, r: number, g: number, b: number, a: number) {
  if (a === 0) return;
  const kept = data[i + 3]! * (1 - a / 255);
  const total = a + kept;
  data[i] = (r * a + data[i]! * kept) / total;
  data[i + 1] = (g * a + data[i + 1]! * kept) / total;
  data[i + 2] = (b * a + data[i + 2]! * kept) / total;
  data[i + 3] = total;
}

function tintMask({ width, height, values }: Mask, [r, g, b]: Colour, opacity: number): Pixels {
  const data = new Uint8ClampedArray(values.length * 4);
  for (let i = 0; i < values.length; i++) {
    data[4 * i] = r;
    data[4 * i + 1] = g;
    data[4 * i + 2] = b;
    data[4 * i + 3] = Math.round(values[i]! * opacity);
  }
  return { width, height, data };
}

// The tinted mask already covers the expanded bounds. Only the overlap needs compositing.
function composite(
  layer: Pixels, image: Pixels, offsetX: number, offsetY: number, style: 'behind' | 'above',
): StyledLayer {
  const { data } = image;
  const source = layer.data;
  let j = 0;
  for (let y = 0; y < layer.height; y++) {
    let i = ((y + offsetY) * image.width + offsetX) * 4;
    for (let x = 0; x < layer.width; x++, i += 4, j += 4) {
      if (style === 'behind') {
        sourceOver(data, i, source[j]!, source[j + 1]!, source[j + 2]!, source[j + 3]!);
      } else {
        const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!, a = data[i + 3]!;
        for (let c = 0; c < 4; c++) data[i + c] = source[j + c]!;
        sourceOver(data, i, r, g, b, a);
      }
    }
  }
  return { image, offsetX, offsetY };
}

export function dropShadow(layer: Pixels, options: DropShadowOptions): StyledLayer {
  const { blur, colour, opacity = 1 } = options;
  if (opacity === 0) return { image: copy(layer), offsetX: 0, offsetY: 0 };

  const dx = Math.round(options.offsetX), dy = Math.round(options.offsetY);
  const spread = Math.max(0, options.spread ?? 0);
  const pad = Math.ceil(spread) + Math.ceil(Math.max(0, blur) * 3);
  const left = Math.max(0, pad - dx), top = Math.max(0, pad - dy);
  const width = layer.width + left + Math.max(0, pad + dx);
  const height = layer.height + top + Math.max(0, pad + dy);

  let mask = extractAlpha(layer, width, height, left + dx, top + dy);
  if (spread > 0) mask = grow(mask, spread);
  if (blur > 0) mask = feather(mask, blur);
  return composite(layer, tintMask(mask, colour, opacity), left, top, 'behind');
}

export function outerGlow(layer: Pixels, options: OuterGlowOptions): StyledLayer {
  return dropShadow(layer, { ...options, offsetX: 0, offsetY: 0 });
}

export function stroke(layer: Pixels, options: StrokeOptions): StyledLayer {
  const { width, position, colour, opacity = 1 } = options;
  if (width <= 0 || opacity === 0) return { image: copy(layer), offsetX: 0, offsetY: 0 };

  const outPx = position === 'outside' ? width : position === 'centre' ? width / 2 : 0;
  const inPx = width - outPx;
  const pad = Math.ceil(outPx);
  const alpha = extractAlpha(layer, layer.width + 2 * pad, layer.height + 2 * pad, pad, pad);
  const outer = outPx > 0 ? grow(alpha, outPx) : alpha;
  const inner = inPx > 0 ? shrink(alpha, inPx) : alpha;
  const ring = subtract(outer, inner);
  return composite(layer, tintMask(ring, colour, opacity), pad, pad, position === 'outside' ? 'behind' : 'above');
}
