import type { Mask } from '@hubnx/picture-models';
import { expect, it } from 'vitest';
import type { Pixels } from '../adjust';
import { burn, dodge, redEye, sponge } from './index';

function strip(...bytes: number[]): Pixels {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

function maskOf(...values: number[]): Mask {
  return { width: values.length, height: 1, values: new Uint8ClampedArray(values) };
}

function pixelAt(image: Pixels, x: number, y = 0) {
  const index = (y * image.width + x) * 4;
  return Array.from(image.data.slice(index, index + 4));
}

it('returns fresh byte-identical copies for a zero mask or zero strength without mutating inputs', () => {
  const source = strip(20, 60, 200, 17, 180, 100, 100, 255);
  const originalData = source.data.slice();
  const emptyMask = maskOf(0, 0);
  const fullMask = maskOf(255, 255);
  const originalMask = fullMask.values.slice();

  for (const result of [
    dodge(source, emptyMask, { range: 'midtones', exposure: 1 }),
    burn(source, emptyMask, { range: 'midtones', exposure: 1 }),
    sponge(source, emptyMask, { mode: 'saturate', flow: 1 }),
    dodge(source, fullMask, { range: 'shadows', exposure: 0 }),
    burn(source, fullMask, { range: 'highlights', exposure: 0 }),
    sponge(source, fullMask, { mode: 'desaturate', flow: 0 }),
  ]) {
    expect(result.data).not.toBe(source.data);
    expect(result.data).toEqual(originalData);
  }
  expect(source.data).toEqual(originalData);
  expect(fullMask.values).toEqual(originalMask);
});

it('dodges shadows noticeably while leaving highlights untouched and preserving alpha', () => {
  const source = strip(20, 20, 20, 17, 200, 200, 200, 17);
  const result = dodge(source, maskOf(255, 255), { range: 'shadows', exposure: 0.5 });

  const lifted = pixelAt(result, 0);
  expect(lifted[0]!).toBeGreaterThan(100);
  expect(lifted).toEqual([lifted[0], lifted[0], lifted[0], 17]);
  expect(pixelAt(result, 1)).toEqual([200, 200, 200, 17]);
});

it('burns highlights while leaving shadows untouched and preserving alpha', () => {
  const source = strip(220, 220, 220, 42, 50, 50, 50, 42);
  const result = burn(source, maskOf(255, 255), { range: 'highlights', exposure: 0.5 });

  const darkened = pixelAt(result, 0);
  expect(darkened[0]!).toBeLessThan(150);
  expect(darkened).toEqual([darkened[0], darkened[0], darkened[0], 42]);
  expect(pixelAt(result, 1)).toEqual([50, 50, 50, 42]);
});

it('weights midtones strongly around 128 while leaving pure black and pure white unchanged', () => {
  const source = strip(0, 0, 0, 255, 20, 20, 20, 255, 128, 128, 128, 255, 235, 235, 235, 255, 255, 255, 255, 255);
  const fullMask = maskOf(255, 255, 255, 255, 255);

  const dodged = dodge(source, fullMask, { range: 'midtones', exposure: 1 });
  expect(pixelAt(dodged, 0)).toEqual([0, 0, 0, 255]);
  expect(pixelAt(dodged, 4)).toEqual([255, 255, 255, 255]);
  const dodgeMidDelta = dodged.data[8]! - 128;
  const dodgeDarkDelta = dodged.data[4]! - 20;
  const dodgeLightDelta = dodged.data[12]! - 235;
  expect(dodgeMidDelta).toBeGreaterThan(dodgeDarkDelta);
  expect(dodgeMidDelta).toBeGreaterThan(dodgeLightDelta);

  const burned = burn(source, fullMask, { range: 'midtones', exposure: 1 });
  expect(pixelAt(burned, 0)).toEqual([0, 0, 0, 255]);
  expect(pixelAt(burned, 4)).toEqual([255, 255, 255, 255]);
  const burnMidDelta = 128 - burned.data[8]!;
  const burnDarkDelta = 20 - burned.data[4]!;
  const burnLightDelta = 235 - burned.data[12]!;
  expect(burnMidDelta).toBeGreaterThan(burnDarkDelta);
  expect(burnMidDelta).toBeGreaterThan(burnLightDelta);
});

it('scales dodge and burn linearly with partial mask coverage', () => {
  const source = strip(80, 80, 80, 255, 80, 80, 80, 255);
  const mask = maskOf(128, 255);

  const dodged = dodge(source, mask, { range: 'midtones', exposure: 0.8 });
  expect(Math.abs((dodged.data[0]! - 80) - (dodged.data[4]! - 80) / 2)).toBeLessThanOrEqual(2);

  const burned = burn(source, mask, { range: 'midtones', exposure: 0.8 });
  expect(Math.abs((80 - burned.data[0]!) - (80 - burned.data[4]!) / 2)).toBeLessThanOrEqual(2);
});

it('desaturates to neutral grey and saturates muted colors via sponge while preserving alpha', () => {
  const vividRed = strip(240, 0, 0, 19);
  expect(sponge(vividRed, maskOf(255), { mode: 'desaturate', flow: 1 }))
    .toEqual(strip(120, 120, 120, 19));

  const mutedRed = strip(180, 100, 100, 19);
  const saturated = sponge(mutedRed, maskOf(255), { mode: 'saturate', flow: 1 });
  expect(Math.abs(saturated.data[0]! - 255)).toBeLessThanOrEqual(1);
  expect(Math.abs(saturated.data[1]! - 25)).toBeLessThanOrEqual(1);
  expect(Math.abs(saturated.data[2]! - 25)).toBeLessThanOrEqual(1);
  expect(saturated.data[3]).toBe(19);
  expect(sponge(strip(128, 128, 128, 19), maskOf(255), { mode: 'saturate', flow: 1 }))
    .toEqual(strip(128, 128, 128, 19));
});

it('darkens and neutralizes red-eye inside the circle while sparing skin tones and outside pixels', () => {
  const width = 10, height = 10;
  const data = new Uint8ClampedArray(width * height * 4);
  const setPixel = (x: number, y: number, ...rgba: number[]) => data.set(rgba, (y * width + x) * 4);
  setPixel(5, 5, 220, 40, 40, 255);
  setPixel(4, 5, 200, 150, 130, 255);
  setPixel(0, 0, 220, 40, 40, 255);

  const source: Pixels = { width, height, data };
  const original = data.slice();
  const result = redEye(source, { center: { x: 5, y: 5 }, radius: 3 });

  expect(result.data).not.toBe(source.data);
  expect(source.data).toEqual(original);
  const pupil = pixelAt(result, 5, 5);
  expect(pupil[0]!).toBeLessThan(60);
  expect(Math.abs(pupil[0]! - pupil[1]!)).toBeLessThanOrEqual(2);
  expect(Math.abs(pupil[1]! - pupil[2]!)).toBeLessThanOrEqual(2);
  expect(pupil[3]).toBe(255);

  expect(pixelAt(result, 4, 5)).toEqual([200, 150, 130, 255]);
  expect(pixelAt(result, 0, 0)).toEqual([220, 40, 40, 255]);
});
