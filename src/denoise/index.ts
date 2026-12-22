import type { Pixels } from '../adjust';

const rangeWeights = Float64Array.from({ length: 256 }, (_, delta) =>
  Math.exp(-delta * delta / (2 * 24 ** 2)));

type Options = { luminance: number; color: number; detail: number };

/** All amounts run from 0 to 1. Detail blends the original back into the filtered image. */
export function denoise({ width, height, data }: Pixels, { luminance, color, detail }: Options): Pixels {
  const result = { width, height, data: data.slice() };
  if (detail === 1 || (luminance === 0 && color === 0)) return result;
  const strength = 1 - detail;

  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - 1);
    const bottom = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const red = data[i]!, green = data[i + 1]!, blue = data[i + 2]!;
      const left = Math.max(0, x - 1);
      const right = Math.min(width - 1, x + 1);
      let sumRed = 0, sumGreen = 0, sumBlue = 0, total = 0;
      for (let row = top; row <= bottom; row++) {
        const rowWeight = row === y ? 2 : 1;
        for (let column = left; column <= right; column++) {
          const j = (row * width + column) * 4;
          const r = data[j]!, g = data[j + 1]!, b = data[j + 2]!;
          const delta = Math.max(Math.abs(r - red), Math.abs(g - green), Math.abs(b - blue));
          const spatial = rowWeight * (column === x ? 2 : 1);
          const weight = spatial * data[j + 3]! * rangeWeights[delta]!;
          sumRed += weight * r;
          sumGreen += weight * g;
          sumBlue += weight * b;
          total += weight;
        }
      }

      // The center contributes positive weight even at the edge of a cutout.
      const dRed = sumRed / total - red;
      const dGreen = sumGreen / total - green;
      const dBlue = sumBlue / total - blue;
      const common = 0.2126 * dRed + 0.7152 * dGreen + 0.0722 * dBlue;
      const light = luminance * common;
      result.data[i] = red + strength * (light + color * (dRed - common));
      result.data[i + 1] = green + strength * (light + color * (dGreen - common));
      result.data[i + 2] = blue + strength * (light + color * (dBlue - common));
    }
  }
  return result;
}
