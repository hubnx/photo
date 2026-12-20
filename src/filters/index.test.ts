import { expect, it } from 'vitest';
import { addNoise, gaussianBlur, pixelate, unsharpMask } from './index';

function image(width: number, ...bytes: number[]) {
  return { width, height: bytes.length / (4 * width), data: new Uint8ClampedArray(bytes) };
}

function gray(width: number, ...values: number[]) {
  return image(width, ...values.flatMap(value => [value, value, value, 255]));
}

it('keeps a flat translucent color even when the radius exceeds both dimensions', () => {
  const source = image(3, ...Array(6).fill([63, 150, 237, 17]).flat());
  expect(gaussianBlur(source, 100)).toEqual(source);
});

it('spreads a central point through three boxes in each direction', () => {
  const source = gray(9, ...Array(81).fill(0));
  source.data[40 * 4] = 255;
  const blurred = gaussianBlur(source, 1);
  const red = blurred.data.filter((_, i) => i % 4 === 0);
  const weights = [0, 1, 3, 6, 7, 6, 3, 1, 0];
  expect([...red]).toEqual(weights.flatMap(y => weights.map(x => Math.round(255 * x * y / 729))));
});

it('averages only pixels inside the image when the box covers the whole row', () => {
  expect(gaussianBlur(gray(3, 0, 255, 0), 2)).toEqual(gray(3, 85, 85, 85));
});

it('keeps the mean within one level on a striped image wider than the blur window', () => {
  const source = gray(15, ...Array(5).fill([0, 255, 0]).flat());
  const red = gaussianBlur(source, 2).data.filter((_, i) => i % 4 === 0);
  const mean = red.reduce((sum, value) => sum + value) / red.length;
  expect(Math.abs(mean - 85)).toBeLessThanOrEqual(1);
});

it('shares opacity evenly and keeps red bright next to transparent blue', () => {
  const source = image(2, 255, 0, 0, 255, 0, 0, 255, 0);
  expect(gaussianBlur(source, 1)).toEqual(image(2, 255, 0, 0, 128, 255, 0, 0, 128));
});

it('leaves fully transparent pixels clear beyond the reach of the blur', () => {
  const source = image(10, ...Array(40).fill(0));
  source.data.set([233, 67, 190, 227], 4 * 4);
  expect(gaussianBlur(source, 1).data.slice(8 * 4)).toEqual(new Uint8ClampedArray(8));
});

it('returns independent, byte-identical copies for neutral settings, including hidden colors', () => {
  const source = image(2, 16, 32, 48, 0, 23, 45, 67, 255);
  const original = source.data.slice();
  for (const result of [
    gaussianBlur(source, 0),
    unsharpMask(source, { amount: 0, radius: 2, threshold: 0 }),
    addNoise(source, { amount: 0, monochrome: false, seed: 0 }),
    pixelate(source, 0),
    pixelate(source, 1),
  ]) {
    expect(result.data).not.toBe(source.data);
    expect(result.data).toEqual(original);
  }
});

it('sharpens only differences above the threshold and preserves opacity', () => {
  const source = image(2, 90, 90, 90, 128, 144, 116, 90, 128);
  expect(unsharpMask(source, { amount: 1, radius: 1, threshold: 13 }))
    .toEqual(image(2, 63, 90, 90, 128, 171, 116, 90, 128));
});

it('keeps an isolated pixel unchanged even when its blurred alpha rounds to zero', () => {
  const source = image(65, ...Array(65 * 65 * 4).fill(0));
  const center = (32 * 65 + 32) * 4;
  source.data.set([100, 75, 50, 255], center);
  const result = unsharpMask(source, { radius: 10, amount: 1, threshold: 0 });
  expect([...result.data.slice(center, center + 4)]).toEqual([100, 75, 50, 255]);
});

it('preserves color and opacity across a feathered cut-out edge', () => {
  const source = image(9, ...Array(81).fill([0, 0, 255, 0]).flat());
  for (let y = 0; y < 9; y++) {
    const opacity = y === 4 ? [255, 255, 128, 32, 8, 1, 1, 1] : [255, 255, 128];
    source.data.set(opacity.flatMap(alpha => [100, 75, 50, alpha]), y * 9 * 4);
  }
  expect(unsharpMask(source, { radius: 1, amount: 1, threshold: 0 })).toEqual(source);
});

it('repeats noise by seed and shares the offset only in monochrome mode', () => {
  const source = image(2, 90, 90, 90, 70, 125, 125, 125, 255);
  const settings = { amount: 40, monochrome: false, seed: 42 };
  const noisy = addNoise(source, settings);
  expect(addNoise(source, settings)).toEqual(noisy);
  expect(addNoise(source, { ...settings, seed: 7 })).not.toEqual(noisy);
  expect(noisy.data[0]).not.toBe(noisy.data[1]);
  const mono = addNoise(source, { ...settings, monochrome: true }).data;
  expect([...mono]).toEqual([mono[0], mono[0], mono[0], 70, mono[4], mono[4], mono[4], 255]);
});

it('fills each cell with its own average, including the short last row and column', () => {
  const source = gray(3, 0, 10, 20, 30, 40, 50, 60, 70, 80);
  expect(pixelate(source, 2)).toEqual(gray(3, 20, 20, 35, 20, 20, 35, 65, 65, 80));
});

it('weights cell colors by opacity and averages alpha over the whole cell', () => {
  const source = image(2, 0, 80, 255, 255, 255, 0, 0, 0);
  expect(pixelate(source, 2)).toEqual(image(2, 0, 80, 255, 128, 0, 80, 255, 128));
});

it('leaves the source untouched when applying each filter', () => {
  const source = gray(2, 10, 120, 50, 200);
  const original = source.data.slice();
  for (const result of [
    gaussianBlur(source, 2),
    unsharpMask(source, { amount: 1, radius: 2, threshold: 0 }),
    addNoise(source, { amount: 50, monochrome: true, seed: 1 }),
    pixelate(source, 2),
  ]) {
    expect(result.data).not.toBe(source.data);
    expect(result.data).not.toEqual(original);
  }
  expect(source.data).toEqual(original);
});
