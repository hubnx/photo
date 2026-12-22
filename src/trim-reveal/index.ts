import type { Pixels } from '../adjust';
import type { Point, Rect } from '../selection';

export type TrimBasedOn =
  | 'transparent'
  | 'top-left'
  | 'bottom-right'
  | { colour: readonly [red: number, green: number, blue: number, alpha?: number] };

export type TrimOptions = {
  basedOn: TrimBasedOn;
  /** Maximum per-channel difference (0–255) still treated as trimmable edge. Default 0. */
  tolerance?: number;
};

function createTrimmablePredicate(
  { width, height, data }: Pixels,
  options: TrimOptions,
): (offset: number) => boolean {
  const tolerance = options.tolerance ?? 0;
  const { basedOn } = options;
  if (basedOn === 'transparent') {
    return (offset) => data[offset + 3]! <= tolerance;
  }

  let targetRed: number;
  let targetGreen: number;
  let targetBlue: number;
  let targetAlpha: number;
  if (basedOn === 'top-left' || basedOn === 'bottom-right') {
    const sampleOffset = basedOn === 'top-left' ? 0 : ((height - 1) * width + (width - 1)) * 4;
    targetRed = data[sampleOffset]!;
    targetGreen = data[sampleOffset + 1]!;
    targetBlue = data[sampleOffset + 2]!;
    targetAlpha = data[sampleOffset + 3]!;
  } else {
    const [red, green, blue, alpha = 255] = basedOn.colour;
    targetRed = red;
    targetGreen = green;
    targetBlue = blue;
    targetAlpha = alpha;
  }

  // Per-channel max-abs tolerance matches magicWand in src/selection/index.ts.
  return (offset) =>
    Math.abs(data[offset]! - targetRed) <= tolerance
    && Math.abs(data[offset + 1]! - targetGreen) <= tolerance
    && Math.abs(data[offset + 2]! - targetBlue) <= tolerance
    && Math.abs(data[offset + 3]! - targetAlpha) <= tolerance;
}

export function trimBounds(image: Pixels, options: TrimOptions): Rect | null {
  const { width, height } = image;
  if (width === 0 || height === 0) return null;

  const isTrimmable = createTrimmablePredicate(image, options);

  let top = 0;
  topLoop: for (; top < height; top++) {
    const rowOffset = top * width * 4;
    for (let x = 0; x < width; x++) {
      if (!isTrimmable(rowOffset + x * 4)) break topLoop;
    }
  }
  if (top === height) return null;

  let bottom = height - 1;
  bottomLoop: for (; bottom > top; bottom--) {
    const rowOffset = bottom * width * 4;
    for (let x = 0; x < width; x++) {
      if (!isTrimmable(rowOffset + x * 4)) break bottomLoop;
    }
  }

  let left = 0;
  leftLoop: for (; left < width; left++) {
    for (let y = top; y <= bottom; y++) {
      if (!isTrimmable((y * width + left) * 4)) break leftLoop;
    }
  }

  let right = width - 1;
  rightLoop: for (; right > left; right--) {
    for (let y = top; y <= bottom; y++) {
      if (!isTrimmable((y * width + right) * 4)) break rightLoop;
    }
  }

  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export function trim(image: Pixels, options: TrimOptions): { image: Pixels; bounds: Rect } | null {
  const bounds = trimBounds(image, options);
  if (!bounds) return null;

  const data = new Uint8ClampedArray(bounds.width * bounds.height * 4);
  const rowBytes = bounds.width * 4;
  for (let y = 0; y < bounds.height; y++) {
    const sourceStart = ((bounds.y + y) * image.width + bounds.x) * 4;
    data.set(image.data.subarray(sourceStart, sourceStart + rowBytes), y * rowBytes);
  }
  return { image: { width: bounds.width, height: bounds.height, data }, bounds };
}

/** Expands canvas bounds to cover all non-empty placements; never shrinks the existing canvas. */
export function revealBounds(
  canvas: { width: number; height: number },
  placements: readonly Rect[],
): Rect {
  let minX = 0;
  let minY = 0;
  let maxX = canvas.width;
  let maxY = canvas.height;
  for (const placement of placements) {
    if (placement.width <= 0 || placement.height <= 0) continue;
    minX = Math.min(minX, Math.floor(placement.x));
    minY = Math.min(minY, Math.floor(placement.y));
    maxX = Math.max(maxX, Math.ceil(placement.x + placement.width));
    maxY = Math.max(maxY, Math.ceil(placement.y + placement.height));
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function revealLayer(
  canvas: { width: number; height: number },
  layer: Pixels,
  offset: Point,
): { image: Pixels; bounds: Rect } {
  const bounds = revealBounds(canvas, [
    { x: offset.x, y: offset.y, width: layer.width, height: layer.height },
  ]);
  const data = new Uint8ClampedArray(bounds.width * bounds.height * 4);
  if (layer.width > 0 && layer.height > 0) {
    const destinationX = Math.round(offset.x) - bounds.x;
    const destinationY = Math.round(offset.y) - bounds.y;
    const rowBytes = layer.width * 4;
    for (let y = 0; y < layer.height; y++) {
      const sourceStart = y * rowBytes;
      const destinationStart = ((destinationY + y) * bounds.width + destinationX) * 4;
      data.set(layer.data.subarray(sourceStart, sourceStart + rowBytes), destinationStart);
    }
  }
  return { image: { width: bounds.width, height: bounds.height, data }, bounds };
}
