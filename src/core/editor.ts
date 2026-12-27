import type { Backdrop, Editor, EditorChange, Picture, StepName } from './types';

type Step = { name: StepName; bitmap: ImageBitmap };

/** How many steps Undo keeps. Each holds a full picture, so older ones are freed. */
export const historyLimit = 30;

export function createEditor(): Editor {
  let opened: Picture | null = null;
  let done: Step[] = [];
  let undone: Step[] = [];
  /** States that nothing is lost by leaving: the picture as it was opened, and each one downloaded or copied. */
  const saved = new WeakSet<ImageBitmap>();
  let busyMessage: string | null = null;
  let currentBackdrop: Backdrop = { kind: 'checks' };
  const listeners = new Set<(change: EditorChange) => void>();
  const changed = (change: EditorChange) => listeners.forEach((listener) => listener(change));

  const current = (): ImageBitmap | null => done.at(-1)?.bitmap ?? opened?.bitmap ?? null;
  const free = (steps: Step[]) => steps.forEach((step) => step.bitmap.close());

  return {
    picture() {
      const bitmap = current();
      return opened && bitmap ? { ...opened, bitmap } : null;
    },
    open(picture) {
      free(done);
      free(undone);
      opened?.bitmap.close();
      opened = picture;
      saved.add(picture.bitmap);
      done = [];
      undone = [];
      currentBackdrop = { kind: 'checks' };
      changed('open');
    },
    commit(name, bitmap) {
      if (!opened) throw new Error('commit before a picture is open');
      free(undone);
      undone = [];
      done.push({ name, bitmap });
      if (done.length > historyLimit) {
        // The oldest step becomes the new starting picture.
        const oldest = done.shift()!;
        opened.bitmap.close();
        opened = { ...opened, bitmap: oldest.bitmap };
      }
      changed('commit');
    },
    isUnsaved() {
      const bitmap = current();
      return bitmap !== null && !saved.has(bitmap);
    },
    markSaved(bitmap) {
      saved.add(bitmap);
      changed('busy'); // the picture stays as it is, but leaving no longer loses it
    },
    undo() {
      const step = done.pop();
      if (!step) return;
      undone.push(step);
      changed('undo');
    },
    redo() {
      const step = undone.pop();
      if (!step) return;
      done.push(step);
      changed('redo');
    },
    undoName: () => done.at(-1)?.name ?? null,
    redoName: () => undone.at(-1)?.name ?? null,
    setBusy(message) {
      busyMessage = message;
      changed('busy');
    },
    busy: () => busyMessage,
    backdrop: () =>
      currentBackdrop.kind === 'colour'
        ? { kind: 'colour', colour: currentBackdrop.colour }
        : { kind: 'checks' },
    setBackdrop(next) {
      if (
        currentBackdrop.kind === next.kind &&
        (currentBackdrop.kind === 'checks' ||
          (next.kind === 'colour' && currentBackdrop.colour === next.colour))
      ) {
        return;
      }
      currentBackdrop =
        next.kind === 'colour' ? { kind: 'colour', colour: next.colour } : { kind: 'checks' };
      changed('backdrop');
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
