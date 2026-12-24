import { expect, it } from 'vitest';
import { editLayer, emptyStack, insertLayer, type Row, type Stack } from './index';

function makeRow(id: string, overrides: Partial<Row> = {}): Row {
  return {
    id,
    name: id.toUpperCase(),
    visible: true,
    locked: false,
    opacity: 1,
    ...overrides,
  };
}

function ids(stack: Stack): string[] {
  return stack.rows.map((row) => row.id);
}

it('inserts front-first above the selection and moves by final index while preserving selection by id', () => {
  expect(emptyStack).toEqual({ rows: [], selected: null });

  const s1 = insertLayer(emptyStack, makeRow('a'));
  const s2 = insertLayer(s1, makeRow('b'));
  const s3 = insertLayer(s2, makeRow('c'));
  expect(ids(s3)).toEqual(['c', 'b', 'a']);
  expect(s3.selected).toBe('c');

  const selectedB = editLayer(s3, 'b', 'select');
  expect(selectedB.selected).toBe('b');
  expect(selectedB.rows).toBe(s3.rows);
  expect(editLayer(selectedB, 'b', 'select')).toBe(selectedB);

  const withD = insertLayer(selectedB, makeRow('d'));
  expect(ids(withD)).toEqual(['c', 'd', 'b', 'a']);
  expect(withD.selected).toBe('d');
  expect(withD.rows[0]).toBe(s3.rows[0]);
  expect(withD.rows[2]).toBe(s3.rows[1]);
  expect(withD.rows[3]).toBe(s3.rows[2]);

  const toBack = editLayer(withD, 'd', { index: 3 });
  expect(ids(toBack)).toEqual(['c', 'b', 'a', 'd']);
  expect(toBack.selected).toBe('d');
  expect(toBack.rows[3]).toBe(withD.rows[1]);
  expect(editLayer(toBack, 'd', { index: 3 })).toBe(toBack);

  const toFront = editLayer(toBack, 'd', { index: 0 });
  expect(ids(toFront)).toEqual(['d', 'c', 'b', 'a']);
  expect(toFront.selected).toBe('d');
  expect(toFront.rows[0]).toBe(withD.rows[1]);

  // Moving another row keeps the current selection by id.
  const moveA = editLayer(toFront, 'a', { index: 1 });
  expect(ids(moveA)).toEqual(['d', 'a', 'c', 'b']);
  expect(moveA.selected).toBe('d');

  // Inserting when selection is null on a non-empty stack places the row at the front.
  const frontOnNull = insertLayer({ rows: s3.rows, selected: null }, makeRow('e'));
  expect(ids(frontOnNull)).toEqual(['e', 'c', 'b', 'a']);
  expect(frontOnNull.selected).toBe('e');
});

it('lets locked rows be selected, hidden and unlocked, blocks forbidden edits, and keeps opacity independent of visibility', () => {
  let stack = insertLayer(emptyStack, makeRow('a'));
  stack = insertLayer(stack, makeRow('b', { locked: true }));
  stack = insertLayer(stack, makeRow('c'));
  expect(ids(stack)).toEqual(['c', 'b', 'a']);

  // Select a locked row and toggle its visibility both ways.
  const selected = editLayer(stack, 'b', 'select');
  expect(selected.selected).toBe('b');

  const hidden = editLayer(selected, 'b', 'visibility');
  expect(hidden.rows[1]).toEqual({ id: 'b', name: 'B', visible: false, locked: true, opacity: 1 });
  expect(hidden.rows[0]).toBe(selected.rows[0]);
  expect(hidden.rows[2]).toBe(selected.rows[2]);

  const shown = editLayer(hidden, 'b', 'visibility');
  expect(shown.rows[1]?.visible).toBe(true);
  expect(shown.rows[1]?.locked).toBe(true);

  // Forbidden operations on a locked row return the exact same state.
  expect(editLayer(shown, 'b', { index: 0 })).toBe(shown);
  expect(editLayer(shown, 'b', { opacity: 0.5 })).toBe(shown);
  expect(editLayer(shown, 'b', 'remove')).toBe(shown);

  // Other rows may still cross a locked row in either direction.
  const crossedDown = editLayer(shown, 'c', { index: 2 });
  expect(ids(crossedDown)).toEqual(['b', 'a', 'c']);
  expect(crossedDown.rows[0]).toBe(shown.rows[1]);
  const crossedUp = editLayer(crossedDown, 'c', { index: 0 });
  expect(ids(crossedUp)).toEqual(['c', 'b', 'a']);
  expect(crossedUp.rows[1]).toBe(shown.rows[1]);

  // Unlock, then set opacity to zero and verify visibility stays independent.
  const unlocked = editLayer(shown, 'b', 'lock');
  expect(unlocked.rows[1]?.locked).toBe(false);
  expect(unlocked.rows[1]?.visible).toBe(true);

  const zeroOpacity = editLayer(unlocked, 'b', { opacity: 0 });
  expect(zeroOpacity.rows[1]).toEqual({ id: 'b', name: 'B', visible: true, locked: false, opacity: 0 });
  expect(editLayer(zeroOpacity, 'b', { opacity: 0 })).toBe(zeroOpacity);

  const hiddenAtZero = editLayer(zeroOpacity, 'b', 'visibility');
  expect(hiddenAtZero.rows[1]).toEqual({ id: 'b', name: 'B', visible: false, locked: false, opacity: 0 });
});

