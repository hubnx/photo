import { afterEach, expect, it, vi } from 'vitest';
import { fakeElement } from '../../tests/helpers/fake-element';
import { openPageSheet } from './page-sheet';

afterEach(() => { vi.unstubAllGlobals(); });

it("shows a page in the editor's own look, without its way to a second editor, and is gone once closed", () => {
  const dialog = Object.assign(fakeElement(), { showModal: vi.fn(), remove: vi.fn() }) as unknown as HTMLDialogElement;
  vi.stubGlobal('document', { body: fakeElement(), createElement: () => dialog });
  vi.stubGlobal('localStorage', { getItem: (key: string) => (key.includes('theme') ? 'dark' : null) });
  openPageSheet('/privacy/', 'Privacy');
  expect(dialog.showModal).toHaveBeenCalledOnce();
  expect(dialog.innerHTML).toContain('<iframe title="Privacy" src="/privacy/"></iframe>');

  const [header, siteOnly] = [{ remove: vi.fn() }, { remove: vi.fn() }];
  vi.stubGlobal('location', { host: 'localhost' });
  const links = ['localhost', 'www.hubnx.com', ''].map((host) => ({ host, target: '_blank' })); // '': an address to write to
  const root = { setAttribute: vi.fn(), removeAttribute: vi.fn() };
  const frame = Object.assign(dialog.querySelector('iframe')!, {
    contentDocument: { documentElement: root, querySelectorAll: (what: string) => (what === '.site-header, .site-only' ? [header, siteOnly] : links) },
  });
  frame.onload!(new Event('load'));
  expect(root.setAttribute).toHaveBeenCalledWith('data-theme', 'dark');
  expect(header.remove).toHaveBeenCalledOnce();
  expect(siteOnly.remove).toHaveBeenCalledOnce();
  expect(links.map(({ target }) => target)).toEqual(['', '_blank', '_blank']);

  // Undo, a pasted picture or a dropped one would be for the editor behind it, unseen.
  for (const type of ['keydown', 'paste', 'drop']) {
    const event = new Event(type, { cancelable: true });
    const stop = vi.spyOn(event, 'stopPropagation');
    dialog.dispatchEvent(event);
    expect(stop, type).toHaveBeenCalledOnce();
    expect(event.defaultPrevented, type).toBe(type === 'drop');
  }

  dialog.onclose!(new Event('close'));
  expect(dialog.remove).toHaveBeenCalledOnce();
});
