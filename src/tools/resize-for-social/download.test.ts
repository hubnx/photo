import { PictureModelsError, type Progress } from '@hubnx/picture-models';
import * as models from '@hubnx/picture-models';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeElement } from '../../../tests/helpers/fake-element';
import { count } from '../../core/count';
import { createEditor } from '../../core/editor';
import { remember } from '../../core/lost';
import type { View } from '../../core/types';
import { markModelDownloaded, resetRemoveBackgroundState } from '../remove-background/state';
import { crops } from './archive';
import { cutOutBox, draw, findSubject } from './frame';
import { resizeForSocial } from './index';

vi.mock('../../core/count', () => ({ count: vi.fn() }));
vi.mock('./archive', () => ({ crops: vi.fn(async () => [new File(['png'], 'cat-square.png')]), archive: vi.fn(async () => new Blob(['zip'])) }));
vi.mock('./frame', () => ({ findSubject: vi.fn(), draw: vi.fn(), cutOutBox: vi.fn(() => null) }));

const link = fakeElement();

/** Opens the panel on a picture. */
function openPanel(tool = resizeForSocial) {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  vi.stubGlobal('document', {
    body: fakeElement(),
    createElement(tag: string) {
      if (tag === 'a') return link;
      const element = fakeElement();
      Object.assign(element.querySelector('input')!, { checked: true });
      return element;
    },
  });
  const panel = fakeElement();
  const editor = createEditor();
  const openPicture = (name: string) => editor.open({ bitmap: { width: 4, height: 3, close() {} } as ImageBitmap, name });
  openPicture('cat.jpg');
  const close = tool.open(panel, editor, {} as View) as () => void;
  const status = panel.querySelector('output')!;
  const button = panel.querySelector<HTMLButtonElement>('.button-main')!;
  const keep = panel.querySelector<HTMLInputElement>('[data-subject]')!;
  const row = panel.querySelector<HTMLElement>('.social-subject')!;
  const tick = (checked: boolean) => { keep.checked = checked; keep.dispatchEvent(new Event('change')); };
  return { panel, editor, status, button, keep, row, tick, close, openAnother: () => openPicture('dog.jpg'), download: () => button.onclick!({} as PointerEvent) };
}
const subject = { x: 1, y: 0, width: 2, height: 3 };

beforeEach(() => { vi.clearAllMocks(); resetRemoveBackgroundState(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('starts with the subject checked and the notice hidden only when bundled on first use', () => {
  vi.mocked(findSubject).mockResolvedValueOnce(subject);
  for (const bundled of [false, true]) {
    vi.spyOn(models, 'modelsAreBundled').mockReturnValue(bundled);
    const { panel, keep, close } = openPanel();
    const notice = panel.querySelector('small')!;
    expect([keep.checked, notice.hidden]).toEqual([bundled, bundled]);
    close();
  }
});

it('counts the job once the browser has the zip', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
  const { panel, status, button, download } = openPanel();
  expect(panel.innerHTML).toContain('Download all');
  await download();
  expect(link).toMatchObject({ download: 'platform-sizes.zip', href: 'blob:zip' });
  expect(count).toHaveBeenCalledExactlyOnceWith('resize-for-social');
  expect(count).toHaveBeenCalledAfter(vi.mocked(link.click));
  expect([status.value, button.disabled]).toEqual(['', false]);
});

it('counts nothing when the zip fails, and says so', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('no room'); });
  const { status, button, download } = openPanel();
  await download();
  expect(link.click).not.toHaveBeenCalled();
  expect(count).not.toHaveBeenCalled();
  expect([status.value, button.disabled]).toEqual(['Download failed. Try fewer sizes.', false]);
});

it('saves no empty sizes of a picture the browser has lost, and leaves the word to the shell', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { editor, status, button, download } = openPanel();
  let isGone = false;
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      const data = new Uint8ClampedArray(33 * 32 * 4);
      return { fillRect: () => { data[32 * 4 + 3] = 255; }, drawImage: () => { if (!isGone) data[3] = 255; }, getImageData: () => ({ data }) };
    }
  });
  remember(editor.picture()!.bitmap);
  vi.mocked(crops).mockImplementationOnce(async () => { isGone = true; return [new File(['png'], 'cat-square.png')]; });
  await download();
  expect(link.click).not.toHaveBeenCalled();
  expect([status.value, button.disabled]).toEqual(['', false]);
});

