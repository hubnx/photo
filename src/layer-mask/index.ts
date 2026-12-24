import type { Pixels } from '../adjust';
import type { Mask, Point } from '../selection';

function zeroAlpha(data: Uint8ClampedArray, startPixel: number, endPixel: number) {
  for (let offset = startPixel * 4 + 3, end = endPixel * 4; offset < end; offset += 4) {
    data[offset] = 0;
  }
}

/** Apply a picture-space coverage mask to a positioned straight-RGBA layer without changing either input. */
export function maskedLayer(image: Pixels, origin: Point, mask: Mask): Pixels {
  const { width, height } = image;
  const data = image.data.slice();

  const left = Math.max(0, -origin.x);
  const top = Math.max(0, -origin.y);
  const right = Math.min(width, mask.width - origin.x);
  const bottom = Math.min(height, mask.height - origin.y);

  if (left >= right || top >= bottom) {
    zeroAlpha(data, 0, width * height);
    return { width, height, data };
  }

  zeroAlpha(data, 0, top * width);
  for (let y = top; y < bottom; y++) {
    const layerRow = y * width;
    zeroAlpha(data, layerRow, layerRow + left);
    const maskRow = (y + origin.y) * mask.width + origin.x;
    for (let x = left; x < right; x++) {
      const alphaOffset = (layerRow + x) * 4 + 3;
      data[alphaOffset] = Math.round((data[alphaOffset]! * mask.values[maskRow + x]!) / 255);
    }
    zeroAlpha(data, layerRow + right, layerRow + width);
  }
  zeroAlpha(data, bottom * width, width * height);

  return { width, height, data };
}