it('updates selection on middle, last, sole and non-selected removals while preserving earlier snapshots and duplicate names', () => {
  const s1 = insertLayer(emptyStack, makeRow('id-1', { name: 'Copy' }));
  const s2 = insertLayer(s1, makeRow('id-2', { name: 'Copy' }));
  const s3 = insertLayer(s2, makeRow('id-3', { name: 'Top' }));
  const s4 = editLayer(s3, 'id-2', 'select');
  expect(ids(s4)).toEqual(['id-3', 'id-2', 'id-1']);

  // Remove selected front row: chooses the row now at index 0 (id-2).
  const afterFront = editLayer(s3, 'id-3', 'remove');
  expect(ids(afterFront)).toEqual(['id-2', 'id-1']);
  expect(afterFront.selected).toBe('id-2');

  // Remove selected middle row: chooses the row now in that slot (id-1).
  const afterMiddle = editLayer(s4, 'id-2', 'remove');
  expect(ids(afterMiddle)).toEqual(['id-3', 'id-1']);
  expect(afterMiddle.selected).toBe('id-1');
  expect(afterMiddle.rows[0]).toBe(s4.rows[0]);
  expect(afterMiddle.rows[1]).toBe(s4.rows[2]);

  // Remove selected last row: falls back to the preceding row (id-3).
  const afterLast = editLayer(afterMiddle, 'id-1', 'remove');
  expect(ids(afterLast)).toEqual(['id-3']);
  expect(afterLast.selected).toBe('id-3');
  expect(afterLast.rows[0]).toBe(afterMiddle.rows[0]);

  // Remove sole row: selection becomes null.
  const afterSole = editLayer(afterLast, 'id-3', 'remove');
  expect(afterSole).toEqual({ rows: [], selected: null });

  // Remove a different (non-selected) row: keeps current selection.
  const removeOther = editLayer(s4, 'id-1', 'remove');
  expect(ids(removeOther)).toEqual(['id-3', 'id-2']);
  expect(removeOther.selected).toBe('id-2');
  expect(removeOther.rows[0]).toBe(s4.rows[0]);
  expect(removeOther.rows[1]).toBe(s4.rows[1]);

  // Duplicate-name rows edit independently by id, and previous snapshots stay untouched.
  const frozenRows = s4.rows.map((row) => Object.freeze({ ...row }));
  const frozenStack: Stack = Object.freeze({ rows: Object.freeze(frozenRows), selected: s4.selected });
  const editedDuplicate = editLayer(editLayer(frozenStack, 'id-2', 'visibility'), 'id-1', 'lock');
  expect(editedDuplicate.rows[0]).toBe(frozenRows[0]);
  expect(editedDuplicate.rows[1]).toEqual({ id: 'id-2', name: 'Copy', visible: false, locked: false, opacity: 1 });
  expect(editedDuplicate.rows[2]).toEqual({ id: 'id-1', name: 'Copy', visible: true, locked: true, opacity: 1 });

  expect(ids(s4)).toEqual(['id-3', 'id-2', 'id-1']);
  expect(s4.selected).toBe('id-2');
  expect(s4.rows).toEqual([
    { id: 'id-3', name: 'Top', visible: true, locked: false, opacity: 1 },
    { id: 'id-2', name: 'Copy', visible: true, locked: false, opacity: 1 },
    { id: 'id-1', name: 'Copy', visible: true, locked: false, opacity: 1 },
  ]);
});
