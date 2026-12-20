import { describe, expect, it, vi } from 'vitest';
import { createEditor } from '../core/editor';
import { hasWaitingToolAction, mountShell } from './shell';

const enabledButton = {
  matches: () => false,
  closest: () => null,
  getClientRects: () => [{}],
};

function panelWith(...buttons: object[]): HTMLElement {
  return { querySelectorAll: () => buttons } as unknown as HTMLElement;
}

it('shows HEIC advice from the picker and retries the oversized picture from a drop', async ({ onTestFinished }) => {
  const elements: HTMLElement[] = [];
  const createElement = () => {
    const element = Object.assign(new EventTarget(), {
      dataset: {}, classList: { toggle() {} }, clientWidth: 0,
      setAttribute() {}, removeAttribute() {}, appendChild() {}, before() {}, remove() {},
      lastElementChild: null as HTMLElement | null,
      append(...items: HTMLElement[]) { this.lastElementChild = items.at(-1)!; },
      replaceChildren(...items: HTMLElement[]) { this.append(...items); },
    }) as unknown as HTMLElement;
    elements.push(element);
    return element;
  };
  const root = createElement();
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: root, createElement, createElementNS: createElement,
  }));
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1200, matchMedia: () => new EventTarget() }));
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  const decode = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({ width: 10000, height: 6000 });
  vi.stubGlobal('createImageBitmap', decode);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [] });
  const input = elements.find(element => (element as HTMLInputElement).type === 'file')!;
  Object.assign(input, { files: [new File(['\0\0\0\x18ftypheic'], 'phone.heic')] });
  input.dispatchEvent(new Event('change'));
  const alert = elements.find(element => element.className === 'shell-start-error')!;
  await vi.waitFor(() => expect(alert.lastElementChild?.textContent).toContain('Safari'), { timeout: 10_000 });
  const wide = new File(['GIF89a', new Uint8Array([0x10, 0x27, 0x70, 0x17])], 'wide.gif');
  root.dispatchEvent(Object.assign(new Event('drop'), { dataTransfer: { files: [new File([], 'text'), wide] } }));
  await vi.waitFor(() => expect(alert.lastElementChild?.textContent).toContain('60 megapixels'), { timeout: 10_000 });
  expect(alert.hidden).toBe(false);
  expect(decode).toHaveBeenCalledOnce();
  const retry = alert.lastElementChild!.lastElementChild!;
  expect(retry.textContent).toBe('Open anyway');
  retry.dispatchEvent(new Event('click'));
  await vi.waitFor(() => expect(editor.picture()?.name).toBe(wide.name), { timeout: 10_000 });
  shell.destroy();
});

describe('Download stays primary until a tool action is available', () => {
  it('ignores a button in a hidden section even without checkVisibility', () => {
    const section = { hidden: true } as HTMLElement;
    const button = {
      ...enabledButton,
      closest: (selector: string) => selector === '[hidden]' ? section : null,
    };
    expect(hasWaitingToolAction(panelWith(button))).toBe(false);
  });

  it('ignores a button disabled by its fieldset even though its own disabled flag is false', () => {
    const button = {
      ...enabledButton,
      disabled: false,
      matches: (selector: string) => selector === ':disabled',
    };
    expect(hasWaitingToolAction(panelWith(button))).toBe(false);
  });

  it('falls back to layout boxes when checkVisibility is missing', () => {
    const undisplayed = { ...enabledButton, getClientRects: () => [] };
    expect(hasWaitingToolAction(panelWith(undisplayed))).toBe(false);
    expect(hasWaitingToolAction(panelWith(undisplayed, enabledButton))).toBe(true);
  });

  it('skips CSS-hidden actions and still counts the next visible action', () => {
    const hidden = { ...enabledButton, checkVisibility: () => false };
    expect(hasWaitingToolAction(panelWith(hidden))).toBe(false);
    expect(hasWaitingToolAction(panelWith(hidden, enabledButton))).toBe(true);
  });
});
