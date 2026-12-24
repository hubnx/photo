import type { Pixels } from '../adjust';
import type { Rect } from '../selection';

export function dividerFraction(pointerX: number, picture: Pick<Rect, 'x' | 'width'>): number {
  const fraction = (pointerX - picture.x) / picture.width;
  return Math.max(0, Math.min(1, fraction));
}

/** The caller supplies aligned previews of the same size and draws the divider separately. */
export function compareImages(before: Pixels, after: Pixels, fraction: number): Pixels {
  const { width, height } = before;
  const rowBytes = width * 4;
  const beforeBytes = Math.round(fraction * width) * 4;
  const data = new Uint8ClampedArray(rowBytes * height);

  for (let row = 0; row < data.length; row += rowBytes) {
    const split = row + beforeBytes;
    data.set(before.data.subarray(row, split), row);
    data.set(after.data.subarray(split, row + rowBytes), split);
  }
  return { width, height, data };
}
