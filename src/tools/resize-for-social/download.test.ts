import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeElement } from '../../../tests/helpers/fake-element';
import { count } from '../../core/count';
import { createEditor } from '../../core/editor';
import type { View } from '../../core/types';
import { resizeForSocial } from './index';

vi.mock('../../core/count', () => ({ count: vi.fn() }));
vi.mock('./archive', () => ({ archive: async () => new Blob(['zip']) }));
vi.mock('./frame', () => ({ findSubject: async () => undefined, draw() {} }));

const link = fakeElement();

/** Opens the panel on a picture and waits for its previews. */
async function openPanel() {
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  vi.stubGlobal('document', {
    createElement(tag: string) {
      if (tag === 'a') return link;
      const element = fakeElement();
      Object.assign(element.querySelector('input')!, { checked: true });
      return element;
    },
  });
  const panel = fakeElement();
  const editor = createEditor();
  editor.open({ bitmap: { width: 4, height: 3 } as ImageBitmap, name: 'cat.jpg' });
  resizeForSocial.open(panel, editor, {} as View);
  const status = panel.querySelector('output')!;
  const button = panel.querySelector<HTMLButtonElement>('.button-main')!;
  await vi.waitFor(() => expect(status.value).toBe('Using centered crops.'), { timeout: 10_000 });
  return { status, button, download: () => button.onclick!({} as PointerEvent) };
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('counts the job once the browser has the zip', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
  const { status, button, download } = await openPanel();
  await download();
  expect(link).toMatchObject({ download: 'platform-sizes.zip', href: 'blob:zip' });
  expect(count).toHaveBeenCalledExactlyOnceWith('resize-for-social');
  expect(count).toHaveBeenCalledAfter(vi.mocked(link.click));
  expect([status.value, button.disabled]).toEqual(['', false]);
});

it('counts nothing when the zip fails, and says so', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('no room'); });
  const { status, button, download } = await openPanel();
  await download();
  expect(link.click).not.toHaveBeenCalled();
  expect(count).not.toHaveBeenCalled();
  expect([status.value, button.disabled]).toEqual(['Download failed. Try fewer sizes.', false]);
});
