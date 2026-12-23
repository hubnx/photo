import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEditor } from '../../core/editor';
import type { View } from '../../core/types';
import { fakeBitmap, FakeCanvas, fakePage, type FakeBitmap } from '../../../tests/helpers/fake-page';
import { lightTool } from './index';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const greys = (...values: number[]) => fakeBitmap(values.length, 1, new Uint8ClampedArray(values.flatMap((value) => [value, value, value, 255])));

function openLight(...values: number[]) {
  const page = fakePage();
  const editor = createEditor();
  if (values.length) editor.open({ bitmap: greys(...values), name: 'beach.png' });
  const view = { overlay: page.createElement(), pictureToScreen: (point: object) => point, onViewChange: () => () => {} } as unknown as View;
  const close = lightTool.open(page.createElement(), editor, view);
  const button = (words: string) => page.elements.find((element) => element.tagName === 'BUTTON' && element.textContent === words)!;
  const numbers = page.elements.filter((element) => (element.type as string) === 'number');
  const [auto, reset, apply] = ['Auto', 'Reset', 'Apply'].map(button) as unknown as [HTMLButtonElement, HTMLButtonElement, HTMLButtonElement];
  return {
    ...page, editor, close, auto, reset, apply, numbers,
    note: page.elements.find((element) => element.className === 'tool-note')!,
    error: page.elements.find((element) => element.className === 'tool-error')!,
    press: (which: HTMLButtonElement) => { page.send(which, 'click'); },
    /** Brightness, Contrast and Exposure, in their order on the panel. */
    set: (index: number, value: number) => {
      numbers[index]!.value = String(value);
      page.send(numbers[index]!, 'input');
      page.send(numbers[index]!, 'blur');
    },
    picture: () => [...(editor.picture()!.bitmap as FakeBitmap).data].filter((_, i) => i % 4 === 0),
  };
}

it('says what it waits for without a picture, with nothing to press', () => {
  const { note, auto, reset, apply, numbers, editor } = openLight();
  expect(note.textContent).toBe('Open a picture to change its light.');
  expect([auto, reset, apply, ...numbers].every((control) => control.disabled)).toBe(true);
  editor.open({ bitmap: greys(10, 20), name: 'beach.png' });
  expect([note.hidden, auto.disabled, numbers[0]!.disabled, apply.disabled]).toEqual([true, false, false, true]);
});

it('makes all its settings one step, which Undo takes back, and starts from zero again', () => {
  const { editor, auto, apply, reset, press, set, numbers, picture } = openLight(50, 100, 200);
  press(auto);
  set(1, 100);
  expect([auto.getAttribute('aria-pressed'), apply.disabled, reset.disabled]).toEqual(['true', false, false]);
  press(apply);
  expect(editor.undoName()).toBe('Auto light, Contrast +100');
  expect(picture()).toEqual([0, 57, 255]);
  expect([auto.getAttribute('aria-pressed'), numbers[1]!.value, apply.disabled, reset.disabled]).toEqual(['false', '0', true, true]);
  set(0, 20);
  editor.undo();
  // The slider is where it was; the picture is the opened one.
  expect([picture(), numbers[0]!.value, apply.disabled]).toEqual([[50, 100, 200], '20', false]);
  editor.open({ bitmap: greys(10, 20), name: 'dunes.png' });
  expect([numbers[0]!.value, apply.disabled]).toEqual(['0', true]);
  press(auto);
  press(apply);
  expect(picture()).toEqual([0, 255]);
});

it('goes on without Auto when the browser has no room to look at the picture', () => {
  const { editor, auto, press, set, error, apply, picture } = openLight(50, 100, 200);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const full = vi.spyOn(FakeCanvas.prototype, 'getContext').mockReturnValue(null);
  press(auto);
  expect([error.hidden, error.textContent, auto.getAttribute('aria-pressed')]).toEqual([
    false, 'This browser has too little memory left for Auto. Close other tabs, then press it again.', 'false',
  ]);
  full.mockRestore();
  set(1, 100);
  expect([error.hidden, apply.disabled]).toEqual([true, false]);
  press(apply);
  expect(editor.undoName()).toBe('Contrast +100');
  press(auto);
  press(apply);
  expect([editor.undoName(), picture()[0]]).toEqual(['Auto light', 0]);
});

it('says so when Auto finds nothing to change, and leaves it out of the step', () => {
  const { editor, auto, apply, reset, press, set, note } = openLight(0, 128, 255);
  press(auto);
  expect(note.textContent).toMatch(/^Auto has nothing to change/);
  expect([note.hidden, apply.disabled, reset.disabled]).toEqual([false, true, false]);
  set(0, 20);
  press(apply);
  expect(editor.undoName()).toBe('Brightness +20');
});

it('makes a change that still waits when it closes, or when the shell asks for it', () => {
  const { editor, close, set, picture } = openLight(50, 100, 200);
  expect(close.finish!()).toBe(true);
  expect(editor.undoName()).toBeNull();
  set(1, 100);
  expect(close.finish!()).toBe(true);
  expect(editor.undoName()).toBe('Contrast +100');
  set(0, 20);
  close();
  expect(editor.undoName()).toBe('Brightness +20');
  const kept = picture();
  close();
  expect(picture()).toEqual(kept);
});

it('says so when the picture is too large for the browser, and keeps the settings', () => {
  const { editor, close, apply, press, set, error, numbers } = openLight(50, 100);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const full = vi.spyOn(FakeCanvas.prototype, 'getContext').mockReturnValue(null);
  set(0, 20);
  press(apply);
  expect([error.hidden, error.textContent]).toEqual([false, 'This picture is too large for this browser to change. Resize it first, then try again.']);
  expect([editor.undoName(), numbers[0]!.value, apply.disabled, close.finish!()]).toEqual([null, '20', false, false]);
  full.mockRestore();
  set(0, 30);
  expect(error.hidden).toBe(true);
});
