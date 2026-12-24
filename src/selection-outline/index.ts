import type { Mask, Point } from '../selection';

export type Edge = { from: Point; to: Point };

const INSIDE_THRESHOLD = 128;

/**
 * Streams horizontal then vertical grid-corner boundary segments of a selection mask.
 * Pixel (x, y) spans [x, x + 1] × [y, y + 1]; coverage of at least 128 counts as inside.
 */
export function* selectionEdges(mask: Mask): Generator<Edge> {
  const { width, height, values } = mask;
  if (width <= 0 || height <= 0) return;

  for (let y = 0; y <= height; y++) {
    const hasAbove = y > 0;
    const hasBelow = y < height;
    const aboveRow = (y - 1) * width;
    const belowRow = y * width;
    let runSide = 0;
    let runStart = 0;

    for (let x = 0; x < width; x++) {
      const above = hasAbove && values[aboveRow + x]! >= INSIDE_THRESHOLD;
      const below = hasBelow && values[belowRow + x]! >= INSIDE_THRESHOLD;
      // Signed difference distinguishes which side is inside so opposing diagonals split at the corner.
      const side = (below ? 1 : 0) - (above ? 1 : 0);
      if (side !== runSide) {
        if (runSide !== 0) yield { from: { x: runStart, y }, to: { x, y } };
        runSide = side;
        runStart = x;
      }
    }

    if (runSide !== 0) yield { from: { x: runStart, y }, to: { x: width, y } };
  }

  for (let x = 0; x <= width; x++) {
    const hasLeft = x > 0;
    const hasRight = x < width;
    let runSide = 0;
    let runStart = 0;

    for (let y = 0, row = 0; y < height; y++, row += width) {
      const left = hasLeft && values[row + x - 1]! >= INSIDE_THRESHOLD;
      const right = hasRight && values[row + x]! >= INSIDE_THRESHOLD;
      const side = (right ? 1 : 0) - (left ? 1 : 0);
      if (side !== runSide) {
        if (runSide !== 0) yield { from: { x, y: runStart }, to: { x, y } };
        runSide = side;
        runStart = y;
      }
    }

    if (runSide !== 0) yield { from: { x, y: runStart }, to: { x, y: height } };
  }
}
