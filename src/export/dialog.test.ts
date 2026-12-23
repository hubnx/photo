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

/** Opens the dialog on an edited picture, ready to be sent as PNG. */
function openDialog() {
  const dialog = Object.assign(fakeElement(), {
    open: false,
    showModal() { dialog.open = true; },
    close() { dialog.open = false; },
  });
  const form = dialog.querySelector('form')!;
  Object.assign(form, { elements: { namedItem: () => ({ value: 'png' }) } });
  vi.stubGlobal('document', { body: fakeElement(), createElement: (tag: string) => tag === 'a' ? link : dialog });
  const editor = createEditor();
  editor.open({ bitmap: { width: 4, height: 3 } as ImageBitmap, name: 'cat.jpg' });
  editor.commit('Rotate right', { width: 3, height: 4 } as ImageBitmap);
  openDownloadDialog(editor);
  return { dialog, editor, error: form.querySelector('[role=alert]')!, send: () => form.onsubmit!(new Event('submit') as SubmitEvent) };
}

beforeEach(() => { vi.clearAllMocks(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('counts a download, and the changes as saved, once the browser has the file', async () => {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cat');
  const { dialog, editor, send } = openDialog();
  await send();
  expect(link).toMatchObject({ download: 'cat.png', href: 'blob:cat' });
  expect(count).toHaveBeenCalledExactlyOnceWith('download');
  expect(count).toHaveBeenCalledAfter(vi.mocked(link.click));
  expect(editor.isUnsaved()).toBe(false);
  expect(dialog.open).toBe(false);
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
