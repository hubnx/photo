import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEditor } from '../../core/editor';
import type { View } from '../../core/types';
import { fakeBitmap, FakeCanvas, fakePage } from '../../../tests/helpers/fake-page';
import { cropTool } from './index';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** Crop over a picture shown at half its size, in the overlay's top left corner. */
function openCrop(width = 400, height = 300) {
  const page = fakePage();
  const editor = createEditor();
  if (width) editor.open({ bitmap: fakeBitmap(width, height), name: 'beach.png' });
  let moved = () => {};
  let scale = 0.5;
  const view = {
    overlay: page.createElement(),
    pictureToScreen: ({ x, y }: { x: number; y: number }) => ({ x: x * scale, y: y * scale }),
    screenToPicture: ({ x, y }: { x: number; y: number }) => ({ x: x / scale, y: y / scale }),
    onViewChange: (listener: () => void) => { moved = listener; return () => { moved = () => {}; }; },
  } as unknown as View;
  const close = cropTool.open(page.createElement(), editor, view);
  const by = (className: string) => page.elements.find((element) => element.className === className)!;
  const button = (name: string) => page.elements.find((element) => element.tagName === 'BUTTON'
    && [element.textContent, element.getAttribute('aria-label')].includes(name))!;
  const frame = by('crop-frame');
  const handle = (id: string) => page.elements.find((element) => element.dataset.handle === id)!;
  const pointer = (type: string, x: number, y: number, target: unknown = page.win, details: object = {}) =>
    page.send(page.win, type, { clientX: x, clientY: y, isPrimary: true, button: 0, pointerId: 1, ...details }, target);
  return {
    ...page, editor, close, frame, handle, pointer, by, button,
    press: (name: string) => { page.send(button(name), 'click'); },
    straighten: (value: number) => {
      const range = page.elements.find((element) => (element.type as string) === 'range')!;
      range.value = String(value);
      page.send(range, 'input');
    },
    size: () => by('tool-note').textContent,
    /** Left, Top, Width and Height as their boxes say them; the slider's own number box comes before those. */
    numbers: () => page.elements.filter((element) => (element.type as string) === 'number').slice(1),
    drag: (from: unknown, x: number, y: number) => {
      pointer('pointerdown', 0, 0, from);
      pointer('pointermove', x, y);
      pointer('pointerup', x, y);
    },
    key: (key: string, details: object = {}) => page.send(frame, 'keydown', { key, ...details }),
    zoom: (next: number) => { scale = next; moved(); },
    picture: () => { const { bitmap } = editor.picture()!; return [bitmap.width, bitmap.height]; },
  };
}

it('says what it waits for without a picture, and starts with all of the next one', () => {
  const { size, button, by, editor } = openCrop(0);
  expect(size()).toBe('Open a picture to crop it.');
  expect(['Free', 'Rotate left', 'Reset', 'Apply'].every((name) => button(name).disabled)).toBe(true);
  expect(by('crop-view').hidden).toBe(true);
  editor.open({ bitmap: fakeBitmap(300, 400), name: 'tower.png' });
  expect([size(), by('crop-view').hidden, button('Apply').disabled]).toEqual(['300 × 400 px', false, true]);
  expect(button('9:16').disabled).toBe(false); // upright, as the picture
});

it('cuts what the frame holds, in one step that Undo takes back', () => {
  const { editor, handle, drag, size, button, press, frame, picture, zoom } = openCrop();
  drag(handle('se'), -50, -25);
  expect([size(), button('Apply').disabled]).toEqual(['300 × 250 px', false]);
  expect(frame.style).toMatchObject({ left: '0px', top: '0px', width: '150px', height: '125px' });
  drag(frame, 20, 10);
  expect(frame.style).toMatchObject({ left: '20px', top: '10px' });
  zoom(2);
  expect(frame.style).toMatchObject({ left: '80px', top: '40px', width: '600px', height: '500px' });
  press('Apply');
  expect([editor.undoName(), picture(), size(), button('Apply').disabled]).toEqual(['Crop', [300, 250], '300 × 250 px', true]);
  editor.undo();
  expect([picture(), size()]).toEqual([[400, 300], '400 × 300 px']);
});

it('leaves a press alone that is short, the shell\'s, another button\'s or the start of a pinch', () => {
  const { handle, pointer, size, drag, editor, frame } = openCrop();
  drag(handle('se'), -3, 0);
  for (const details of [{ defaultPrevented: true }, { button: 2 }, { isPrimary: false, pointerId: 2 }]) {
    pointer('pointerdown', 0, 0, handle('se'), details);
    pointer('pointermove', -50, 0);
    expect(size()).toBe('400 × 300 px');
    pointer('pointerup', -50, 0);
  }
  pointer('pointerdown', 0, 0, handle('se'));
  pointer('pointermove', -50, 0);
  expect(size()).toBe('300 × 300 px');
  // The mouse, moved and let go while a finger drags, has no part in it.
  pointer('pointermove', 70, 70, frame, { pointerId: 3 });
  pointer('pointerup', 70, 70, frame, { pointerId: 3 });
  expect(size()).toBe('300 × 300 px');
  pointer('pointermove', -60, 0);
  expect(size()).toBe('280 × 300 px');
  pointer('pointerdown', 90, 90, handle('se'), { isPrimary: false, pointerId: 2 });
  pointer('pointermove', -80, 0);
  expect(size()).toBe('400 × 300 px');
  // Undo by its keys while the mouse still holds a side.
  editor.commit('Rotate', fakeBitmap(400, 300));
  pointer('pointerdown', 0, 0, handle('se'));
  editor.undo();
  pointer('pointermove', -50, 0);
  expect(size()).toBe('400 × 300 px');
});

