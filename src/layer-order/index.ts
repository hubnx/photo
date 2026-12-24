export type Row = {
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  opacity: number;
};

export type Stack = {
  rows: readonly Row[];
  selected: string | null;
};

export type LayerEdit =
  | 'select'
  | 'visibility'
  | 'lock'
  | 'remove'
  | { opacity: number }
  | { index: number };

/** Front-first empty stack with no selection. */
export const emptyStack: Stack = Object.freeze({
  rows: Object.freeze([]),
  selected: null,
});

/** Inserts a layer immediately above the selected row, or at the front when none is selected. */
export function insertLayer(stack: Stack, row: Row): Stack {
  const selectedIndex =
    stack.selected === null
      ? -1
      : stack.rows.findIndex((candidate) => candidate.id === stack.selected);
  const insertAt = selectedIndex === -1 ? 0 : selectedIndex;
  return {
    rows: stack.rows.toSpliced(insertAt, 0, row),
    selected: row.id,
  };
}

/** Applies one immutable edit to an existing layer row, returning stack unchanged if blocked or redundant. */
export function editLayer(stack: Stack, id: string, edit: LayerEdit): Stack {
  const currentIndex = stack.rows.findIndex((candidate) => candidate.id === id);
  const row = stack.rows[currentIndex];
  if (!row) return stack;

  if (edit === 'select') {
    return stack.selected === id ? stack : { rows: stack.rows, selected: id };
  }

  if (edit === 'visibility') {
    return {
      rows: stack.rows.with(currentIndex, { ...row, visible: !row.visible }),
      selected: stack.selected,
    };
  }

  if (edit === 'lock') {
    return {
      rows: stack.rows.with(currentIndex, { ...row, locked: !row.locked }),
      selected: stack.selected,
    };
  }

  if (row.locked) return stack;

  if (edit === 'remove') {
    const rows = stack.rows.toSpliced(currentIndex, 1);
    const selected =
      stack.selected === id
        ? (rows[currentIndex]?.id ?? rows[currentIndex - 1]?.id ?? null)
        : stack.selected;
    return { rows, selected };
  }

  if ('opacity' in edit) {
    if (row.opacity === edit.opacity) return stack;
    return {
      rows: stack.rows.with(currentIndex, { ...row, opacity: edit.opacity }),
      selected: stack.selected,
    };
  }

  if (edit.index === currentIndex) return stack;
  const rows = stack.rows.toSpliced(currentIndex, 1);
  rows.splice(edit.index, 0, row);
  return { rows, selected: stack.selected };
}
