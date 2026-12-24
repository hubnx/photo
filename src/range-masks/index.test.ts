import { expect, it } from 'vitest';
import { brightnessRangeMask, colourRangeMask } from './index';

function image(...pixels: [number, number, number, number][]) {
  return { width: pixels.length, height: 1, data: new Uint8ClampedArray(pixels.flat()) };
}

function grey(value: number, alpha = 255): [number, number, number, number] {
  return [value, value, value, alpha];
}

it('returns an empty mask with the image dimensions when no colours are picked', () => {
  const source = { width: 2, height: 3, data: new Uint8ClampedArray(24).fill(255) };
  expect(colourRangeMask(source, { samples: [], tolerance: 255 })).toEqual({
    width: 2, height: 3, values: new Uint8ClampedArray(6),
  });
});

it('requires an exact colour match at zero tolerance', () => {
  const source = image([255, 0, 0, 255], [254, 0, 0, 255]);
  const mask = colourRangeMask(source, { samples: [[255, 0, 0]], tolerance: 0 });
  expect([...mask.values]).toEqual([255, 0]);
});

it('accepts any picked colour and measures Euclidean sRGB distance on a 0–255 scale', () => {
  const source = image(
    [255, 0, 0, 255], [0, 0, 255, 255], [0, 255, 0, 255],
    [0, 17, 255, 255], [0, 18, 255, 255],
  );
  const mask = colourRangeMask(source, { samples: [[255, 0, 0], [0, 0, 255]], tolerance: 10 });
  expect([...mask.values]).toEqual([255, 255, 0, 255, 0]);
});

it('includes the exact hard colour cutoff and excludes distances just beyond it', () => {
  const source = image(grey(103), [104, 103, 102, 255]);
  const mask = colourRangeMask(source, { samples: [[100, 100, 100]], tolerance: 3 });
  expect([...mask.values]).toEqual([255, 0]);
});

it('smoothly fades colour coverage beyond the inclusive tolerance', () => {
  const source = image(grey(110), grey(120), grey(130), grey(150));
  const { values } = colourRangeMask(source, {
    samples: [[100, 100, 100]], tolerance: 10, softness: 40,
  });
  expect(values[0]).toBe(255);
  expect(values[1]).toBe(215);
  expect(Math.abs(values[2]! - 128)).toBeLessThanOrEqual(1);
  expect(values[3]).toBe(0);
});

it('includes both brightness bounds and compares unrounded Rec. 709 luminance', () => {
  const source = image(
    grey(99), grey(100), grey(200), grey(201),
    [0, 255, 0, 255], [255, 0, 0, 255], [100, 100, 99, 255],
  );
  const mask = brightnessRangeMask(source, { min: 100, max: 200 });
  expect([...mask.values]).toEqual([0, 255, 255, 0, 255, 0, 0]);
});

it('rises and falls monotonically across both soft brightness edges', () => {
  const source = image(...Array.from({ length: 161 }, (_, i) => grey(60 + i)));
  const { values } = brightnessRangeMask(source, { min: 100, max: 180, softLow: 40, softHigh: 40 });
  const low = values.slice(0, 41);
  const high = values.slice(120);
  expect(low).toEqual(low.slice().sort());
  expect(high).toEqual(high.slice().sort().reverse());
  expect([low[0], low[10], low[20], low[40]]).toEqual([0, 40, 128, 255]);
  expect([high[0], high[10], high[20], high[40]]).toEqual([255, 215, 128, 0]);
});

it('sets the two brightness fade widths independently', () => {
  const source = image(grey(90), grey(200));
  const mask = brightnessRangeMask(source, { min: 100, max: 180, softLow: 20, softHigh: 40 });
  expect([...mask.values]).toEqual([128, 128]);
});

it('scales full and partial coverage by alpha without changing the source pixels', () => {
  const source = image(grey(100, 0), grey(100, 128), grey(120, 128));
  const original = source.data.slice();
  const colour = colourRangeMask(source, { samples: [[100, 100, 100]], tolerance: 0, softness: 40 });
  expect([...colour.values]).toEqual([0, 128, 64]);
  expect(source.data).toEqual(original);

  const brightness = brightnessRangeMask(source, { min: 80, max: 100, softHigh: 40 });
  expect([...brightness.values]).toEqual([0, 128, 64]);
  expect(source.data).toEqual(original);
});
