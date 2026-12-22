import { expect, it } from 'vitest';
import { blend, premultiply, unpremultiply, type BlendMode } from './index';

function single(r: number, g: number, b: number, a = 255) {
  return { width: 1, height: 1, data: new Uint8ClampedArray([r, g, b, a]) };
}

function solid(width: number, height: number, pixel: readonly [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(pixel, i);
  return { width, height, data };
}

function channel(backdrop: number, source: number, mode: BlendMode) {
  return blend(single(backdrop, backdrop, backdrop), single(source, source, source), mode).data[0];
}

it('premultiplies and unpremultiplies opaque, semi-transparent and transparent pixels without mutating input', () => {
  const opaque = { width: 2, height: 1, data: new Uint8ClampedArray([0, 128, 255, 255, 17, 99, 240, 255]) };
  const original = opaque.data.slice();
  const premultipliedOpaque = premultiply(opaque);
  expect(premultipliedOpaque.data).not.toBe(opaque.data);
  expect(premultipliedOpaque.data).toEqual(original);
  expect(unpremultiply(premultipliedOpaque).data).toEqual(original);

  const straight = single(200, 100, 50, 128);
  const premultiplied = premultiply(straight);
  expect(Array.from(premultiplied.data)).toEqual([100, 50, 25, 128]);
  expect(Array.from(straight.data)).toEqual([200, 100, 50, 128]);
  const roundTripped = unpremultiply(premultiplied);
  for (let i = 0; i < 3; i++) expect(Math.abs(roundTripped.data[i]! - straight.data[i]!)).toBeLessThanOrEqual(1);
  expect(roundTripped.data[3]).toBe(128);

  expect(Array.from(premultiply(single(200, 100, 50, 0)).data)).toEqual([0, 0, 0, 0]);
  expect(Array.from(unpremultiply(single(200, 100, 50, 0)).data)).toEqual([0, 0, 0, 0]);
});

it('copies backdrop at opacity 0 and outputs opacity-scaled source over a transparent backdrop', () => {
  const backdrop = single(80, 120, 160, 200);
  const source = single(200, 100, 50, 200);
  const backdropCopy = backdrop.data.slice();
  const sourceCopy = source.data.slice();

  const zero = blend(backdrop, source, 'multiply', { opacity: 0 });
  expect(zero.data).not.toBe(backdrop.data);
  expect(zero.data).toEqual(backdropCopy);
  expect(backdrop.data).toEqual(backdropCopy);
  expect(source.data).toEqual(sourceCopy);

  expect(Array.from(blend(single(0, 0, 0, 0), source, 'multiply', { opacity: 0.5 }).data)).toEqual([100, 50, 25, 100]);
  expect(Array.from(blend(backdrop, single(0, 0, 0, 0), 'screen').data)).toEqual(Array.from(backdropCopy));
});

it('composites semi-transparent premultiplied pixels with Porter-Duff Source-Over', () => {
  const backdrop = single(51, 0, 0, 102);
  const source = single(0, 102, 0, 102);
  expect(Array.from(blend(backdrop, source, 'normal', { opacity: 0.5 }).data)).toEqual([41, 51, 0, 133]);
  expect(Array.from(backdrop.data)).toEqual([51, 0, 0, 102]);
  expect(Array.from(source.data)).toEqual([0, 102, 0, 102]);
});

it('matches exact known values for all separable Normal, Darken and Lighten blend modes', () => {
  const cases: readonly [BlendMode, number, number, number][] = [
    ['normal', 102, 153, 153],
    ['darken', 102, 153, 102],
    ['multiply', 102, 153, 61],
    ['colour-burn', 102, 153, 0],
    ['colour-burn', 204, 102, 128],
    ['colour-burn', 255, 0, 255],
    ['colour-burn', 102, 0, 0],
    ['linear-burn', 204, 102, 51],
    ['linear-burn', 102, 102, 0],
    ['lighten', 102, 153, 153],
    ['screen', 102, 153, 194],
    ['colour-dodge', 102, 153, 255],
    ['colour-dodge', 51, 153, 128],
    ['colour-dodge', 0, 255, 0],
    ['colour-dodge', 102, 255, 255],
    ['linear-dodge', 102, 153, 255],
    ['linear-dodge', 51, 102, 153],
  ];
  for (const [mode, backdrop, source, expected] of cases) {
    expect(channel(backdrop, source, mode)).toBe(expected);
  }
});

it('picks the whole RGB triple by luminance for darker-colour and lighter-colour and keeps backdrop on ties', () => {
  const backdrop = single(204, 153, 102, 255);
  const source = single(0, 102, 204, 255);
  expect(Array.from(blend(backdrop, source, 'darker-colour').data)).toEqual([0, 102, 204, 255]);
  expect(Array.from(blend(backdrop, source, 'lighter-colour').data)).toEqual([204, 153, 102, 255]);

  // 0.30 * 55 === 0.11 * 150 === 16.5 (equal luminance tie keeps backdrop).
  const tieBackdrop = single(55, 0, 0, 255);
  const tieSource = single(0, 0, 150, 255);
  expect(Array.from(blend(tieBackdrop, tieSource, 'darker-colour').data)).toEqual([55, 0, 0, 255]);
  expect(Array.from(blend(tieBackdrop, tieSource, 'lighter-colour').data)).toEqual([55, 0, 0, 255]);
});

it('dissolves deterministically per seed into pure backdrop or opaque unpremultiplied source', () => {
  const backdrop = solid(32, 32, [10, 20, 30, 128]);
  const source = solid(32, 32, [100, 50, 25, 255]);
  const first = blend(backdrop, source, 'dissolve', { opacity: 0.5, seed: 7 });
  expect(first.data).toEqual(blend(backdrop, source, 'dissolve', { opacity: 0.5, seed: 7 }).data);
  expect(first.data).not.toEqual(blend(backdrop, source, 'dissolve', { opacity: 0.5, seed: 8 }).data);

  const checkDissolve = (result: Uint8ClampedArray, expectedSource: number[], expectedBackdrop: number[]) => {
    let sourceCount = 0;
    for (let i = 0; i < result.length; i += 4) {
      const pixel = Array.from(result.subarray(i, i + 4));
      if (pixel[0] === expectedSource[0]) {
        expect(pixel).toEqual(expectedSource);
        sourceCount++;
      } else {
        expect(pixel).toEqual(expectedBackdrop);
      }
    }
    const fraction = sourceCount / (32 * 32);
    expect(fraction).toBeGreaterThan(0.4);
    expect(fraction).toBeLessThan(0.6);
  };

  checkDissolve(first.data, [100, 50, 25, 255], [10, 20, 30, 128]);
  const semi = blend(solid(32, 32, [10, 20, 30, 255]), solid(32, 32, [100, 50, 25, 128]), 'dissolve', { seed: 3 });
  checkDissolve(semi.data, [199, 100, 50, 255], [10, 20, 30, 255]);
});
