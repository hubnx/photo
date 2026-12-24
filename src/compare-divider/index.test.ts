import { expect, it } from 'vitest';
import { compareImages, dividerFraction } from './index';

it('clamps the pointer to the displayed picture edges', () => {
  const picture = { x: 20, width: 200 };
  const fractions = [0, 20, 70, 220, 250].map(x => dividerFraction(x, picture));
  expect(fractions).toEqual([0, 0, 0.25, 1, 1]);
});

it('keeps the same fraction when the display moves or resizes', () => {
  expect(dividerFraction(30, { x: -20, width: 200 })).toBe(0.25);
  expect(dividerFraction(120, { x: 20, width: 400 })).toBe(0.25);
});

const before = {
  width: 3,
  height: 2,
  data: new Uint8ClampedArray([
    1, 21, 31, 255,  2, 22, 32, 0,    3, 23, 33, 64,
    4, 24, 34, 128,  5, 25, 35, 255,  6, 26, 36, 80,
  ]),
};
const after = {
  width: 3,
  height: 2,
  data: new Uint8ClampedArray([
    11, 41, 51, 64,  12, 42, 52, 255,  13, 43, 53, 0,
    14, 44, 54, 0,   15, 45, 55, 128,  16, 46, 56, 96,
  ]),
};

it('rounds half of three columns up on each row and preserves RGBA, including hidden RGB', () => {
  expect(compareImages(before, after, 0.5)).toEqual({
    width: 3,
    height: 2,
    data: new Uint8ClampedArray([
      1, 21, 31, 255,  2, 22, 32, 0,    13, 43, 53, 0,
      4, 24, 34, 128,  5, 25, 35, 255,  16, 46, 56, 96,
    ]),
  });
});

it('switches a single column from after to before at halfway', () => {
  const left = { width: 1, height: 1, data: before.data.subarray(0, 4) };
  const right = { width: 1, height: 1, data: after.data.subarray(0, 4) };
  expect(compareImages(left, right, 0.49)).toEqual(right);
  expect(compareImages(left, right, 0.5)).toEqual(left);
});

it('shows all of after at zero and all of before at one', () => {
  expect(compareImages(before, after, 0)).toEqual(after);
  expect(compareImages(before, after, 1)).toEqual(before);
});

it.each([0, 0.5, 1])('leaves both sources independent of the result at %s', fraction => {
  const originalBefore = before.data.slice();
  const originalAfter = after.data.slice();
  compareImages(before, after, fraction).data.fill(0);
  expect(before.data).toEqual(originalBefore);
  expect(after.data).toEqual(originalAfter);
});
