import type { Pixels } from '../adjust';
import type { RGB } from '../looks';
import type { Mask, Rect } from '../selection';

/**
 * Replace the overlay at (area.x, area.y) with this straight RGBA patch, including erased pixels.
 * Pass only the token's RGB bytes. The patch already applies the 50% opacity.
 */
export function maskOverlay(mask: Mask, tint: RGB, area: Rect): Pixels {
  const { x, y, width, height } = area;
  const [red, green, blue] = tint;
  const data = new Uint8ClampedArray(width * height * 4);

  for (let row = 0; row < height; row++) {
    const maskStart = (y + row) * mask.width + x;
    const patchStart = row * width * 4;
    for (let column = 0; column < width; column++) {
      const coverage = mask.values[maskStart + column]!;
      if (coverage === 0) continue;
      const offset = patchStart + column * 4;
      data[offset] = red;
      data[offset + 1] = green;
      data[offset + 2] = blue;
      data[offset + 3] = Math.round(coverage / 2);
    }
  }
  return { width, height, data };
}
