import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../core/editor';
import type { View } from '../core/types';
import { fakeBitmap, FakeCanvas, fakePage, type FakeBitmap } from '../../tests/helpers/fake-page';
import { changeBitmap, openPreview, type Change } from './preview';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const plusOne: Change = ({ width, height, data }) => ({ width, height, data: data.map((value) => value + 1) });

/** A preview over a 20 × 15 picture shown twice as large, in a 40 × 30 overlay. */
function preview({ density = 1, overlay = { width: 40, height: 30 } } = {}) {
  const page = fakePage();
  page.win.devicePixelRatio = density;
  const editor = createEditor();
  const bitmap = fakeBitmap(20, 15, new Uint8ClampedArray(20 * 15 * 4).map((_, i) => i % 200));
  editor.open({ bitmap, name: 'beach.png' });
  const box = page.createElement();
  Object.assign(box, { getBoundingClientRect: () => overlay });
  const scale = () => overlay.width / 20;
  let moved = () => {};
  const stopped = vi.fn();
  const view = {
    overlay: box,
    pictureToScreen: ({ x, y }: { x: number; y: number }) => ({ x: x * scale(), y: y * scale() }),
    onViewChange: (listener: () => void) => { moved = listener; return stopped; },
  } as unknown as View;
  const opened = openPreview(editor, view);
  const canvas = page.elements.find((element) => element.className === 'tool-preview')!;
  const frame = () => vi.advanceTimersByTime(16);
  return { ...page, editor, bitmap, box, canvas, opened, frame, stopped, move: () => moved() };
}

describe('a change made for good', () => {
  it('reaches every pixel once, in strips, and leaves the picture it starts from alone', () => {
    fakePage();
    const bitmap = fakeBitmap(3, 1100, new Uint8ClampedArray(3 * 1100 * 4).map((_, i) => i % 251));
    const before = bitmap.data.slice();
    const rows: number[] = [];
    const result = changeBitmap(bitmap, (strip) => { rows.push(strip.height); return plusOne(strip); }) as FakeBitmap;
    expect(rows).toEqual([512, 512, 76]);
    expect(result.data).toEqual(before.map((value) => value + 1));
    expect(bitmap.data).toEqual(before);
  });

  it('fails, and gives no empty picture, when the browser has no room for the canvas', () => {
    fakePage();
    vi.spyOn(FakeCanvas.prototype, 'transferToImageBitmap').mockReturnValue(null);
    expect(() => changeBitmap(fakeBitmap(2, 2), plusOne)).toThrow('too large');
  });
});

describe('the preview', () => {
  it('shows the change on the picture as the stage draws it, one screen pixel for each of its own', () => {
    const { opened, canvas, bitmap, frame } = preview({ density: 2 });
    frame();
    expect([canvas.hidden, opened.button.disabled]).toEqual([true, true]);
    opened.show(plusOne);
    frame();
    expect([canvas.hidden, opened.button.disabled]).toEqual([false, false]);
    expect([canvas.width, canvas.height]).toEqual([80, 60]);
    expect(canvas.drawn).toHaveBeenCalledWith(0, 0, 20, 15, 0, 0, 80, 60);
    expect([...canvas.data.slice(-4)]).toEqual([...bitmap.data.slice(-4)].map((value) => value + 1));
    opened.show(null);
    frame();
    expect(canvas.hidden).toBe(true);
  });

  it('draws once a frame, and reads the picture again only when it or the view has changed', () => {
    const { opened, canvas, editor, frame, move } = preview();
    const change = vi.fn(plusOne);
    for (let i = 0; i < 3; i++) opened.show(change);
    frame();
    opened.show(change);
    editor.setBusy('Working');
    frame();
    expect([change.mock.calls.length, canvas.drawn.mock.calls.length]).toEqual([2, 1]);
    move();
    frame();
    editor.commit('Rotate', fakeBitmap(15, 20));
    frame();
    expect([change.mock.calls.length, canvas.drawn.mock.calls.length]).toEqual([4, 3]);
  });

  it('works out four million pixels at most, in the shape of what is shown', () => {
    const { opened, canvas, frame } = preview({ density: 2, overlay: { width: 4000, height: 3000 } });
    const getContext = { drawImage() {}, getImageData: () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }), putImageData() {} };
    Object.assign(canvas, { getContext: () => getContext });
    opened.show(plusOne);
    frame();
    expect([canvas.width, canvas.height]).toEqual([2309, 1732]);
  });

  it.each([
    // Both sides rounded to the nearest would be 2667 × 1500: 500 pixels too many.
    { density: 1, overlay: { width: 3840, height: 2160 }, canvas: [2666, 1500] },
    // The browser lays a stage of 1372 screen pixels out in 64ths of a pixel, a little under.
    { density: 1.25, overlay: { width: 1097.59375, height: 800 }, canvas: [1372, 1000] },
  ])('has no more pixels than that, and all of the stage\'s own while they fit ($overlay.width at $density)', (screen) => {
    const { opened, canvas, frame } = preview(screen);
    const drawImage = vi.fn();
    Object.assign(canvas, { getContext: () => ({ drawImage, getImageData: () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }), putImageData() {} }) });
    opened.show(plusOne);
    frame();
    expect([canvas.width, canvas.height]).toEqual(screen.canvas);
    // The picture is as wide as the stage: so on the canvas too, which is stretched over it.
    expect(drawImage.mock.calls[0]![7]).toBeCloseTo(canvas.width, 1);
  });

  it("stands on the backdrop the person chose, for the picture's clear parts", () => {
    const { editor, canvas } = preview();
    editor.setBackdrop({ kind: 'colour', colour: '#000000' });
    expect(canvas.style.background).toBe('#000000');
    editor.setBackdrop({ kind: 'checks' });
    expect(canvas.style.background).toBe('');
    // Another picture opens on the checks, as on the stage.
    editor.setBackdrop({ kind: 'colour', colour: '#000000' });
    editor.open({ bitmap: fakeBitmap(20, 15), name: 'cup.png' });
    expect(canvas.style.background).toBe('');
  });

  it('leaves nothing behind when it closes', () => {
    const { opened, canvas, editor, send, win, frame, stopped } = preview();
    opened.show(plusOne);
    opened.close();
    frame();
    editor.commit('Rotate', fakeBitmap(15, 20));
    send(win, 'keydown', { key: '\\' });
    frame();
    expect(canvas.drawn).not.toHaveBeenCalled();
    expect(canvas.style.opacity).toBe('');
    expect(canvas.remove).toHaveBeenCalled();
    expect(stopped).toHaveBeenCalled();
  });
});

