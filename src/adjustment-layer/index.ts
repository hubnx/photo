import type { Pixels } from '../adjust';
import type { Mask } from '../selection';

/**
 * Preview each settings change from the same base. The adjustment must return
 * fresh, same-size pixels with the original alpha so we can mix RGB in place.
 */
export function previewAdjustment(
  base: Pixels,
  adjust: (image: Pixels) => Pixels,
  { opacity, mask }: { opacity: number; mask?: Mask },
): Pixels {
  const { width, height, data } = base;
  if (opacity === 0) return { width, height, data: data.slice() };

  const adjusted = adjust(base);
  if (opacity === 1 && !mask) return adjusted;

  for (let offset = 0; offset < data.length; offset += 4) {
    const coverage = mask?.values[offset / 4] ?? 255;
    const weight = opacity * (coverage / 255);
    for (let channel = offset; channel < offset + 3; channel++) {
      const original = data[channel]!;
      adjusted.data[channel] = Math.round(original + weight * (adjusted.data[channel]! - original));
    }
  }
  return adjusted;
}
