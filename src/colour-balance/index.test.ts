import { expect, it } from 'vitest';
import { colourBalance, type ColourBalance } from './index';

const ALPHAS = [17, 200, 255] as const;

function pixels(...bytes: number[]) {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

function solidWithAlphas(red: number, green: number, blue: number) {
  return pixels(...ALPHAS.flatMap(alpha => [red, green, blue, alpha]));
}

function expectRgbWithinOne(data: Uint8ClampedArray, pixelIndex: number, expected: readonly [number, number, number], alpha: number) {
  const offset = pixelIndex * 4;
  expect(Math.abs(data[offset]! - expected[0])).toBeLessThanOrEqual(1);
  expect(Math.abs(data[offset + 1]! - expected[1])).toBeLessThanOrEqual(1);
  expect(Math.abs(data[offset + 2]! - expected[2])).toBeLessThanOrEqual(1);
  expect(data[offset + 3]).toBe(alpha);
}

function expectSolidWithinOne(
  source: ReturnType<typeof pixels>,
  settings: ColourBalance,
  expected: readonly [number, number, number],
) {
  const before = source.data.slice();
  const result = colourBalance(source, settings);
  expect(result.data).not.toBe(source.data);
  expect(source.data).toEqual(before);
  expect(result.width).toBe(source.width);
  expect(result.height).toBe(source.height);
  for (let i = 0; i < ALPHAS.length; i++) {
    expectRgbWithinOne(result.data, i, expected, ALPHAS[i]!);
  }
  return result;
}

it('returns a fresh byte-identical copy for omitted, empty and all-zero settings', () => {
  const source = pixels(10, 80, 220, 17, 128, 128, 128, 200, 250, 240, 15, 255);
  const original = source.data.slice();
  const zero = { cyanRed: 0, magentaGreen: 0, yellowBlue: 0 };

  for (const result of [
    colourBalance(source),
    colourBalance(source, {}),
    colourBalance(source, { shadows: {}, midtones: {}, highlights: {} }),
    colourBalance(source, { shadows: zero, midtones: zero, highlights: zero, preserveLuminosity: false }),
  ]) {
    expect(result.data).not.toBe(source.data);
    expect(result.data).toEqual(original);
    expect(source.data).toEqual(original);
  }
});

it('shifts midtones red without luminosity preservation', () => {
  const source = solidWithAlphas(128, 128, 128);
  expectSolidWithinOne(source, { midtones: { cyanRed: 50 }, preserveLuminosity: false }, [160, 128, 128]);
});

it('preserves Rec. 709 luminance by default when channels do not clip', () => {
  const source = solidWithAlphas(128, 128, 128);
  const result = expectSolidWithinOne(source, { midtones: { cyanRed: 50 } }, [153, 121, 121]);
  const r = result.data[0]!;
  const g = result.data[1]!;
  const b = result.data[2]!;
  const luminance = (2126 * r + 7152 * g + 722 * b) / 10000;
  expect(Math.abs(luminance - 128)).toBeLessThanOrEqual(1);
  expect(r).toBeGreaterThan(g);
  expect(r).toBeGreaterThan(b);
});

it('shifts black in shadows and clips luminosity compensation at zero', () => {
  const black = solidWithAlphas(0, 0, 0);
  expectSolidWithinOne(black, { shadows: { yellowBlue: 100 }, preserveLuminosity: false }, [0, 0, 64]);
  expectSolidWithinOne(black, { shadows: { yellowBlue: 100 }, preserveLuminosity: true }, [0, 0, 59]);
});

it('shifts white in highlights toward magenta when magentaGreen is negative', () => {
  const white = solidWithAlphas(255, 255, 255);
  expectSolidWithinOne(white, { highlights: { magentaGreen: -100 }, preserveLuminosity: false }, [255, 191, 255]);
});

it('pins the signs for negative magentaGreen and yellowBlue in midtones', () => {
  const midGrey = solidWithAlphas(128, 128, 128);
  expectSolidWithinOne(midGrey, { midtones: { magentaGreen: -100 }, preserveLuminosity: false }, [128, 64, 128]);
  expectSolidWithinOne(midGrey, { midtones: { yellowBlue: -100 }, preserveLuminosity: false }, [128, 128, 64]);
});

it('keeps tonal weights summing to 1 across shadows, midtones and highlights', () => {
  const source = pixels(0, 0, 0, 17, 128, 128, 128, 200, 200, 200, 200, 255);
  const before = source.data.slice();
  const shift = { cyanRed: 50 };
  const result = colourBalance(source, {
    shadows: shift,
    midtones: shift,
    highlights: shift,
    preserveLuminosity: false,
  });

  expect(source.data).toEqual(before);
  expectRgbWithinOne(result.data, 0, [32, 0, 0], 17);
  expectRgbWithinOne(result.data, 1, [160, 128, 128], 200);
  expectRgbWithinOne(result.data, 2, [232, 200, 200], 255);
});