it('shows and downloads centered crops at once, and fetches no model unasked', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
  const { status, button, keep, download } = openPanel();
  expect([keep.checked, button.disabled, status.value]).toEqual([false, false, '']);
  expect(vi.mocked(draw).mock.calls.length).toBeGreaterThan(5);
  expect(vi.mocked(draw).mock.calls.every(([, , , box]) => box === undefined)).toBe(true);
  await download();
  expect(vi.mocked(crops).mock.calls[0]![2]).toBeUndefined();
  expect(findSubject).not.toHaveBeenCalled();
});

it('finds the subject when asked, says how far the download is, and frames every crop round it', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
  let tell!: (progress: Progress) => void, found!: (box: typeof subject) => void;
  vi.mocked(findSubject).mockImplementation((_bitmap, _signal, onProgress) => { tell = onProgress!; return new Promise((resolve) => { found = resolve; }); });
  const { status, button, tick, download } = openPanel();
  tick(true);
  tell({ job: 'remove-background', stage: 'downloading', loadedBytes: 40_000_000, totalBytes: 98_000_000 });
  expect([status.value, button.disabled]).toEqual(['Downloading the model, 40 MB of 98 MB', false]);
  tell({ job: 'remove-background', stage: 'running' });
  expect(status.value).toBe('Finding the subject…');
  await download(); // in the meantime, with the crops that show
  expect([vi.mocked(crops).mock.calls[0]![2], status.value]).toEqual([undefined, 'Finding the subject…']);
  vi.mocked(draw).mockClear();
  found(subject);
  await vi.waitFor(() => expect(draw).toHaveBeenCalled());
  expect(vi.mocked(draw).mock.calls.every(([, , , box]) => box === subject)).toBe(true);
  expect(status.value).toBe('');
  await download();
  expect(vi.mocked(crops).mock.calls[1]![2]).toBe(subject);
  // From then on the model is here, so the panel looks for the subject by itself.
  expect(openPanel().keep.checked).toBe(true);
  expect(findSubject).toHaveBeenCalledTimes(2);
});

it('stands a cut-out whole in every size, without the model or a question about it', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
  markModelDownloaded();
  vi.mocked(cutOutBox).mockReturnValueOnce({ ...subject, isCutOut: true });
  const { row, download } = openPanel();
  expect(row.hidden).toBe(true);
  expect(vi.mocked(draw).mock.calls.every(([, , , box]) => box?.isCutOut)).toBe(true);
  await download();
  expect(vi.mocked(crops).mock.calls[0]![2]).toEqual({ ...subject, isCutOut: true });
  expect(findSubject).not.toHaveBeenCalled();
});

it('packs the crops that showed when Download all was pressed, though the subject is found meanwhile', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:zip');
  let found!: (box: typeof subject) => void, made!: (files: File[]) => void;
  vi.mocked(findSubject).mockImplementation(() => new Promise((resolve) => { found = resolve; }));
  vi.mocked(crops).mockImplementationOnce(() => new Promise((resolve) => { made = resolve; }));
  const { status, tick, download } = openPanel();
  tick(true);
  const saving = download();
  vi.mocked(draw).mockClear();
  found(subject);
  await vi.waitFor(() => expect(draw).toHaveBeenCalled());
  expect(status.value).toBe('Preparing download…'); // the zip has the line until it is saved
  made([]);
  await saving;
  expect([vi.mocked(crops).mock.calls[0]![2], status.value]).toEqual([undefined, '']);
  expect(link.click).toHaveBeenCalledOnce();
});

it('keeps the word on what was saved when the subject is found after it, until another picture opens', async () => {
  vi.resetModules();
  vi.stubGlobal('document', { documentElement: { dataset: { phone: 'android' } } });
  const { status, tick, download, openAnother } = openPanel((await import('./index')).resizeForSocial);
  vi.spyOn(await import('../../core/save-file'), 'savePictures').mockResolvedValue(true);
  const frame = await import('./frame');
  let found!: (box: typeof subject) => void;
  vi.mocked(frame.findSubject).mockReturnValueOnce(new Promise((resolve) => { found = resolve; })).mockReturnValue(new Promise(() => {}));
  tick(true);
  await download();
  expect(status.value).toBe('Saved 1 picture to Downloads.');
  vi.mocked(frame.draw).mockClear();
  found(subject);
  await vi.waitFor(() => expect(frame.draw).toHaveBeenCalled());
  expect(status.value).toBe('Saved 1 picture to Downloads.');
  openAnother();
  expect(status.value).toBe('Finding the subject…');
});

