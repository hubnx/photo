import { expect, it } from 'vitest';
import type { Pixels } from '../adjust';
import { addNoise } from '../filters';
import { denoise } from './index';

const full = { luminance: 1, color: 1, detail: 0 };

function image(width: number, ...bytes: number[]): Pixels {
  return { width, height: bytes.length / (4 * width), data: new Uint8ClampedArray(bytes) };
}

function gray(width: number, ...values: number[]) {
  return image(width, ...values.flatMap(value => [value, value, value, 255]));
}

it('keeps a single pixel and a flat translucent field unchanged', () => {
  const single = image(1, 23, 81, 101, 1);
  const field = image(4, ...Array(12).fill([63, 150, 237, 17]).flat());
  expect(denoise(single, full)).toEqual(single);
  expect(denoise(field, full)).toEqual(field);
});

it('ignores transparent blue beside red and keeps its hidden bytes even for nearby colors', () => {
  for (const level of [255, 20]) {
    const source = image(2, level, 0, 0, 255, 0, 0, level, 0);
    expect(denoise(source, full)).toEqual(source);
  }
});

it('weights neighbors by opacity without changing any alpha or writing to the source', () => {
  const source = image(2, 100, 100, 100, 255, 124, 124, 124, 128);
  const original = source.data.slice();
  expect(denoise(source, full)).toEqual(image(2, 103, 103, 103, 255, 115, 115, 115, 128));
  expect(source.data).toEqual(original);
});

it('returns independent exact copies for zero strengths or full detail', () => {
  const source = image(3, 16, 32, 48, 0, 23, 45, 67, 255, 35, 42, 60, 97);
  for (const options of [{ luminance: 0, color: 0, detail: 0 }, { ...full, detail: 1 }]) {
    const result = denoise(source, options);
    expect(result).toEqual(source);
    expect(result.data.buffer).not.toBe(source.data.buffer);
  }
});

it('preserves a black and white edge at byte precision', () => {
  const source = gray(4, 0, 0, 255, 255);
  expect(denoise(source, full)).toEqual(source);
});

it('uses only in-bounds neighbors and gives diagonal pixels less weight than adjacent ones', () => {
  const source = gray(3, 100, 100, 100, 100, 124, 100, 100, 100, 100);
  expect(denoise(source, full)).toEqual(gray(3, 102, 103, 102, 103, 109, 103, 102, 103, 102));
});

it('smooths gray with luminance alone and leaves it untouched with color alone', () => {
  const source = gray(3, 100, 110, 100);
  expect(denoise(source, { ...full, color: 0 })).toEqual(gray(3, 103, 105, 103));
  expect(denoise(source, { ...full, luminance: 0 })).toEqual(source);
});

it('applies the Rec. 709 luminance change equally to all three channels', () => {
  const source = image(3, 100, 100, 100, 255, 100, 124, 100, 255, 100, 100, 100, 255);
  expect(denoise(source, { ...full, color: 0 }))
    .toEqual(image(3, 104, 104, 104, 255, 94, 118, 94, 255, 104, 104, 104, 255));
});

it('reduces alternating red and green casts at nearly equal luminance with color alone', () => {
  const source = image(3, 110, 97, 100, 255, 90, 103, 100, 255, 110, 97, 100, 255);
  expect(denoise(source, { ...full, luminance: 0 }))
    .toEqual(image(3, 105, 99, 100, 255, 98, 101, 100, 255, 105, 99, 100, 255));
});

it('halves the change within one byte at half detail', () => {
  const source = image(2, 100, 90, 120, 255, 115, 114, 100, 255);
  const filtered = denoise(source, full).data;
  const half = denoise(source, { ...full, detail: 0.5 }).data;
  half.forEach((value, i) => {
    expect(Math.abs(value - (source.data[i]! + filtered[i]!) / 2)).toBeLessThanOrEqual(1);
  });
});

it('reduces RGB variance on a flat field with seeded noise', () => {
  function variance({ data }: Pixels) {
    const rgb = data.filter((_, i) => i % 4 !== 3);
    const mean = rgb.reduce((sum, value) => sum + value, 0) / rgb.length;
    return rgb.reduce((sum, value) => sum + (value - mean) ** 2, 0) / rgb.length;
  }

  const field = gray(16, ...Array(256).fill(128));
  const noisy = addNoise(field, { amount: 16, monochrome: false, seed: 42 });
  expect(variance(denoise(noisy, full))).toBeLessThan(variance(noisy));
});