describe('the original', () => {
  const press = { isPrimary: true, button: 0, pointerId: 1 };
  function shown() {
    const parts = preview();
    parts.opened.show(plusOne);
    parts.frame();
    parts.box.append(parts.canvas);
    const original = () => parts.canvas.style.opacity === '0';
    const hold = (details: object = press, target: unknown = parts.canvas) => {
      parts.send(parts.win, 'pointerdown', details, target);
      vi.advanceTimersByTime(150);
      return original();
    };
    return { ...parts, original, hold };
  }

  it('shows while the picture is held down, after a moment', () => {
    const { win, send, original, hold, canvas } = shown();
    send(win, 'pointerdown', press, canvas);
    vi.advanceTimersByTime(149);
    expect(original()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(original()).toBe(true);
    for (const end of ['pointerup', 'pointercancel', 'blur']) {
      expect(hold()).toBe(true);
      send(win, end, press);
      expect(original()).toBe(false);
    }
    // A tap, and a pinch: the second finger ends it, also before it began.
    send(win, 'pointerdown', press, canvas);
    send(win, 'pointerup', press);
    vi.advanceTimersByTime(500);
    expect(original()).toBe(false);
    expect(hold()).toBe(true);
    expect(hold({ isPrimary: false, button: 0, pointerId: 2 })).toBe(false);
  });

  it('is let go by what holds it, and by nothing else', () => {
    const { win, send, original, hold, createElement } = shown();
    hold();
    send(win, 'keyup', { key: 'Shift', code: 'ShiftLeft' });
    send(win, 'pointerup', { ...press, pointerId: 2 });
    send(win, 'keydown', { key: '\\', code: 'Backslash' });
    send(win, 'keyup', { key: '\\', code: 'Backslash' });
    expect(original()).toBe(true);
    send(win, 'pointerup', press);
    expect(original()).toBe(false);
    // \\ with Shift held, as some keyboards have it, and the picture moved with the mouse meanwhile.
    send(win, 'keydown', { key: '\\', code: 'Digit7' });
    send(win, 'keyup', { key: 'Shift', code: 'ShiftLeft' });
    hold({ ...press, defaultPrevented: true });
    send(win, 'pointerup', press);
    expect(original()).toBe(true);
    send(win, 'keyup', { key: '7', code: 'Digit7' });
    expect(original()).toBe(false);
    send(win, 'keydown', { key: '\\', code: 'Backslash' });
    send(win, 'contextmenu', {}, createElement()); // its menu takes the keys
    expect(original()).toBe(false);
  });

  it('leaves the other presses alone: the shell\'s, other buttons, and those beside the picture', () => {
    const { hold, createElement } = shown();
    expect([hold({ ...press, defaultPrevented: true }), hold({ ...press, button: 2 }), hold(press, createElement())]).toEqual([false, false, false]);
  });

  it('shows while \\ is held, but not where one types it, and ends with ⌘ too', () => {
    const { win, send, original, createElement } = shown();
    send(win, 'keydown', { key: '\\', code: 'Backslash' }, Object.assign(createElement('input'), { type: 'number' }));
    expect(original()).toBe(false);
    send(win, 'keydown', { key: '\\', code: 'Backslash' }, Object.assign(createElement('input'), { type: 'range' }));
    expect(original()).toBe(true);
    send(win, 'keyup', { key: 'Meta', code: 'MetaLeft' }); // a Mac tells of no other key while it is down
    send(win, 'keydown', { key: '\\', code: 'Backslash', repeat: true });
    expect(original()).toBe(false);
  });

  it('keeps the browser\'s menu away from a long press, and only from that', () => {
    const { win, send, hold, original, canvas } = shown();
    hold();
    expect(send(win, 'contextmenu').defaultPrevented).toBe(true);
    send(win, 'pointerup', press);
    send(win, 'pointerdown', press, canvas); // with Ctrl on a Mac: the menu opens, and no pointerup comes
    expect(send(win, 'contextmenu').defaultPrevented).toBe(false);
    vi.advanceTimersByTime(500);
    expect(original()).toBe(false);
  });

  it('stays with its button pressed in, until a setting changes', () => {
    const { opened, original, send, win, hold } = shown();
    const { button } = opened;
    send(button, 'click');
    expect([original(), button.getAttribute('aria-pressed')]).toEqual([true, 'true']);
    hold();
    send(win, 'pointerup', press);
    expect(original()).toBe(true);
    opened.show(plusOne);
    expect([original(), button.getAttribute('aria-pressed')]).toEqual([false, 'false']);
  });
});