it('shows the original while the frame is held still, which then doesn\'t move', () => {
  const { frame, handle, pointer, by, size, drag, press } = openCrop();
  drag(handle('se'), -50, 0);
  const shown = () => by('crop-view').style.opacity === '0';
  pointer('pointerdown', 0, 0, frame);
  vi.advanceTimersByTime(299);
  expect(shown()).toBe(false);
  vi.advanceTimersByTime(1);
  expect(shown()).toBe(true);
  pointer('pointermove', 30, 0);
  pointer('pointerup', 30, 0);
  expect([shown(), frame.style.left, size()]).toEqual([false, '0px', '300 × 300 px']);
  for (const [target, x] of [[frame, 10], [handle('e'), 0]] as const) {
    pointer('pointerdown', 0, 0, target);
    pointer('pointermove', x, 0);
    vi.advanceTimersByTime(1000);
    expect(shown()).toBe(false);
    pointer('pointerup', x, 0);
  }
  press('Show the original');
  drag(handle('se'), -50, 0);
  expect([shown(), size()]).toEqual([true, '300 × 300 px']);
  press('Square');
  expect(shown()).toBe(false);
});

it('keeps a shape as it is dragged, and turns it when its button is pressed again', () => {
  const { press, size, button, handle, drag } = openCrop();
  press('16:9');
  expect([size(), button('16:9').getAttribute('aria-pressed')]).toEqual(['400 × 225 px', 'true']);
  press('16:9');
  expect([size(), button('9:16').getAttribute('aria-pressed')]).toEqual(['169 × 300 px', 'true']);
  press('Square');
  drag(handle('se'), 0, -50);
  expect(size()).toBe('200 × 200 px');
  press('Free');
  drag(handle('e'), -25, 0);
  expect(size()).toBe('150 × 200 px');
  press('Reset');
  expect([size(), button('Reset').disabled]).toEqual(['400 × 300 px', true]);
});

it('straightens inside a frame without empty corners, and shows it turned', () => {
  const { straighten, size, editor, press, by, picture } = openCrop();
  expect(by('crop-turned').hidden).toBe(true);
  straighten(10);
  vi.advanceTimersByTime(16);
  expect([by('crop-turned').hidden, by('crop-turned').drawn.mock.calls]).toEqual([false, [[0, 0]]]);
  expect(size()).toBe('326 × 244 px');
  press('Apply');
  expect([editor.undoName(), picture(), by('crop-turned').hidden]).toEqual(['Straighten +10°', [326, 244], true]);
  press('Square');
  straighten(-2.5);
  press('Apply');
  expect(editor.undoName()).toBe('Crop, Straighten -2.5°');
});

it('has nothing more to cut after Apply in a shape, nor once Undo has taken that back', () => {
  const { press, size, editor, button, close } = openCrop();
  press('16:9');
  press('16:9'); // 9:16, which 300 px high would be 168.75 wide
  press('Apply');
  expect([size(), button('Apply').disabled, button('Free').getAttribute('aria-pressed')]).toEqual(['169 × 300 px', true, 'true']);
  press('9:16');
  expect([size(), button('Apply').disabled]).toEqual(['169 × 300 px', true]);
  editor.undo();
  expect([size(), button('Apply').disabled, button('16:9').disabled]).toEqual(['400 × 300 px', true, false]);
  close.finish!();
  expect(editor.undoName()).toBeNull();
});

it('gives a pinch back the frame as it was set, not as the angle had drawn it in', () => {
  const { straighten, pointer, frame, size } = openCrop();
  straighten(10);
  pointer('pointerdown', 0, 0, frame);
  pointer('pointermove', 9, 0);
  pointer('pointerdown', 90, 90, frame, { isPrimary: false, pointerId: 2 });
  straighten(0);
  expect(size()).toBe('400 × 300 px');
});

it('puts another picture on the checks again', () => {
  const { editor, by } = openCrop();
  editor.setBackdrop({ kind: 'colour', colour: '#000000' });
  expect(by('crop-turned').style.background).toBe('#000000');
  editor.open({ bitmap: fakeBitmap(40, 30), name: 'cup.png' });
  expect(by('crop-turned').style.background).toBe('');
});

