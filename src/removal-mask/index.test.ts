import { expect, it } from 'vitest';
import { emptyRemovalMask, markRemoval, removalTarget } from './index';

it('clips a corner tap and returns the full mask with tight bounds', () => {
  const blank = emptyRemovalMask(5, 3);
  const marked = markRemoval(blank, [{ x: 0, y: 0 }], { size: 2, mode: 'add' });
  expect(blank.values).toEqual(new Uint8ClampedArray(15));
  expect([...marked.values]).toEqual([
    255, 255, 0, 0, 0,
    255,   0, 0, 0, 0,
      0,   0, 0, 0, 0,
  ]);

  const target = removalTarget(marked);
  expect(target?.brushed).toBe(marked);
  expect(target?.brushed).toMatchObject({ width: 5, height: 3 });
  expect(target?.area).toEqual({ x: 0, y: 0, width: 2, height: 2 });
});

it('fills a row without gaps and preserves earlier masks through partial and full erasure', () => {
  const row = [{ x: 0, y: 1 }, { x: 4, y: 1 }];
  const marked = markRemoval(emptyRemovalMask(5, 3), row, { size: 1, mode: 'add' });
  const erase = { size: 1, mode: 'erase' } as const;
  const split = markRemoval(marked, [{ x: 2, y: 1 }], erase);
  const cleared = markRemoval(split, row, erase);

  expect([...marked.values]).toEqual([
      0,   0,   0,   0,   0,
    255, 255, 255, 255, 255,
      0,   0,   0,   0,   0,
  ]);
  expect([...split.values]).toEqual([
      0,   0, 0,   0,   0,
    255, 255, 0, 255, 255,
      0,   0, 0,   0,   0,
  ]);
  expect(removalTarget(split)?.area).toEqual({ x: 0, y: 1, width: 5, height: 1 });
  expect(removalTarget(cleared)).toBeNull();
});

it('leaves a blank mask empty for an empty or entirely outside stroke', () => {
  const blank = emptyRemovalMask(5, 3);
  const add = { size: 2, mode: 'add' } as const;
  expect(removalTarget(markRemoval(blank, [], add))).toBeNull();
  const outside = [{ x: -3, y: 0 }, { x: -3, y: 2 }];
  expect(removalTarget(markRemoval(blank, outside, add))).toBeNull();
});

it('keeps overlapping marks binary and includes the final dab regardless of pressure', () => {
  const add = { size: 2, mode: 'add' } as const;
  const first = markRemoval(emptyRemovalMask(5, 3), [{ x: 1, y: 0 }], add);
  const points = [{ x: 0, y: 1, pressure: 0 }, { x: 2, y: 1, pressure: 0 }];
  const overlap = markRemoval(first, points, add);
  // Only the tail at x = 2 reaches the pixel at x = 3.
  expect([...overlap.values]).toEqual([
    255, 255, 255,   0, 0,
    255, 255, 255, 255, 0,
    255,   0, 255,   0, 0,
  ]);
  expect(overlap.values.every(value => value === 0 || value === 255)).toBe(true);
});
