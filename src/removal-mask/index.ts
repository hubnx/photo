import type { Mask, Point } from '@hubnx/picture-models';
import { createStroke, paintMask } from '../brush';
import { bounds, type Rect } from '../selection';

export function emptyRemovalMask(width: number, height: number): Mask {
  return { width, height, values: new Uint8ClampedArray(width * height) };
}

export function markRemoval(
  mask: Mask,
  points: readonly Point[],
  { size, mode }: { size: number; mode: 'add' | 'erase' },
): Mask {
  if (!points.length) return mask;

  // Hard, full-strength marks keep bounds and the model's removal threshold in agreement.
  const stroke = createStroke({ size, hardness: 1 });
  const dabs = points.flatMap(({ x, y }) => stroke.add({ x, y }));
  dabs.push(...stroke.end());
  return paintMask(mask, dabs, { mode, flow: 1, opacity: 1 }, stroke).mask;
}

export function removalTarget(mask: Mask): { brushed: Mask; area: Rect } | null {
  const area = bounds(mask);
  return area ? { brushed: mask, area } : null;
}
