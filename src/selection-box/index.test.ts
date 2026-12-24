import { expect, it } from 'vitest';
import { ellipse, rectangle } from '../selection';
import { boxMask, moveSelection, selectionBox } from './index';

const picture = { width: 8, height: 6 };
const requested = { x: 7, y: -2, width: 3, height: 4 };
const fitted = { x: 5, y: 0, width: 3, height: 4 };

it('moves a box inside the picture without changing the request', () => {
  expect(selectionBox(picture, requested)).toEqual(fitted);
  expect(requested).toEqual({ x: 7, y: -2, width: 3, height: 4 });
});

it('limits the size before finding the last possible origin', () => {
  expect(selectionBox(picture, { x: 4, y: 9, width: 12, height: 0 }))
    .toEqual({ x: 0, y: 5, width: 8, height: 1 });
});

it('keeps all 12 full pixels of the fitted rectangle', () => {
  const mask = boxMask(picture, requested, 'rectangle');
  expect(mask).toEqual(rectangle(8, 6, fitted));
  expect(mask.values.filter(value => value === 255)).toHaveLength(12);
});

it('preserves the antialiased coverage of the fitted ellipse', () => {
  expect(boxMask(picture, requested, 'ellipse')).toEqual(ellipse(8, 6, fitted));
});

it('stops at the right edge with the gap and both soft pixels intact', () => {
  const mask = { width: 5, height: 1, values: new Uint8ClampedArray([0, 1, 0, 128, 0]) };
  const moved = moveSelection(mask, { x: 9, y: 0 });
  expect([...moved.values]).toEqual([0, 0, 1, 0, 128]);
});

it('moves rows up and left without wrapping, losing coverage or changing the source', () => {
  const original = [
    0, 0, 0, 0, 0,
    0, 0, 0, 0, 0,
    0, 0, 1, 0, 255,
    0, 0, 0, 64, 2,
  ];
  const mask = { width: 5, height: 4, values: new Uint8ClampedArray(original) };
  const moved = moveSelection(mask, { x: -9, y: -1 });
  expect(moved).toEqual({
    width: 5, height: 4,
    values: new Uint8ClampedArray([
      0, 0, 0, 0, 0,
      1, 0, 255, 0, 0,
      0, 64, 2, 0, 0,
      0, 0, 0, 0, 0,
    ]),
  });
  expect(moved.values.buffer).not.toBe(mask.values.buffer);
  expect([...mask.values]).toEqual(original);
});

it('returns independent bytes when the selection is already at the bottom edge', () => {
  const mask = rectangle(4, 3, { x: 1, y: 2, width: 2, height: 1 });
  const moved = moveSelection(mask, { x: 0, y: 1 });
  expect(moved).toEqual(mask);
  expect(moved.values.buffer).not.toBe(mask.values.buffer);
});

it('returns an independent empty mask when nothing is selected', () => {
  const mask = { width: 3, height: 2, values: new Uint8ClampedArray(6) };
  const moved = moveSelection(mask, { x: 1, y: -1 });
  expect(moved).toEqual(mask);
  expect(moved.values.buffer).not.toBe(mask.values.buffer);
});
