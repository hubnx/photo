import type { Pixels } from '../adjust';
import type { Point, Rect } from '../selection';

/** Picture coordinates run right and down. Maps (x, y) to (ax + cy + e, bx + dy + f). */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number];

type Side = 'n' | 'e' | 's' | 'w';
export type Drag = { from: Point; to: Point; shift?: boolean; alt?: boolean } & (
  | { kind: 'scale'; handle: Side | 'ne' | 'se' | 'sw' | 'nw' }
  | { kind: 'skew'; handle: Side }
  | { kind: 'rotate' }
);

function about({ x, y }: Point, a: number, b: number, c: number, d: number): Matrix {
  return [a, b, c, d, x - (a * x + c * y), y - (b * x + d * y)];
}

/** Both the box and the press point stay unchanged throughout the drag. */
export function dragMatrix(box: Rect, drag: Drag): Matrix {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const { from, to } = drag;
  if (drag.kind === 'rotate') {
    const startX = from.x - center.x, startY = from.y - center.y;
    const endX = to.x - center.x, endY = to.y - center.y;
    if (endX === 0 && endY === 0) return [1, 0, 0, 1, 0, 0];
    const angle = Math.atan2(startX * endY - startY * endX, startX * endX + startY * endY);
    const cosine = Math.cos(angle), sine = Math.sin(angle);
    return about(center, cosine, sine, -sine, cosine);
  }

  const { handle, alt } = drag;
  const offsetX = handle.includes('e') ? box.width / 2 : handle.includes('w') ? -box.width / 2 : 0;
  const offsetY = handle.includes('s') ? box.height / 2 : handle.includes('n') ? -box.height / 2 : 0;
  const anchor = alt ? center : { x: center.x - offsetX, y: center.y - offsetY };
  const spanX = alt ? offsetX : 2 * offsetX;
  const spanY = alt ? offsetY : 2 * offsetY;
  const dx = to.x - from.x, dy = to.y - from.y;

  if (drag.kind === 'skew') {
    return spanY !== 0 ? about(anchor, 1, 0, dx / spanY, 1) : about(anchor, 1, dy / spanX, 0, 1);
  }
  if (drag.shift) {
    const factor = ((spanX + dx) * spanX + (spanY + dy) * spanY) / (spanX ** 2 + spanY ** 2);
    return about(anchor, factor, 0, 0, factor);
  }
  const scaleX = spanX === 0 ? 1 : 1 + dx / spanX;
  const scaleY = spanY === 0 ? 1 : 1 + dy / spanY;
  return about(anchor, scaleX, 0, 0, scaleY);
}

function inverse([a, b, c, d, e, f]: Matrix): Matrix {
  const determinant = a * d - b * c;
  if (determinant === 0) throw new RangeError('Cannot resample a singular transform');
  return [
    d / determinant, -b / determinant, -c / determinant, a / determinant,
    (c * f - d * e) / determinant, (b * e - a * f) / determinant,
  ];
}

/** The output starts at the picture origin. Taps outside the source contribute transparent black. */
export function resample(image: ImageData, matrix: Matrix, size: Pick<Pixels, 'width' | 'height'>): ImageData {
  const [a, b, c, d, e, f] = inverse(matrix);
  const { width, height, data } = image;
  const output = new ImageData(size.width, size.height);
  const result = output.data;
  for (let y = 0; y < size.height; y++) {
    const rowX = c * (y + 0.5) + e - 0.5;
    const rowY = d * (y + 0.5) + f - 0.5;
    for (let x = 0; x < size.width; x++) {
      const sourceX = a * (x + 0.5) + rowX;
      const sourceY = b * (x + 0.5) + rowY;
      const left = Math.floor(sourceX), top = Math.floor(sourceY);
      const fractionX = sourceX - left, fractionY = sourceY - top;
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let row = 0; row < 2; row++) {
        const tapY = top + row;
        if (tapY < 0 || tapY >= height) continue;
        const weightY = row === 0 ? 1 - fractionY : fractionY;
        for (let column = 0; column < 2; column++) {
          const tapX = left + column;
          if (tapX < 0 || tapX >= width) continue;
          const weightX = column === 0 ? 1 - fractionX : fractionX;
          const index = 4 * (tapY * width + tapX);
          const opacity = weightX * weightY * data[index + 3]!;
          red += opacity * data[index]!;
          green += opacity * data[index + 1]!;
          blue += opacity * data[index + 2]!;
          alpha += opacity;
        }
      }
      const target = 4 * (y * size.width + x);
      result[target + 3] = alpha;
      if (!result[target + 3]) continue;
      result[target] = red / alpha;
      result[target + 1] = green / alpha;
      result[target + 2] = blue / alpha;
    }
  }
  return output;
}