it('turns the picture at once, with the frame and the angle that wait', () => {
  const { straighten, press, size, editor, picture, handle, drag, elements, frame } = openCrop();
  press('16:9');
  drag(handle('se'), -100, 0);
  straighten(5);
  expect(size()).toBe('190 × 107 px');
  press('Rotate right');
  expect([editor.undoName(), picture(), size()]).toEqual(['Rotate right', [300, 400], '107 × 190 px']);
  const range = () => elements.find((element) => (element.type as string) === 'range')!.value;
  expect([range(), elements.some((element) => element.textContent === '9:16')]).toEqual(['5', true]);
  const left = parseFloat(frame.style.left);
  press('Flip horizontal');
  expect([size(), range()]).toEqual(['107 × 190 px', '-5']);
  expect(parseFloat(frame.style.left)).toBeCloseTo(150 - left - 53.5, 6);
  expect(elements.find((element) => element.textContent === '9:16')!.getAttribute('aria-pressed')).toBe('true');
});

it('keeps the very pixels that show when it flips a frame that lies between pixels', () => {
  const { zoom, drag, handle, frame, press } = openCrop();
  zoom(4);
  drag(handle('e'), -1559, 0); // 10.25 px wide
  drag(frame, 5, 0); // from 1.25 px: 1 to 11 of 400 show
  expect(frame.style).toMatchObject({ left: '4px', width: '40px' });
  press('Flip horizontal');
  expect(frame.style).toMatchObject({ left: `${(400 - 11) * 4}px`, width: '40px' });
});

it('moves with the arrow keys, by ten with Shift, and changes its size with Alt', () => {
  const { key, size, frame, press } = openCrop();
  expect(key('ArrowLeft', { altKey: true, shiftKey: true }).defaultPrevented).toBe(true); // or the browser goes back
  key('ArrowUp', { altKey: true });
  expect(size()).toBe('390 × 299 px');
  key('ArrowRight', { shiftKey: true });
  key('ArrowDown');
  expect(frame.style).toMatchObject({ left: '5px', top: '0.5px' });
  expect([key('ArrowLeft', { metaKey: true }).defaultPrevented, key('Tab').defaultPrevented]).toEqual([false, false]);
  press('Square');
  key('ArrowUp', { altKey: true, shiftKey: true });
  expect(size()).toBe('290 × 290 px');
});

it('takes its position and size as numbers, and says them', () => {
  const { numbers, send, size, press, straighten, handle, drag } = openCrop();
  const said = () => numbers().map((input) => input.value);
  const type = (i: number, value: string) => {
    numbers()[i]!.value = value;
    send(numbers()[i]!, 'change');
  };
  expect(said()).toEqual(['0', '0', '400', '300']);
  type(2, '250');
  type(0, '20');
  type(1, '900'); // no lower than there is room for
  expect([said(), size()]).toEqual([['20', '0', '250', '300'], '250 × 300 px']);
  type(3, '99.6');
  type(1, '150');
  type(2, ''); // left empty: as it was
  expect(said()).toEqual(['20', '150', '250', '100']);
  press('Square');
  type(3, '120');
  expect(said()).toEqual(['50', '0', '120', '120']);
  drag(handle('se'), -10, 0);
  expect(said()).toEqual(['50', '0', '100', '100']);
  straighten(10);
  type(0, '75');
  expect([said()[0], size()]).toEqual(['75', '100 × 100 px']);
});

it('takes a number still being typed when a shortcut finishes the crop, or a drag begins', () => {
  const { numbers, size, drag, frame, close, picture, editor, key } = openCrop();
  numbers()[2]!.value = '250';
  drag(frame, 10, 0);
  expect([numbers().map((input) => input.value), size()]).toEqual([['20', '0', '250', '300'], '250 × 300 px']);
  numbers()[3]!.value = '';
  key('ArrowRight');
  expect(numbers().map((input) => input.value)).toEqual(['21', '0', '250', '300']);
  numbers()[3]!.value = '120';
  expect(close.finish!()).toBe(true);
  expect([picture(), editor.undoName()]).toEqual([[250, 120], 'Crop']);
});

it('has nothing to type in without a picture', () => {
  const { numbers, editor } = openCrop(0);
  expect(numbers().map((input) => [input.value, input.disabled])).toEqual(Array(4).fill(['', true]));
  editor.open({ bitmap: fakeBitmap(300, 400), name: 'tower.png' });
  expect(numbers().map((input) => [input.value, input.disabled])).toEqual([['0', false], ['0', false], ['300', false], ['400', false]]);
});

it('makes a change that waits when the shell asks for it, or says that it can\'t', () => {
  const { close, editor, press, picture, by, button } = openCrop();
  expect(close.finish!()).toBe(true);
  expect(editor.undoName()).toBeNull();
  press('Square');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const full = vi.spyOn(FakeCanvas.prototype, 'transferToImageBitmap').mockReturnValue(null);
  expect([close.finish!(), by('tool-error').hidden, button('Apply').disabled]).toEqual([false, false, false]);
  press('Rotate left');
  expect([editor.undoName(), picture()]).toEqual([null, [400, 300]]);
  full.mockRestore();
  expect(close.finish!()).toBe(true);
  close();
  expect([editor.undoName(), picture()]).toEqual(['Crop', [300, 300]]);
  expect(by('crop-view').remove).toHaveBeenCalled();
});
