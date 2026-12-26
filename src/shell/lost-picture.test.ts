import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { createEditor } from '../core/editor';
import { isLost, look, remember } from '../core/lost';
import { exportPicture } from '../export/export';
import { watchPicture } from './lost-picture';

let made = 0;
let lostUpTo = 0;
let canDraw = true;
/** The browser loses every picture made until now. */
const lose = () => { lostUpTo = made; };

/** Full of colour, all clear, or clear but for a speck between the pixels that are looked at first. */
class Fake {
  readonly number = ++made;
  readonly width = 400;
  readonly height = 300;
  closed = false;
  constructor(readonly kind: 'full' | 'clear' | 'speck' = 'full') {}
  close() { this.closed = true; }
}
const picture = (kind?: Fake['kind']) => new Fake(kind) as unknown as ImageBitmap;

beforeEach(() => {
  lostUpTo = 0;
  canDraw = true;
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() {
      const data = new Uint8ClampedArray(this.width * this.height * 4);
      return {
        imageSmoothingEnabled: true,
        fillRect: (x: number) => { if (canDraw) data[x * 4 + 3] = 255; },
        drawImage(fake: Fake) {
          if (fake.closed) throw new DOMException('detached', 'InvalidStateError');
          if (canDraw && fake.number > lostUpTo && (fake.kind === 'full' || (fake.kind === 'speck' && this.imageSmoothingEnabled))) data[3] = 9;
        },
        getImageData: () => ({ data }),
      };
    }
    convertToBlob = async ({ type }: { type: string }) => new Blob(['file'], { type });
  });
  onTestFinished(() => { vi.unstubAllGlobals(); });
});

it('tells a lost picture from one that is all clear, closed, or can only not be drawn for a moment', async () => {
  expect([look(picture()), look(picture('speck')), look(picture('clear'))]).toEqual(['shows', 'shows', 'empty']);
  const [full, clear, late, closed] = [picture(), picture('clear'), picture(), picture()];
  canDraw = false;
  remember(late);
  canDraw = true;
  for (const each of [full, clear, closed]) remember(each);
  expect([full, clear, late, closed].map(isLost)).toEqual([false, false, false, false]); // and `late` has shown by now
  closed.close();
  lose();
  expect([full, clear, late, closed].map(isLost)).toEqual([true, false, true, false]);
  canDraw = false;
  expect(isLost(full)).toBe(false);
  canDraw = true;
  // No empty file is made of it, and one of an all clear picture is.
  await expect(exportPicture(full, { format: 'png' })).rejects.toThrow('picture_lost');
  expect((await exportPicture(clear, { format: 'png' })).size).toBe(4);
});

/** An editor with an open picture. `told` holds which pictures it was told of. */
function start() {
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.useFakeTimers();
  const editor = createEditor();
  const page = new AbortController();
  const told: ImageBitmap[] = [];
  watchPicture(editor, page.signal, () => told.push(editor.picture()!.bitmap));
  onTestFinished(() => { page.abort(); vi.useRealTimers(); });
  const opened = picture();
  editor.open({ bitmap: opened, name: 'dog.gif' });
  vi.runAllTimers();
  const press = () => { document.dispatchEvent(new Event('click')); };
  return { editor, page, told, opened, press, seenAgain: () => document.dispatchEvent(new Event('visibilitychange')) };
}

it('tells once when the app is seen again or pressed, again whenever a file is asked for, and never swaps the picture', () => {
  const { editor, told, opened, press, seenAgain } = start();
  seenAgain();
  press();
  vi.runAllTimers();
  expect(told).toEqual([]);
  lose();
  seenAgain();
  press();
  vi.runAllTimers();
  expect(told).toEqual([opened]);
  isLost(opened);
  expect(told).toEqual([opened, opened]);
  expect(editor.picture()!.bitmap).toBe(opened);
});

it('hears of it a moment after the app is seen again', () => {
  const { told, opened, seenAgain } = start();
  seenAgain();
  lose();
  vi.runAllTimers();
  expect(told).toEqual([opened]);
});

it('waits for a job to end, and leaves alone what it made before the picture was lost', () => {
  const { editor, told, opened, press } = start();
  editor.setBusy('Finding the subject…');
  lose();
  press();
  vi.runAllTimers();
  expect(told).toEqual([]);
  const whole = picture('speck');
  editor.commit('Remove background', whole);
  editor.setBusy(null);
  press();
  vi.runAllTimers();
  isLost(opened); // a save that began before the job was over
  expect(told).toEqual([]);
  editor.undo(); // to the lost one, and forth to the one that shows, which is still there
  vi.runAllTimers();
  expect(told).toEqual([opened]);
  editor.redo();
  vi.runAllTimers();
  expect([told.length, editor.picture()!.bitmap === whole]).toEqual([1, true]);
  editor.undo();
  vi.runAllTimers();
  expect(told).toEqual([opened, opened]);
});

it('tells of a change made of a lost picture, not of one that the person made all clear', () => {
  const { editor, told, press } = start();
  const erased = picture('clear');
  editor.commit('Remove background', erased);
  press();
  vi.runAllTimers();
  expect(told).toEqual([]);
  editor.undo();
  lose();
  const nothing = picture('clear');
  editor.commit('Rotate right', nothing);
  vi.runAllTimers();
  expect(told).toEqual([nothing]);
});

it('stops with the page', () => {
  const { page, told, press, seenAgain } = start();
  lose();
  seenAgain();
  told.length = 0;
  page.abort();
  press();
  seenAgain();
  vi.runAllTimers();
  expect(told).toEqual([]);
});
