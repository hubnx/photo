import { expect, it } from 'vitest';
import { histogram } from '../adjust';
import { colourGrade, colourMixer } from './index';

function image(...bytes: number[]) {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

const blue = { hue: 240, amount: 100 };
const red = { hue: 0, amount: 100 };

it('returns independent, byte-identical copies for empty and zero settings', () => {
  const source = image(190, 12, 45, 0, 8, 53, 69, 17, 50, 90, 220, 200, 90, 88, 36, 255);
  const original = source.data.slice();
  const off = { hue: 45, amount: 0 };
  for (const result of [
    colourMixer(source, {}),
    colourMixer(source, { purple: { hue: 0, saturation: 0, luminance: 0 } }),
    colourGrade(source, {}),
    colourGrade(source, { shadows: off, midtones: off, highlights: off, balance: 100 }),
  ]) {
    expect(result).not.toBe(source);
    expect(result.data).not.toBe(source.data);
    expect(result).toEqual(source);
  }
  expect(source.data).toEqual(original);
});

it('preserves opacity and source bytes even when adjusting hidden colors', () => {
  const source = image(150, 50, 50, 0, 150, 50, 50, 17, 150, 50, 50, 200, 150, 50, 50, 255);
  const original = source.data.slice();
  for (const result of [
    colourMixer(source, { red: { saturation: 100, luminance: -50 } }),
    colourGrade(source, { shadows: blue }),
  ]) {
    expect(result.data[0]).not.toBe(original[0]);
    expect([...result.data.filter((_, i) => i % 4 === 3)]).toEqual([0, 17, 200, 255]);
    expect(source.data).toEqual(original);
  }
});

it('moves red halfway to full saturation at +50 without changing lightness', () => {
  expect(colourMixer(image(140, 60, 60, 255), { red: { saturation: 50 } }))
    .toEqual(image(170, 30, 30, 255));
});

it('halves red lightness at -50 luminance without changing saturation', () => {
  expect(colourMixer(image(140, 60, 60, 255), { red: { luminance: -50 } }))
    .toEqual(image(70, 30, 30, 255));
});

it('leaves neutral grays alone and fades shifts below 5% saturation', () => {
  const gray = image(0, 0, 0, 0, 128, 128, 128, 200, 255, 255, 255, 255);
  const extreme = { hue: 100, saturation: 100, luminance: 100 };
  expect(colourMixer(gray, {
    red: extreme, orange: extreme, yellow: extreme, green: extreme,
    aqua: extreme, blue: extreme, purple: extreme, magenta: extreme,
  })).toEqual(gray);
  expect(colourMixer(image(102, 98, 98, 17), { red: { luminance: 100 } }))
    .toEqual(image(164, 160, 160, 17));
});

it('rotates red to yellow and lightens blue to white independently', () => {
  const source = image(240, 0, 0, 17, 0, 0, 240, 19);
  expect(colourMixer(source, { red: { hue: 60 } })).toEqual(image(240, 240, 0, 17, 0, 0, 240, 19));
  expect(colourMixer(source, { blue: { luminance: 100 } })).toEqual(image(240, 0, 0, 17, 255, 255, 255, 19));
});

it.each([
  ['red', 240, 0, 0], ['orange', 240, 120, 0], ['yellow', 240, 240, 0],
  ['green', 0, 240, 0], ['aqua', 0, 240, 240], ['blue', 0, 0, 240],
  ['purple', 120, 0, 240], ['magenta', 240, 0, 180],
] as const)('gives %s full weight at its center', (band, r, g, b) => {
  expect(colourMixer(image(r, g, b, 17), { [band]: { saturation: -100 } }))
    .toEqual(image(120, 120, 120, 17));
});

it('weights red by 75% and orange by 25% at 7.5°', () => {
  const source = image(240, 30, 0, 255);
  expect(colourMixer(source, { red: { hue: 40 } })).toEqual(image(240, 150, 0, 255));
  expect(colourMixer(source, { orange: { hue: 40 } })).toEqual(image(240, 70, 0, 255));
});

it('shares 15° equally between red and orange', () => {
  const source = image(240, 60, 0, 255);
  const desaturate = { saturation: -100 };
  expect(colourMixer(source, { red: desaturate })).toEqual(image(180, 90, 60, 255));
  expect(colourMixer(source, { red: desaturate, orange: desaturate })).toEqual(image(120, 120, 120, 255));
});

it('shares 337.5° equally between magenta and red and rotates through 360°', () => {
  expect(colourMixer(image(240, 0, 90, 200), { red: { hue: 45 } })).toEqual(image(240, 0, 0, 200));
});

it('separates shadows and highlights and allows bright blue to clip', () => {
  const source = image(38, 38, 38, 255, 217, 217, 217, 255);
  expect(colourGrade(source, { shadows: blue })).toEqual(image(29, 29, 156, 255, 217, 217, 217, 255));
  expect(colourGrade(source, { highlights: blue })).toEqual(image(38, 38, 38, 255, 208, 208, 255, 255));
});

it('uses Rec. 709 to separate colors with equal HSL lightness', () => {
  const source = image(240, 0, 0, 17, 0, 240, 0, 200);
  const result = colourGrade(source, {
    shadows: { hue: 240, amount: 50 }, highlights: { hue: 360, amount: 50 }, blending: 0,
  });
  expect(result).toEqual(image(235, 0, 59, 17, 50, 226, 0, 200));
});

it('tapers tint near black and white and anchors both endpoints', () => {
  const source = image(0, 0, 0, 0, 5, 5, 5, 17, 250, 250, 250, 200, 255, 255, 255, 255);
  expect(colourGrade(source, { shadows: blue, highlights: blue }))
    .toEqual(image(0, 0, 0, 0, 1, 1, 51, 17, 246, 246, 255, 200, 255, 255, 255, 255));
});

it('warms midtones while retaining unclipped Rec. 709 luminance', () => {
  const result = colourGrade(image(128, 128, 128, 255), { midtones: { hue: 30, amount: 100 } });
  expect(result).toEqual(image(183, 119, 55, 255));
  expect(histogram(result).luminance[128]).toBe(1);
});

it('keeps the midtone tint out of deep shadows and bright highlights', () => {
  const source = image(38, 38, 38, 255, 217, 217, 217, 255);
  expect(colourGrade(source, { midtones: blue })).toEqual(source);
});

it('moves middle gray from blue shadows to red highlights as balance increases', () => {
  const source = image(128, 128, 128, 17);
  const settings = { shadows: blue, highlights: red };
  const dark = colourGrade(source, { ...settings, balance: -100 }).data;
  const bright = colourGrade(source, { ...settings, balance: 100 }).data;
  expect(dark[2]).toBeGreaterThan(dark[0]!);
  expect(bright[0]).toBeGreaterThan(bright[2]!);
  expect([dark[3], bright[3]]).toEqual([17, 17]);
});

it('extends the highlight tint into darker tones as blending increases', () => {
  const source = image(64, 64, 64, 200);
  expect(colourGrade(source, { highlights: blue, blending: 0 })).toEqual(source);
  expect(colourGrade(source, { highlights: blue, blending: 100 })).toEqual(image(63, 63, 83, 200));
});
