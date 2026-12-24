import type { Pixels } from '../adjust';

export function layerThumbnail(image: Pixels, maxSide: number): Pixels {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  if (width === image.width && height === image.height) {
    return { width, height, data: image.data.slice() };
  }

  const data = new Uint8ClampedArray(width * height * 4);
  // Measure x in 1/width of a source pixel and y in 1/height. This keeps
  // fractional overlaps exact, with each footprint spanning image.width × image.height units.
  const footprintArea = image.width * image.height;
  for (let y = 0; y < height; y++) {
    const top = y * image.height;
    const bottom = top + image.height;
    const firstRow = Math.floor(top / height);
    const endRow = Math.ceil(bottom / height);
    for (let x = 0; x < width; x++) {
      const left = x * image.width;
      const right = left + image.width;
      const firstColumn = Math.floor(left / width);
      const endColumn = Math.ceil(right / width);
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let row = firstRow; row < endRow; row++) {
        const overlapHeight = Math.min(bottom, (row + 1) * height) - Math.max(top, row * height);
        for (let column = firstColumn; column < endColumn; column++) {
          const overlapWidth = Math.min(right, (column + 1) * width) - Math.max(left, column * width);
          const source = (row * image.width + column) * 4;
          const weight = overlapWidth * overlapHeight * image.data[source + 3]!;
          alpha += weight;
          red += weight * image.data[source]!;
          green += weight * image.data[source + 1]!;
          blue += weight * image.data[source + 2]!;
        }
      }

      const target = (y * width + x) * 4;
      data[target + 3] = Math.round(alpha / footprintArea);
      if (data[target + 3] === 0) continue;
      data[target] = Math.round(red / alpha);
      data[target + 1] = Math.round(green / alpha);
      data[target + 2] = Math.round(blue / alpha);
    }
  }
  return { width, height, data };
}
