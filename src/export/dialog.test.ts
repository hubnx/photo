import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeElement } from '../../tests/helpers/fake-element';
import { count } from '../core/count';
import { createEditor } from '../core/editor';
import { openDownloadDialog } from './dialog';

vi.mock('../core/count', () => ({ count: vi.fn() }));
vi.mock('./export', async (importOriginal) => ({
  ...await importOriginal<typeof import('./export')>(),
  hasTransparency: () => false,
  exportPicture: async () => new Blob(['png']),
}));

const link = fakeElement();
const canvas = { toDataURL: (type: string) => `data:${type};base64,` };

/** Opens the dialog on an edited picture, ready to be sent as PNG. */
function openDialog(open = openDownloadDialog) {
  vi.stubGlobal('window', globalThis);
  const dialog = Object.assign(fakeElement(), {
    open: false,
    showModal() { dialog.open = true; },
    close() { dialog.open = false; },
  });
  const form = dialog.querySelector('form')!;
  Object.assign(form, { elements: { namedItem: () => ({ value: 'png' }) } });
  vi.stubGlobal('document', { body: fakeElement(), createElement: (tag: string) => tag === 'a' ? link : tag === 'canvas' ? canvas : dialog });
  const editor = createEditor();
  editor.open({ bitmap: { width: 4, height: 3 } as ImageBitmap, name: 'cat.jpg' });
  editor.commit('Rotate right', { width: 3, height: 4 } as ImageBitmap);
  open(editor);
  return { dialog, editor, error: form.querySelector('[role=alert]')!, send: () => form.onsubmit!(new Event('submit') as SubmitEvent) };
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('counts a download, and the changes as saved, once the browser has the file', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cat');
  const { dialog, editor, send } = openDialog();
  expect(dialog.innerHTML).toContain('Download picture');
  const save = vi.spyOn(await import('../core/save-file'), 'saveFile');
  vi.useFakeTimers();
  const revoke = vi.spyOn(URL, 'revokeObjectURL');
  await send();
  expect(save).toHaveResolvedWith(true);
  vi.advanceTimersByTime(999);
  expect(revoke).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(revoke).toHaveBeenCalledWith('blob:cat');
  expect(link).toMatchObject({ download: 'cat.png', href: 'blob:cat' });
  expect(count).toHaveBeenCalledExactlyOnceWith('download');
  expect(count).toHaveBeenCalledAfter(vi.mocked(link.click));
  expect(editor.isUnsaved()).toBe(false);
  expect(dialog.open).toBe(false);
});

it('offers WebP only where the browser writes one: Safari hands back a PNG', () => {
  const offered = () => [...openDialog().dialog.innerHTML.matchAll(/name="format" value="(\w+)"/g)].map(([, format]) => format);
  expect(offered()).toEqual(['png', 'jpeg', 'webp', 'psd']);
  const asked = vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/png;base64,');
  expect(offered()).toEqual(['png', 'jpeg', 'psd']);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  asked.mockImplementation(() => { throw new Error('refused'); });
  expect(offered()).toEqual(['png', 'jpeg', 'psd']);
});

it('counts nothing when the download fails, keeps the changes unsaved, and says so', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('no room'); });
  const { dialog, editor, error, send } = openDialog();
  await send();
  expect(link.click).not.toHaveBeenCalled();
  expect(count).not.toHaveBeenCalled();
  expect(editor.isUnsaved()).toBe(true);
  expect(error.textContent).toBe('Could not download this picture. Try another format.');
  expect(dialog.open).toBe(true);
});

it('closes when the browser has lost the picture, which the editor says under it', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('export.picture_lost'); });
  const { dialog, editor, error, send } = openDialog();
  const asked = vi.spyOn(await import('../core/lost'), 'isLost').mockReturnValue(true);
  await send();
  expect(asked).toHaveBeenCalledWith(editor.picture()!.bitmap);
  expect([dialog.open, error.textContent, editor.isUnsaved()]).toEqual([false, '', true]);
});

it('says on Android where the picture went, since the phone shows nothing, and hands it on', async () => {
  vi.resetModules();
  vi.stubGlobal('document', { documentElement: { dataset: { phone: 'android' } } });
  const shared: unknown[] = [];
  let sent!: () => void;
  const share = vi.fn((what: { files: File[] }) => { shared.push(...what.files); return new Promise<void>((done) => { sent = done; }); });
  vi.doMock('@hubnx/phone', () => ({ share }));
  const { dialog, editor, send } = openDialog((await import('./dialog')).openDownloadDialog);
  vi.spyOn(await import('../core/save-file'), 'saveFile').mockResolvedValue(true);
  const form = dialog.querySelector('form')!;
  const buttons: HTMLButtonElement[] = [];
  const focus = vi.fn(() => { expect(form.inert).toBe(false); }); // an inert one takes no focus, and says nothing
  Object.assign(document, { createElement: () => { const element = Object.assign(fakeElement(), { focus }); buttons.push(element as unknown as HTMLButtonElement); return element; } });
  await send();
  expect(focus).toHaveBeenCalledOnce();
  expect(editor.isUnsaved()).toBe(false);
  expect([dialog.open, dialog.querySelector('form')!.querySelector('[role=status]')!.textContent]).toEqual([true, 'Saved to Downloads.']);
  const [pass, done] = buttons as [HTMLButtonElement, HTMLButtonElement];
  const passing = pass.onclick!({} as PointerEvent);
  await vi.waitFor(() => expect(shared).toMatchObject([{ name: 'cat.png' }]));
  expect(pass.disabled).toBe(true);
  sent();
  await passing;
  expect(pass.disabled).toBe(false);
  done.onclick!({} as PointerEvent);
  expect(dialog.open).toBe(false);
});

it('says Save in the app and leaves the dialog usable without counting a cancelled save', async () => {
  vi.resetModules();
  vi.stubGlobal('document', { documentElement: { dataset: { phone: 'ios' } } });
  const { dialog, editor, error, send } = openDialog((await import('./dialog')).openDownloadDialog);
  expect(dialog.innerHTML).toContain('Save picture');
  expect(dialog.innerHTML).toContain('>Save</button>');
  vi.spyOn(await import('../core/save-file'), 'saveFile').mockResolvedValue(false);
  const saved = vi.spyOn(editor, 'markSaved');
  await send();
  expect([dialog.open, dialog.querySelector('form')!.inert, error.textContent]).toEqual([true, false, '']);
  expect(saved).not.toHaveBeenCalled();
  expect(count).not.toHaveBeenCalled();
});
