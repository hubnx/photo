import { expect, it } from 'vitest';
import {
  autoLevels, curves, exposure, histogram, hueSaturation, levels, vibrance, whiteBalance,
} from './index';

function image(...bytes: number[]) {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

const neutral = { inBlack: 0, inWhite: 255, gamma: 1, outBlack: 0, outWhite: 255 };
const colors = { hue: 0, saturation: 0, lightness: 0 };
const ramp = image(...Array.from({ length: 256 }, (_, i) => [i, 255 - i, i, i]).flat());

it('returns independent, byte-identical images for neutral settings and a full hue turn', () => {
  const original = ramp.data.slice();
  for (const result of [
    levels(ramp, neutral),
    curves(ramp, [[0, 0], [70, 70], [255, 255]]),
    hueSaturation(ramp, colors),
    hueSaturation(ramp, { ...colors, hue: 360 }),
    exposure(ramp, 0),
    whiteBalance(ramp, { temperature: 0, tint: 0 }),
    vibrance(ramp, 0),
  ]) {
    expect(result.data).not.toBe(ramp.data);
    expect(result.data).toEqual(original);
  }
});

it('maps the levels endpoints, clips inputs and applies inverse gamma', () => {
  const source = image(0, 64, 255, 13);
  const settings = { ...neutral, outBlack: 10, outWhite: 210 };
  expect(levels(source, settings)).toEqual(image(10, 60, 210, 13));
  expect(levels(source, { ...settings, inBlack: 32, inWhite: 160, gamma: 2 }))
    .toEqual(image(10, 110, 210, 13));
  expect(source).toEqual(image(0, 64, 255, 13));
});

it('bends through control points without overshooting a plateau', () => {
  const result = curves(ramp, [[0, 0], [100, 200], [150, 200], [255, 255]]);
  const red = result.data.filter((_, i) => i % 4 === 0);
  expect(red[50]).toBe(125);
  expect(red[100]).toBe(200);
  expect(red[150]).toBe(200);
  expect(red).toEqual(red.slice().sort());
  expect(result.data[3]).toBe(0);
});

it('rotates red to blue, desaturates to gray and lightens to white', () => {
  const red = image(240, 0, 0, 17);
  expect(hueSaturation(red, { ...colors, hue: -120 })).toEqual(image(0, 0, 240, 17));
  expect(hueSaturation(red, { ...colors, saturation: -100 })).toEqual(image(120, 120, 120, 17));
  expect(hueSaturation(red, { ...colors, lightness: 100 })).toEqual(image(255, 255, 255, 17));
});

it('doubles linear light across the sRGB toe and midtones and clips highlights', () => {
  expect(exposure(image(4, 128, 200, 42), 1)).toEqual(image(8, 176, 255, 42));
});

it('warms gray by raising red and lowering blue, with magenta tint lowering green', () => {
  expect(whiteBalance(image(128, 128, 128, 9), { temperature: 100, tint: 100 }))
    .toEqual(image(176, 92, 92, 9));
});

it('increases muted colors more than saturated colors and protects skin at 30 degrees', () => {
  const source = image(150, 100, 100, 1, 225, 25, 25, 2, 150, 125, 100, 3);
  expect(vibrance(source, 100)).toEqual(image(166, 84, 84, 1, 229, 21, 21, 2, 154, 125, 96, 3));
});

it('counts every pixel by RGB and Rec. 709 luminance', () => {
  const bins = histogram(image(255, 0, 0, 0, 0, 255, 0, 127, 0, 0, 255, 255, 0, 14, 76, 5));
  for (const channel of Object.values(bins)) {
    expect(channel).toHaveLength(256);
    expect(channel.reduce((sum, count) => sum + count)).toBe(4);
  }
  expect(bins.r[0]).toBe(3);
  expect(bins.g[14]).toBe(1);
  expect(bins.b[76]).toBe(1);
  for (const value of [54, 182, 18, 16]) expect(bins.luminance[value]).toBe(1);
});

it('finds the ends of a 50–200 ramp and leaves constant channels alone', () => {
  const source = image(...Array.from({ length: 151 }, (_, i) => [50 + i, 100, 160 - i, 7]).flat());
  const settings = autoLevels(source);
  expect(settings.r).toEqual({ ...neutral, inBlack: 50, inWhite: 200 });
  expect(settings.g).toEqual(neutral);
  expect(settings.b).toEqual({ ...neutral, inBlack: 10, inWhite: 160 });
  expect(levels(source, settings).data.slice(0, 4)).toEqual(image(0, 100, 255, 7).data);
  expect(autoLevels(source, 0.1).r).toEqual({ ...neutral, inBlack: 65, inWhite: 185 });
});

it('leaves the picture unchanged when a curve has no points', () => {
  const image = { width: 2, height: 1, data: new Uint8ClampedArray([10, 20, 30, 255, 200, 100, 50, 128]) };
  expect(Array.from(curves(image, []).data)).toEqual(Array.from(image.data));
});
