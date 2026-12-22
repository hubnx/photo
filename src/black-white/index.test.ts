import { expect, it } from 'vitest';
import { blackAndWhite, channelMixer } from './index';

function image(...bytes: number[]) {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

it('converts primaries and mixed colors to Rec. 709 luminance with omitted or zero mix', () => {
  const source = image(255, 0, 0, 17, 0, 255, 0, 42, 0, 0, 255, 99, 100, 150, 200, 128);
  const expected = image(54, 54, 54, 17, 182, 182, 182, 42, 18, 18, 18, 99, 143, 143, 143, 128);

  expect(blackAndWhite(source)).toEqual(expected);
  expect(
    blackAndWhite(source, {
      red: 0,
      orange: 0,
      yellow: 0,
      green: 0,
      aqua: 0,
      blue: 0,
      purple: 0,
      magenta: 0,
    }),
  ).toEqual(expected);
});

it('leaves input untouched and keeps neutral grays byte-identical under extreme sliders', () => {
  const source = image(0, 0, 0, 10, 128, 128, 128, 200, 255, 255, 255, 255);
  const snapshot = source.data.slice();
  const result = blackAndWhite(source, { red: 100, blue: -100 });

  expect(result.data).not.toBe(source.data);
  expect(source.data).toEqual(snapshot);
  expect(result).toEqual(source);
});

it('lifts and darkens pure primaries according to their hue band slider', () => {
  expect(blackAndWhite(image(255, 0, 0, 255), { red: 100 })).toEqual(image(255, 255, 255, 255));
  expect(blackAndWhite(image(0, 0, 255, 255), { blue: 50 })).toEqual(image(146, 146, 146, 255));
  expect(blackAndWhite(image(0, 0, 255, 255), { blue: -100 })).toEqual(image(0, 0, 0, 255));
});

it('interpolates smoothly between neighboring hue bands including the magenta-to-red wrap', () => {
  // 15° orange-red: chroma 200, Rec. 709 base 78.28; halfway between red (100) and orange (0) adds +100.
  expect(blackAndWhite(image(200, 50, 0, 255), { red: 100, orange: 0 })).toEqual(image(178, 178, 178, 255));

  // 330° magenta-red: 1/3 of the way from magenta (315°) to red (360°/0°), Rec. 709 base 49.74.
  expect(blackAndWhite(image(200, 0, 100, 255), { magenta: 60, red: 0 })).toEqual(image(130, 130, 130, 255));
  expect(blackAndWhite(image(200, 0, 100, 255), { magenta: 0, red: 60 })).toEqual(image(90, 90, 90, 255));

  // Green- and blue-dominant hue branches at aqua (180°) and purple (270°).
  expect(blackAndWhite(image(0, 200, 200, 255), { aqua: -50 })).toEqual(image(57, 57, 57, 255));
  expect(blackAndWhite(image(100, 0, 200, 255), { purple: 50 })).toEqual(image(136, 136, 136, 255));
});

it('returns a fresh, byte-identical copy for the identity channel mix', () => {
  const source = image(12, 34, 56, 78, 200, 150, 100, 255);
  const snapshot = source.data.slice();
  const result = channelMixer(source, {
    r: { r: 100, g: 0, b: 0 },
    g: { r: 0, g: 100, b: 0 },
    b: { r: 0, g: 0, b: 100 },
  });

  expect(result.data).not.toBe(source.data);
  expect(source.data).toEqual(snapshot);
  expect(result).toEqual(source);
});

it('swaps channels and applies constant offsets clamped to byte bounds', () => {
  const source = image(10, 80, 220, 199, 0, 0, 0, 50, 255, 255, 255, 255);
  const result = channelMixer(source, {
    r: { r: 0, g: 0, b: 100, constant: 20 },
    g: { r: 0, g: 100, b: 0, constant: -20 },
    b: { r: 100, g: 0, b: 0 },
  });

  expect(result).toEqual(image(255, 29, 10, 199, 51, 0, 0, 50, 255, 204, 255, 255));
});

it('outputs equal RGB bytes and preserves alpha in monochrome mode', () => {
  const source = image(200, 100, 50, 77);
  const snapshot = source.data.slice();
  const result = channelMixer(source, {
    monochrome: true,
    output: { r: 30, g: 60, b: 10 },
  });

  expect(result.data).not.toBe(source.data);
  expect(source.data).toEqual(snapshot);
  expect(result).toEqual(image(125, 125, 125, 77));
});
