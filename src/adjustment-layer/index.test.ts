import { expect, it, vi } from 'vitest';
import { exposure, hueSaturation, type Pixels } from '../adjust';
import { previewAdjustment } from './index';

function image(...bytes: number[]): Pixels {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

const oneStop = (image: Pixels) => exposure(image, 1);

it('skips the adjustment at zero opacity and returns an independent copy', () => {
  const base = image(4, 128, 200, 42);
  const adjust = vi.fn(oneStop);
  const preview = previewAdjustment(base, adjust, { opacity: 0 });

  expect(adjust).not.toHaveBeenCalled();
  expect(preview).toEqual(base);
  preview.data[0] = 255;
  expect(base).toEqual(image(4, 128, 200, 42));
});

it('returns the adjustment directly at full opacity without a mask', () => {
  const base = image(4, 128, 200, 42);
  const adjust = vi.fn(oneStop);
  const preview = previewAdjustment(base, adjust, { opacity: 1 });

  expect(adjust).toHaveBeenCalledExactlyOnceWith(base);
  expect(preview).toBe(adjust.mock.results[0]!.value);
  expect(preview).toEqual(image(8, 176, 255, 42));
});

it('scales the one-stop change by both layer opacity and mask coverage', () => {
  const base = image(4, 128, 200, 42);
  const mask = { width: 1, height: 1, values: new Uint8ClampedArray([128]) };
  expect(previewAdjustment(base, oneStop, { opacity: 0.5 })).toEqual(image(6, 152, 228, 42));
  expect(previewAdjustment(base, oneStop, { opacity: 0.5, mask })).toEqual(image(5, 140, 214, 42));
  expect(base).toEqual(image(4, 128, 200, 42));
  expect(mask.values).toEqual(new Uint8ClampedArray([128]));
});

it('adjusts the full image once and mixes even hidden RGB in the returned buffer', () => {
  const base = image(0, 0, 0, 255, 0, 0, 0, 42, 0, 0, 0, 0, 0, 0, 0, 128);
  const mask = { width: 4, height: 1, values: new Uint8ClampedArray([0, 1, 128, 255]) };
  const original = base.data.slice();
  const coverage = mask.values.slice();
  const white = vi.fn((image: Pixels) => hueSaturation(image, { hue: 0, saturation: 0, lightness: 100 }));
  const preview = previewAdjustment(base, white, { opacity: 1, mask });

  expect(white).toHaveBeenCalledExactlyOnceWith(base);
  expect(preview.data).toBe(white.mock.results[0]!.value.data);
  expect(preview).toEqual(image(0, 0, 0, 255, 1, 1, 1, 42, 128, 128, 128, 0, 255, 255, 255, 128));
  expect(base.data).toEqual(original);
  expect(mask.values).toEqual(coverage);
});

it('rounds half-byte ties up and previews revised settings from the same base', () => {
  const base = image(1, 2, 6, 42);
  const lighter = previewAdjustment(base, oneStop, { opacity: 0.5 });
  const darker = previewAdjustment(base, image => exposure(image, -1), { opacity: 0.5 });

  expect(lighter).toEqual(image(2, 3, 9, 42));
  expect(darker).toEqual(image(1, 2, 5, 42));
  expect(base).toEqual(image(1, 2, 6, 42));
});
