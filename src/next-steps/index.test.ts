import { expect, it } from 'vitest';
import { nextSteps } from './index';

const selection = { x: 30, y: 20, width: 20, height: 10 };
const actions = [{ id: 'A', enabled: true }];
const options = {
  enabled: true,
  available: { x: 0, y: 0, width: 100, height: 80 },
  bar: { width: 40, height: 10 },
  gap: 2,
};

it.each([
  { side: 'below', anchor: selection, x: 20, y: 32 },
  { side: 'above', anchor: { x: 90, y: 70, width: 20, height: 10 }, x: 60, y: 58 },
  { side: 'right', anchor: { x: 0, y: 0, width: 20, height: 80 }, x: 22, y: 35 },
  { side: 'left', anchor: { x: 80, y: 0, width: 20, height: 80 }, x: 38, y: 35 },
])('places the bar $side when that is the first side with room', ({ side, anchor, x, y }) => {
  expect(nextSteps(anchor, actions, options)).toEqual({
    ids: ['A'], side, box: { x, y, ...options.bar },
  });
});

it('centers on just the visible part of a selection in an offset region', () => {
  const available = { x: 10, y: 5, width: 100, height: 80 };
  const clipped = { x: -10, y: 25, width: 70, height: 10 };
  expect(nextSteps(clipped, actions, { ...options, available })?.box).toEqual({
    x: 15, y: 37, ...options.bar,
  });
});

it('prefers right to left and slides vertically without reducing the gap', () => {
  const anchor = { x: 45, y: 60, width: 10, height: 10 };
  const bar = { width: 40, height: 60 };
  expect(nextSteps(anchor, actions, { ...options, bar })).toEqual({
    ids: ['A'], side: 'right', box: { x: 57, y: 20, ...bar },
  });
});

it('keeps fractional centering and accepts an exact fit with zero gap', () => {
  const anchor = { x: 30, y: 60, width: 21, height: 10 };
  expect(nextSteps(anchor, actions, { ...options, gap: 0 })).toEqual({
    ids: ['A'], side: 'below', box: { x: 20.5, y: 70, ...options.bar },
  });
});

it.each([
  {
    side: 'below', available: { ...options.available, x: 10.3 },
    bar: { width: 100, height: 10 }, x: 10.3, y: 32,
  },
  {
    side: 'right', available: { ...options.available, y: 10.3 },
    bar: { width: 40, height: 80 }, x: 52, y: 10.3,
  },
])('accepts an exact fit $side in a region with a fractional origin', ({ side, available, bar, x, y }) => {
  expect(nextSteps(selection, actions, { ...options, available, bar })).toEqual({
    ids: ['A'], side, box: { x, y, ...bar },
  });
});

it('requires a positive visible area and room for the whole bar', () => {
  expect(nextSteps({ ...selection, x: 100 }, actions, options)).toBeNull();
  expect(nextSteps({ ...selection, y: -20 }, actions, options)).toBeNull();
  expect(nextSteps(options.available, actions, options)).toBeNull();
  expect(nextSteps(selection, actions, { ...options, bar: { width: 101, height: 10 } })).toBeNull();
});

it('requires the switch, a live selection and an enabled action', () => {
  expect(nextSteps(selection, actions, { ...options, enabled: false })).toBeNull();
  expect(nextSteps(null, actions, options)).toBeNull();
  expect(nextSteps(selection, [{ id: 'A', enabled: false }], options)).toBeNull();
  expect(nextSteps(selection, [], options)).toBeNull();
});

it('takes the first three enabled actions in priority order and leaves inputs unchanged', () => {
  const ordered = ['A', 'B', 'C', 'D', 'E'].map(id => ({ id, enabled: id !== 'B' }));
  const before = structuredClone({ selection, ordered, options });
  expect(nextSteps(selection, ordered, options)?.ids).toEqual(['A', 'C', 'D']);
  expect({ selection, ordered, options }).toEqual(before);
});
