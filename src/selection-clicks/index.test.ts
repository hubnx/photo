import { expect, it } from 'vitest';
import {
  acceptSelection, editClicks, emptyClicks, selectionRequest, type Click, type Clicks, type Result,
} from './index';

const first: Click = { x: 2, y: 1, mode: 'include' };
const exclusion: Click = { x: 0, y: 3, mode: 'exclude' };
const second: Click = { x: 5, y: 4, mode: 'include' };
const result: Result = {
  mask: { width: 6, height: 5, values: new Uint8ClampedArray(30).fill(255, 8, 9) },
  confidence: 0.75,
};

function change(state: Clicks, edit: Parameters<typeof editClicks>[1]): Clicks {
  const before = structuredClone(state);
  const next = editClicks(state, edit);
  expect(state).toStrictEqual(before);
  expect(next.points).not.toBe(state.points);
  expect(next.result).toBeNull();
  return next;
}

it('starts each picture empty and ignores exclusions, Back, Clear and replies until an include', () => {
  const empty = emptyClicks();
  expect(empty).toStrictEqual({ points: [], result: null });
  expect(emptyClicks().points).not.toBe(empty.points);
  expect(editClicks(empty, 'back')).toBe(empty);
  expect(editClicks(empty, 'clear')).toBe(empty);
  expect(acceptSelection(empty, empty.points, result)).toBe(empty);
  const ignored = editClicks(empty, exclusion);
  expect(ignored).toBe(empty);
  expect(selectionRequest(ignored)).toBeNull();
});

it('sends fresh arrays of plain picture coordinates in click order within each mode', () => {
  const start = change(emptyClicks(), first);
  expect(selectionRequest(start)).toStrictEqual({ include: [{ x: 2, y: 1 }], exclude: [] });
  const state = change(change(start, exclusion), second);
  const request = selectionRequest(state);
  expect(request).toStrictEqual({
    include: [{ x: 2, y: 1 }, { x: 5, y: 4 }],
    exclude: [{ x: 0, y: 3 }],
  });
  const again = selectionRequest(state);
  expect(again?.include).not.toBe(request?.include);
  expect(again?.exclude).not.toBe(request?.exclude);
  expect(state.points).toStrictEqual([first, exclusion, second]);
});

it('moves a replacement to the end so Back removes it and clears any orphan exclusions', () => {
  const start = change(emptyClicks(), first);
  const state = change(change(start, exclusion), second);
  const replacement: Click = { ...first, mode: 'exclude' };
  const replaced = change(state, replacement);
  expect(replaced.points).toStrictEqual([exclusion, second, replacement]);
  const back = change(replaced, 'back');
  expect(back.points).toStrictEqual([exclusion, second]);
  expect(editClicks(back, { ...second, mode: 'exclude' })).toBe(back);
  expect(change(back, 'back')).toStrictEqual(emptyClicks());
});

it('keeps a matching mask for duplicate marks and drops it when an exclusion becomes an include', () => {
  const state = change(change(emptyClicks(), first), exclusion);
  const before = structuredClone(result);
  const accepted = acceptSelection(state, state.points, result);
  expect(state.result).toBeNull();
  expect(accepted.points).toBe(state.points);
  expect(accepted.result).toBe(result);
  expect(editClicks(accepted, { ...first })).toBe(accepted);
  expect(editClicks(accepted, { ...exclusion })).toBe(accepted);
  expect(editClicks(accepted, { ...first, mode: 'exclude' })).toBe(accepted);
  const replacement: Click = { ...exclusion, mode: 'include' };
  expect(change(accepted, replacement).points).toStrictEqual([first, replacement]);
  expect(result).toStrictEqual(before);
});

it('rejects an earlier reply after a click, Back, Clear and an identical new selection', () => {
  const state = change(emptyClicks(), first);
  const sent = state.points;
  expect(acceptSelection(state, [...sent], result)).toBe(state);
  const added = change(acceptSelection(state, sent, result), second);
  expect(acceptSelection(added, sent, result)).toBe(added);
  const back = change(acceptSelection(added, added.points, result), 'back');
  expect(back.points).toStrictEqual(sent);
  expect(acceptSelection(back, sent, result)).toBe(back);
  const cleared = change(acceptSelection(back, back.points, result), 'clear');
  expect(cleared).toStrictEqual(emptyClicks());
  expect(acceptSelection(cleared, sent, result)).toBe(cleared);
  const reselected = change(cleared, first);
  expect(reselected.points).toStrictEqual(sent);
  expect(acceptSelection(reselected, sent, result)).toBe(reselected);
});
