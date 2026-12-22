import type { Pixels } from '../adjust';
import type { RGB } from '../looks';
import { feather, magicWand, type Mask, type Point } from '../selection';

type BucketOptions = { tolerance: number; contiguous: boolean; antiAlias: boolean };

export function bucketMask(image: Pixels, seed: Point, options: BucketOptions): Mask {
  const { tolerance, contiguous, antiAlias } = options;
  const mask = magicWand(image, seed, { tolerance, contiguous });
  // Soften only the finished selection so fractional coverage can't extend the flood.
  return antiAlias ? feather(mask, 0.5) : mask;
}

/** Stops are sRGB bytes. The first pixel's center is (0.5, 0.5). */
export type Paint =
  | { kind: 'solid'; color: RGB }
  | { kind: 'linear' | 'radial'; start: Point; end: Point; from: RGB; to: RGB };

function preparePaint(paint: Paint) {
  if (paint.kind === 'solid') return { from: paint.color, to: paint.color, position: () => 0 };

  const { start, end, from, to } = paint;
  const dx = end.x - start.x, dy = end.y - start.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return { from, to, position: () => 0 };

  if (paint.kind === 'radial') {
    const radius = Math.sqrt(lengthSquared);
    return { from, to, position: (x: number, y: number) => Math.hypot(x - start.x, y - start.y) / radius };
  }
  return {
    from, to,
    position: (x: number, y: number) => ((x - start.x) * dx + (y - start.y) * dy) / lengthSquared,
  };
}

export function fillArea(image: Pixels, mask: Mask, paint: Paint): Pixels {
  const { width, height } = image;
  const data = image.data.slice();
  const { from, to, position } = preparePaint(paint);
  const delta = to.map((value, channel) => value - from[channel]!);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const source = mask.values[pixel]! / 255;
      if (source === 0) continue;

      const t = Math.max(0, Math.min(1, position(x + 0.5, y + 0.5)));
      const offset = pixel * 4;
      const kept = data[offset + 3]! / 255 * (1 - source);
      const alpha = source + kept;
      data[offset + 3] = 255 * alpha;
      for (let channel = 0; channel < 3; channel++) {
        const color = from[channel]! + delta[channel]! * t;
        const index = offset + channel;
        data[index] = (color * source + data[index]! * kept) / alpha;
      }
    }
  }
  return { width, height, data };
}
