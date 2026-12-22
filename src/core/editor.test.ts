import { describe, expect, it } from 'vitest';
import { createEditor, historyLimit } from './editor';

const bitmap = (id: number) => {
  const b = { id, closed: false, close() { b.closed = true; } };
  return b as unknown as ImageBitmap & { id: number; closed: boolean };
};
const idOf = (b: ImageBitmap | undefined) => (b as unknown as { id: number } | undefined)?.id;

describe('editor history', () => {
  it('names the step that Undo and Redo would take', () => {
    const editor = createEditor();
    editor.open({ bitmap: bitmap(0), name: 'beach.jpg' });
    editor.commit('Brightness +20', bitmap(1));
    expect(editor.undoName()).toBe('Brightness +20');
    editor.undo();
    expect(idOf(editor.picture()?.bitmap)).toBe(0);
    expect(editor.redoName()).toBe('Brightness +20');
    editor.redo();
    expect(idOf(editor.picture()?.bitmap)).toBe(1);
  });

  it('drops the steps undone once a new one is made, and frees them', () => {
    const editor = createEditor();
    editor.open({ bitmap: bitmap(0), name: 'a.png' });
    const first = bitmap(1);
    editor.commit('Rotate right', first);
    editor.undo();
    editor.commit('Flip horizontal', bitmap(2));
    expect(editor.redoName()).toBeNull();
    expect(first.closed).toBe(true);
  });

  it(`keeps at most ${historyLimit} steps`, () => {
    const editor = createEditor();
    editor.open({ bitmap: bitmap(0), name: 'a.png' });
    for (let i = 1; i <= historyLimit + 5; i++) editor.commit(`Step ${i}`, bitmap(i));
    let undos = 0;
    while (editor.undoName()) { editor.undo(); undos++; }
    expect(undos).toBe(historyLimit);
    expect(idOf(editor.picture()?.bitmap)).toBe(5);
  });

  it('tells listeners about every change', () => {
    const editor = createEditor();
    const changes: Array<string | undefined> = [];
    const stop = editor.onChange((change) => changes.push(change));
    editor.open({ bitmap: bitmap(0), name: 'a.png' });
    editor.commit('Brightness +10', bitmap(1));
    editor.undo();
    editor.redo();
    editor.setBackdrop({ kind: 'colour', colour: '#000000' });
    editor.setBusy('Working');
    stop();
    editor.setBusy(null);
    expect(changes).toEqual(['open', 'commit', 'undo', 'redo', 'backdrop', 'busy']);
  });

  it('tracks the view backdrop, notifies onChange, and resets to checks on open', () => {
    const editor = createEditor();
    expect(editor.backdrop()).toEqual({ kind: 'checks' });

    let calls = 0;
    editor.onChange(() => calls++);

    editor.setBackdrop({ kind: 'colour', colour: '#000000' });
    expect(editor.backdrop()).toEqual({ kind: 'colour', colour: '#000000' });
    expect(calls).toBe(1);

    // Repeating the same backdrop does not notify again.
    editor.setBackdrop({ kind: 'colour', colour: '#000000' });
    expect(calls).toBe(1);

    editor.open({ bitmap: bitmap(1), name: 'next.png' });
    expect(editor.backdrop()).toEqual({ kind: 'checks' });
    expect(calls).toBe(2);
  });
});
