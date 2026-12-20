import type { Editor, Picture, StepName } from './types';

type Step = { name: StepName; bitmap: ImageBitmap };

/** How many steps Undo keeps. Each holds a full picture, so older ones are freed. */
export const historyLimit = 30;

export function createEditor(): Editor {
  let opened: Picture | null = null;
  let done: Step[] = [];
  let undone: Step[] = [];
  let busyMessage: string | null = null;
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());

  const current = (): ImageBitmap | null => done.at(-1)?.bitmap ?? opened?.bitmap ?? null;
  const free = (steps: Step[]) => steps.forEach((step) => step.bitmap.close());

  return {
    picture() {
      const bitmap = current();
      return opened && bitmap ? { bitmap, name: opened.name } : null;
    },
    open(picture) {
      free(done);
      free(undone);
      opened?.bitmap.close();
      opened = picture;
      done = [];
      undone = [];
      changed();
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
      changed();
    },
    undo() {
      const step = done.pop();
      if (!step) return;
      undone.push(step);
      changed();
    },
    redo() {
      const step = undone.pop();
      if (!step) return;
      done.push(step);
      changed();
    },
    undoName: () => done.at(-1)?.name ?? null,
    redoName: () => undone.at(-1)?.name ?? null,
    setBusy(message) {
      busyMessage = message;
      changed();
    },
    busy: () => busyMessage,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
