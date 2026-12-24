import { expect, it } from 'vitest';
import { alignBoxes, distributeBoxes } from './index';

const boxes = [
  { x: 10, y: 0, width: 20, height: 10 },
  { x: 50, y: 30, width: 10, height: 10 },
  { x: 0, y: 5, width: 40, height: 20 },
];

it.each([
  ['left', 'x', [0, 0, 0]],
  ['right', 'x', [40, 50, 20]],
  ['centre', 'x', [20, 25, 10]],
  ['top', 'y', [0, 0, 0]],
  ['bottom', 'y', [30, 30, 20]],
  ['middle', 'y', [15, 15, 10]],
] as const)('aligns %s within the union, changing only %s', (edge, coordinate, values) => {
  expect(alignBoxes(boxes, edge)).toEqual(
    boxes.map((box, i) => ({ ...box, [coordinate]: values[i] })),
  );
});

it('aligns to an explicit target', () => {
  const target = { x: 0, y: 0, width: 100, height: 50 };
  expect(alignBoxes(boxes, 'right', target).map(box => box.x)).toEqual([80, 90, 60]);
  expect(alignBoxes(boxes, 'centre', target).map(box => box.x)).toEqual([40, 45, 30]);
});

it('rounds half-pixel alignment offsets down, even for a smaller target', () => {
  const box = { x: 0, y: 0, width: 10, height: 10 };
  const target = { x: 10, y: 20, width: 15, height: 9 };
  expect(alignBoxes([box], 'centre', target)).toEqual([{ ...box, x: 12 }]);
  expect(alignBoxes([box], 'middle', target)).toEqual([{ ...box, y: 19 }]);
});

it('accepts an empty list', () => {
  expect(alignBoxes([], 'left')).toEqual([]);
  expect(distributeBoxes([], 'horizontal', 'gaps')).toEqual([]);
});

const square = { x: 0, y: 0, width: 10, height: 10 };

it('distributes horizontal gaps in spatial order and returns boxes in input order', () => {
  const b = { ...square, x: 15, width: 20 };
  const c = { ...square, x: 90 };
  expect(distributeBoxes([c, square, b], 'horizontal', 'gaps')).toEqual([c, square, { ...b, x: 40 }]);
});

it('rounds positions without accumulating gap rounding errors', () => {
  const row = [0, 12, 25, 55].map(x => ({ ...square, x }));
  expect(distributeBoxes(row, 'horizontal', 'gaps').map(box => box.x)).toEqual([0, 18, 37, 55]);
});

it('places the wider box halfway between the outer centres', () => {
  const b = { ...square, x: 20, width: 30 };
  const c = { ...square, x: 100 };
  expect(distributeBoxes([square, b, c], 'horizontal', 'centres')).toEqual([square, { ...b, x: 40 }, c]);
});

it('distributes vertical gaps without moving boxes horizontally', () => {
  const column = [0, 12, 60].map(y => ({ ...square, x: 5, y }));
  expect(distributeBoxes(column, 'vertical', 'gaps')).toEqual(
    [0, 30, 60].map(y => ({ ...square, x: 5, y })),
  );
});

it('keeps tied starts in input order and rounds the distributed start to the nearest pixel', () => {
  const b = { ...square, height: 20 };
  const c = { ...square, y: 61, height: 30 };
  expect(distributeBoxes([square, b, c], 'vertical', 'centres')).toEqual([square, { ...b, y: 31 }, c]);
});

it('leaves inputs untouched and returns fresh boxes, including fixed endpoints and pairs', () => {
  const input = Object.freeze(boxes.map(box => Object.freeze({ ...box })));
  const pair = input.slice(0, 2);
  const copies = distributeBoxes(pair, 'vertical', 'centres');
  expect(copies).toEqual(pair);
  for (const result of [copies, alignBoxes(input, 'left'), distributeBoxes(input, 'horizontal', 'gaps')]) {
    for (const box of result) expect(input).not.toContain(box);
  }
});