it.each(['openAnother', 'close'] as const)('saves nothing of a picture that is gone, and stops its search (%s)', async (leave) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(findSubject).mockImplementation(() => new Promise(() => {}));
  let made!: (files: File[]) => void;
  vi.mocked(crops).mockImplementationOnce(() => new Promise((resolve) => { made = resolve; }));
  const { button, tick, download, ...panel } = openPanel();
  tick(true);
  const saving = download();
  // Also when the next picture can't be looked at: it is cropped as any other.
  if (leave === 'openAnother') vi.mocked(cutOutBox).mockImplementationOnce(() => { throw new Error('no room'); });
  panel[leave]();
  expect([vi.mocked(crops).mock.calls[0]![3].aborted, vi.mocked(findSubject).mock.calls[0]![1].aborted]).toEqual([true, true]);
  made([]);
  await saving;
  expect(link.click).not.toHaveBeenCalled();
  expect(count).not.toHaveBeenCalled();
  if (leave === 'openAnother') expect(button.disabled).toBe(false);
});

it('looks in the next picture after one without a subject, but not once the box was unticked by hand', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  markModelDownloaded();
  vi.mocked(findSubject).mockRejectedValueOnce(new Error('no subject')).mockResolvedValue(subject);
  const { keep, tick, openAnother } = openPanel();
  await vi.waitFor(() => expect(keep.checked).toBe(false));
  openAnother();
  expect(keep.checked).toBe(true);
  expect(findSubject).toHaveBeenCalledTimes(2);
  tick(false);
  openAnother();
  expect(keep.checked).toBe(false);
  expect(findSubject).toHaveBeenCalledTimes(2);
});

it('goes back to centered crops when the box is unticked, also while it still looks', async () => {
  let found!: (box: typeof subject) => void;
  vi.mocked(findSubject).mockImplementation(() => new Promise((resolve) => { found = resolve; }));
  const { status, tick } = openPanel();
  tick(true);
  const [, signal] = vi.mocked(findSubject).mock.calls[0]!;
  tick(false);
  vi.mocked(draw).mockClear();
  found(subject);
  await Promise.resolve();
  expect([signal.aborted, status.value]).toEqual([true, '']);
  expect(draw).not.toHaveBeenCalled();
});

it.each([
  [new PictureModelsError('download-failed', 'offline'), 'Finding the subject needs one download first (98 MB). Connect to the internet and try again.'],
  [new PictureModelsError('empty-mask', 'blank'), 'Could not find a subject. The crops stay centered.'],
])('says why no subject was found, and still downloads (%s)', async (error, words) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(findSubject).mockRejectedValueOnce(error);
  const { status, button, keep, tick } = openPanel();
  tick(true);
  await vi.waitFor(() => expect(status.value).toBe(words));
  expect([keep.checked, button.disabled]).toEqual([false, false]);
});

it('says Save all in the app and lets a cancelled save be tried again without counting it', async () => {
  vi.resetModules();
  vi.stubGlobal('document', { documentElement: { dataset: { phone: 'android' } } });
  const { panel, editor, status, button, download, close } = openPanel((await import('./index')).resizeForSocial);
  expect(panel.innerHTML).toContain('Save all');
  const save = vi.spyOn(await import('../../core/save-file'), 'savePictures').mockResolvedValueOnce(false).mockResolvedValue(true);
  const marked = vi.spyOn(editor, 'markSaved');
  await download();
  expect([status.value, button.disabled]).toEqual(['', false]);
  expect(marked).not.toHaveBeenCalled();
  expect(count).not.toHaveBeenCalled();
  // Android saves without a word: each picture by itself, no zip.
  await download();
  expect(status.value).toBe('Saved 1 picture to Downloads.');
  expect(save.mock.calls[1]![0].map((file) => file.name)).toEqual(['cat-square.png']);
  // No room for the second of three: the first one, which is saved, isn't saved again.
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const make = vi.mocked((await import('./archive')).crops);
  make.mockImplementationOnce(async (_picture, sizes) => sizes.slice(0, 3).map(({ id }) => new File(['png'], `cat-${id}.png`)));
  save.mockImplementationOnce(async (files) => { files.shift(); throw new Error('no room'); });
  await download();
  expect(status.value).toBe('Saved 1 of 3 pictures to Downloads. Make room on this phone, then save the rest.');
  await download();
  const [before, after] = make.mock.calls.slice(-2).map(([, sizes]) => sizes);
  expect(after).toEqual(before!.slice(1));
  // The panel closed stops those still to be saved.
  let finish!: () => void;
  save.mockClear().mockImplementationOnce(() => new Promise((done) => { finish = () => done(false); }));
  const saving = download();
  await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
  const signal = save.mock.calls[0]![1]!;
  expect(signal.aborted).toBe(false);
  close();
  expect(signal.aborted).toBe(true);
  finish();
  await saving;
});
