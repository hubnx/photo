import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { fakeBitmap, FakeCanvas } from '../../tests/helpers/fake-page';
import { count } from '../core/count';
import { createEditor } from '../core/editor';
import type { Tool, View } from '../core/types';
import { hasWaitingToolAction, mountShell } from './shell';

vi.mock('../core/count', () => ({ count: vi.fn() }));
beforeEach(() => { vi.mocked(count).mockClear(); });

const enabledButton = {
  matches: () => false,
  closest: () => null,
  getClientRects: () => [{}],
};

function panelWith(...buttons: object[]): HTMLElement {
  return { querySelectorAll: () => buttons } as unknown as HTMLElement;
}

it('asks about an oversized picture on the start screen, and keeps asking beside a plain message', async ({ onTestFinished }) => {
  const { elements, createElement } = setupShellDom();
  const decode = vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue(makeBitmap(10000, 6000));
  vi.stubGlobal('createImageBitmap', decode);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [] });
  const alert = elements.find((el) => el.className === 'shell-start-error')!;
  const reveal = vi.spyOn(alert, 'scrollIntoView');
  const says = (part: string) => vi.waitFor(() => expect(words(alert)).toContain(part), { timeout: 10_000 });
  const drop = (...files: File[]) =>
    document.documentElement.dispatchEvent(Object.assign(new Event('drop'), { dataTransfer: { files } }));

  const input = elements.find((el) => (el as HTMLElement as HTMLInputElement).type === 'file')!;
  Object.assign(input, { files: [new File(['\0\0\0\x18ftypheic'], 'phone.heic')] });
  input.dispatchEvent(new Event('change'));
  await says('Safari');
  reveal.mockClear();
  const wide = new File(['GIF89a', new Uint8Array([0x10, 0x27, 0x70, 0x17])], 'wide.gif');
  drop(new File([], 'text'), wide);
  await says('60 megapixels');
  expect(reveal).toHaveBeenCalledOnce();
  reveal.mockClear();
  expect(words(alert)).not.toContain('Safari');
  expect(alert.hidden).toBe(false);
  expect(decode).toHaveBeenCalledOnce();

  // A file that can't be read at all is not known to be a picture, so the question still waits for its answer.
  const gone = Object.assign(new File([], 'gone.gif'), { slice: () => ({ arrayBuffer: () => Promise.reject(new Error('gone')) }) });
  drop(gone);
  await says("couldn't read this picture");
  expect(reveal).toHaveBeenCalledOnce();
  expect(words(alert)).toContain('Open anyway');
  // First in its card, so in view however low the screen, and it can be put away: on a phone the settings wait behind it.
  expect(elements.find((el) => el.className === 'shell-start')!.childrenList[0]).toBe(alert);
  const dismiss = elements.find((el) => el.getAttribute('aria-label') === 'Dismiss message')!;
  expect(alert.childrenList).toContain(dismiss);
  dismiss.dispatchEvent(new Event('click'));
  expect([alert.hidden, words(alert).trim(), editor.picture()]).toEqual([true, '', null]);

  drop(wide);
  await says('Open anyway');
  elements.findLast((el) => el.textContent === 'Open anyway')!.dispatchEvent(new Event('click'));
  await vi.waitFor(() => expect(editor.picture()?.name).toBe(wide.name), { timeout: 10_000 });
  expect(alert.hidden).toBe(true);
  expect(words(alert).trim()).toBe('');
  // The photo this browser can't read and the picture that opened, and none of the other tries.
  expect(vi.mocked(count).mock.calls).toEqual([['heic-note'], ['open']]);
  shell.destroy();
});

it('says why the picture is gone when a phone stopped the page in the middle of a job or with unsaved changes, and only then', () => {
  // The tab's history entry, which outlives a stopped page.
  const tab = { state: null as unknown, replaceState: vi.fn((state: unknown) => { tab.state = state; }) };
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const start = () => {
    const { elements, createElement } = setupShellDom();
    vi.stubGlobal('history', tab);
    const editor = createEditor();
    const shell = mountShell(createElement(), { editor, tools: [] });
    const alert = elements.find((el) => el.className === 'shell-start-error')!;
    return { editor, shell, said: () => (alert.hidden ? '' : words(alert).trim()) };
  };

  const first = start();
  expect(first.said()).toBe('');
  first.editor.setBusy('Finding the subject…');
  first.editor.setBusy('Finding the subject… 50 %');
  expect(tab.replaceState).toHaveBeenCalledOnce(); // Safari takes only so many a minute

  const second = start(); // the phone stopped the first page, which could say nothing any more
  expect(second.said()).toMatch(/^The editor was stopped while it worked, most likely because this browser's memory was full\. Open your picture again\./);
  expect(start().said()).toBe('');

  second.editor.setBusy('Finding the subject…');
  second.editor.setBusy(null);
  expect(start().said()).toBe('');

  // Between two jobs too, for as long as the changes are nowhere else.
  const third = start();
  third.editor.open({ name: 'dog.jpg', bitmap: makeBitmap() });
  expect(start().said()).toBe('');
  third.editor.commit('Upscaled 4×', makeBitmap());
  third.editor.setBusy('Finding the subject…');
  third.editor.setBusy(null);
  expect(start().said()).toBe("The editor was stopped, most likely because this browser's memory was full. Unsaved changes are gone. Open your picture again.");
  third.editor.undo();
  third.editor.redo();
  third.editor.markSaved(third.editor.picture()!.bitmap);
  expect(start().said()).toBe('');

  // Left or reloaded by hand while it worked: whoever does that knows why.
  second.editor.setBusy('Finding the subject…');
  window.dispatchEvent(new Event('pagehide'));
  expect(start().said()).toBe('');

  // Left, and kept by the browser for Back: it may still let go of the page, changes and all.
  third.editor.commit('Upscaled 4×', makeBitmap());
  window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
  expect(start().said()).toContain('Unsaved changes are gone.');

  // The job goes on where Safari takes no more notes for now.
  tab.replaceState.mockImplementationOnce(() => { throw new DOMException('too many', 'SecurityError'); });
  expect(() => second.editor.setBusy('Cutting out…')).not.toThrow();
});

it('neither downloads nor copies a picture the browser has lost, says so, and opens its file again when asked', async () => {
  const { elements, createElement } = setupShellDom();
  let isGone = false;
  const decode = vi.fn(async () => { isGone = false; return makeBitmap(); });
  vi.stubGlobal('createImageBitmap', decode);
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() {
      const data = new Uint8ClampedArray(33 * 32 * 4);
      return { fillRect: () => { data[32 * 4 + 3] = 255; }, drawImage: () => { if (!isGone) data[3] = 255; }, getImageData: () => ({ data }) };
    }
  });
  const write = vi.fn();
  vi.stubGlobal('navigator', { clipboard: { write } });
  vi.stubGlobal('ClipboardItem', class {});
  Object.assign(window, { getSelection: () => null });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const editor = createEditor();
  const onDownload = vi.fn(async () => {});
  const finish = vi.fn(() => true);
  const light: Tool = { id: 'light', name: 'Light', icon: 'square', group: 'adjust', open: () => Object.assign(() => {}, { finish }) };
  const shell = mountShell(createElement(), { editor, tools: [light], onDownload });
  onTestFinished(() => { shell.destroy(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const input = elements.find((el) => (el as HTMLElement as HTMLInputElement).type === 'file')!;
  const open = (name: string) => {
    Object.assign(input, { files: [new File(['GIF89a', new Uint8Array([0x10, 0, 0x10, 0])], name)] });
    input.dispatchEvent(new Event('change'));
  };
  open('dog.gif');
  await vi.waitFor(() => expect(editor.picture()?.name).toBe('dog.gif'), { timeout: 10_000 });
  const opened = editor.picture()!.bitmap;
  const press = (key: string) => window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }));
  shell.selectTool('light');
  press('s');
  await vi.waitFor(() => expect(onDownload).toHaveBeenCalledOnce(), { timeout: 10_000 });
  isGone = true;
  const banner = elements.find((el) => el.className === 'shell-error')!;
  for (const key of ['s', 'c']) {
    press(key);
    expect([banner.hidden, words(banner).trim()]).toEqual([false, "The open picture was lost, most likely because this browser's memory was full. The original is safe. Open the original"]);
    elements.find((el) => el.getAttribute('aria-label') === 'Dismiss message')!.dispatchEvent(new Event('click'));
    expect(banner.hidden).toBe(true);
  }
  shell.selectTool(null);
  // Nor is a change that waited in a tool made on top of it, for that would take what Redo holds.
  expect(finish).toHaveBeenCalledOnce();
  expect([onDownload.mock.calls.length, write.mock.calls.length, decode.mock.calls.length, editor.picture()!.bitmap === opened]).toEqual([1, 0, 1, true]);

  // A change on top of it is lost as well: opening the file again asks nothing. The message goes with the picture that it is about.
  editor.commit('Brightness +20', makeBitmap());
  press('s');
  expect([banner.hidden, words(banner)]).toEqual([false, expect.stringContaining('The original is safe, but unsaved changes are gone.')]);
  editor.undo();
  expect(banner.hidden).toBe(true);
  editor.redo();
  press('s');
  elements.findLast((el) => el.textContent === 'Open the original')!.dispatchEvent(new Event('click'));
  await vi.waitFor(() => expect([decode.mock.calls.length, editor.undoName(), banner.hidden]).toEqual([2, null, true]), { timeout: 10_000 });

  // A question about another picture keeps its answer beside the words.
  editor.commit('Brightness +20', makeBitmap());
  open('cat.gif');
  await vi.waitFor(() => expect(words(banner)).toContain('Open anyway'), { timeout: 10_000 });
  isGone = true;
  press('s');
  expect(words(banner)).toContain('The open picture was lost');
  expect(words(banner)).toContain('Open anyway');
  expect(words(banner)).not.toContain('Open the original');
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

function setupShellDom(stageSize = { width: 848, height: 648 }) {
  const elements: Array<HTMLElement & { childrenList: unknown[] }> = [];
  const createElement = (tag = 'div') => {
    const element = Object.assign(new EventTarget(), {
      tagName: tag.toUpperCase(), className: '', style: { setProperty() {} }, dataset: {},
      scrollIntoView() {},
      classList: { toggle() {}, add() {}, remove() {} },
      clientWidth: stageSize.width, clientHeight: stageSize.height,
      getBoundingClientRect() { return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight }; },
      isConnected: true, remove() { Object.assign(this, { isConnected: false }); },
      contains(other: unknown) { return other === this; },
      attributes: {} as Record<string, string>,
      setAttribute(name: string, value: string) { this.attributes[name] = value; },
      getAttribute(name: string) { return this.attributes[name] ?? null; },
      removeAttribute(name: string) { delete this.attributes[name]; }, appendChild() {}, before() {},
      querySelectorAll: () => [],
      getContext: () => null,
      focus() {},
      after() {},
      childrenList: [] as unknown[],
      append(...items: unknown[]) { this.childrenList.push(...items); },
      replaceChildren(...items: unknown[]) { this.childrenList = [...items]; },
    }) as unknown as HTMLElement & { childrenList: unknown[] };
    elements.push(element);
    return element;
  };
  const root = createElement('html');
  const win = Object.assign(new EventTarget(), { innerWidth: 1200, innerHeight: 800, matchMedia: () => new EventTarget() });
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    documentElement: root, createElement, createElementNS: (_ns: string, tag: string) => createElement(tag),
  }));
  vi.stubGlobal('window', win);
  vi.stubGlobal('history', { state: null, replaceState() {} });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  return { elements, createElement, win };
}

const makeBitmap = (width = 400, height = 300) =>
  ({ width, height, close() {} } as unknown as ImageBitmap);

it.each([
  ['upscale', null], ['nothing', null], ['upscale', 'crop'],
])('keeps the start screen until the first picture with ?tool=%s and prior tool %s', async (id, priorTool) => {
  vi.resetModules();
  const { elements, createElement, win } = setupShellDom();
  const app = createElement();
  const words = createElement('div');
  Object.assign(win, { clearTimeout, cancelAnimationFrame() {} });
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  words.hidden = false;
  Object.assign(app, { querySelector: (selector: string) => elements.find(element => element.className.split(' ').includes(selector.slice(1))) });
  Object.assign(document, { querySelector: (selector: string) => selector === '#app' ? app : selector === '.start-words' ? words : null });
  vi.stubGlobal('location', new URL('https://photo.hubnx.com/?tool=' + id));
  const created = vi.spyOn(await import('../core/editor'), 'createEditor');
  const mounted = vi.spyOn(await import('./shell'), 'mountShell');
  onTestFinished(() => { mounted.mock.results[0]?.value?.destroy(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  await import('../main');
  const editor = created.mock.results[0]!.value;
  const shell = mounted.mock.results[0]!.value;
  const selected = vi.spyOn(shell, 'selectTool');
  const another = elements.find(element => element.className.includes('shell-open-another'))!;
  const focus = vi.spyOn(another, 'focus');
  const tool = elements.find(element => element.dataset.toolId === 'upscale')!;
  expect(elements.find(element => element.id === 'shell-start-title')?.tagName).toBe('H2');
  expect(tool.getAttribute('aria-pressed')).toBe('false');
  expect(words.hidden).toBe(false);
  for (const [type, fields] of [['wheel', { deltaY: 20 }], ['keydown', { key: ' ' }]] as const) {
    const event = Object.assign(new Event(type, { cancelable: true }), fields);
    win.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  }
  location.search = '?tool=crop';
  if (priorTool) {
    elements.find(element => element.dataset.toolId === priorTool)!.dispatchEvent(new Event('click'));
    expect(elements.find(element => element.className === 'tool-note')?.textContent).toBe('Open a picture to crop it.');
  }
  editor.setBusy('Opening…');
  expect(selected).not.toHaveBeenCalled();
  Object.assign(document, { activeElement: words });
  const bitmap = fakeBitmap(400, 300);
  editor.open({ bitmap, name: 'first.jpg' });
  await Promise.resolve();
  expect(editor.undoName()).toBeNull();
  expect(editor.picture()?.bitmap).toBe(bitmap);
  if (id === 'upscale') expect(elements.find(element => element.className === 'upscale-size-value')?.textContent).toBe('800 × 600 px');
  expect(focus).toHaveBeenCalledOnce();
  expect(words.hidden).toBe(true);
  expect(tool.getAttribute('aria-pressed')).toBe(String(id === 'upscale'));
  editor.open({ bitmap: makeBitmap(), name: 'second.jpg' });
  await Promise.resolve();
  expect(selected.mock.calls).toEqual(id === 'upscale' ? [['upscale']] : []);
  // No Close command yet. Supply the empty state of a fresh editor to the same change listener.
  const picture = editor.picture;
  editor.picture = createEditor().picture;
  editor.setBusy(null);
  expect(words.hidden).toBe(false);
  editor.picture = picture;
  editor.open({ bitmap: makeBitmap(), name: 'third.jpg' });
  await Promise.resolve();
  expect(selected.mock.calls).toEqual(id === 'upscale' ? [['upscale']] : []);
});

it("keeps the start title as the phone app's top heading", () => {
  vi.stubEnv('PHOTO_APP', 'on');
  const { elements, createElement } = setupShellDom();
  const shell = mountShell(createElement(), { editor: createEditor(), tools: [] });
  onTestFinished(() => { shell.destroy(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  expect(elements.find(element => element.id === 'shell-start-title')?.tagName).toBe('H1');
});

it('keeps the app link on the touch start card alone, even when the pointer changes', () => {
  const { elements, createElement, win } = setupShellDom();
  const touch = Object.assign(new EventTarget(), { matches: true });
  Object.assign(win, { matchMedia: (query: string) => query === '(pointer: coarse) and (hover: none)' ? touch : new EventTarget() });
  const editor = createEditor();
  const appLink = document.createElement('a');
  const shell = mountShell(createElement(), { editor, tools: [], appLink });
  onTestFinished(() => { shell.destroy(); vi.unstubAllGlobals(); });
  const card = elements.find(el => el.className === 'shell-start')!;
  expect(card.childrenList.at(-1)).toBe(appLink);
  expect([card.hidden, appLink.hidden]).toEqual([false, false]);
  touch.matches = false;
  touch.dispatchEvent(new Event('change'));
  expect(appLink.hidden).toBe(true);
  touch.matches = true;
  touch.dispatchEvent(new Event('change'));
  expect(appLink.hidden).toBe(false);
  editor.open({ bitmap: makeBitmap(), name: 'cat.jpg' });
  expect(card.hidden).toBe(true);
});

it.each([['iPhone', false], ['Android 16', true]])("offers Google Play's app alone on an %s: %s", (userAgent, isOffered) => {
  const { elements, createElement } = setupShellDom();
  vi.stubGlobal('navigator', { userAgent });
  const appLink = document.createElement('a');
  appLink.dataset.android = '';
  const shell = mountShell(createElement(), { editor: createEditor(), tools: [], appLink });
  onTestFinished(() => { shell.destroy(); vi.unstubAllGlobals(); });
  expect(elements.find(el => el.className === 'shell-start')!.childrenList.includes(appLink)).toBe(isOffered);
});

/** All the words an element shows, its children's included. */
const words = (node: unknown): string => {
  if (typeof node === 'string') return node;
  const { textContent, childrenList } = node as { textContent?: string; childrenList: unknown[] };
  return (textContent ?? '') + childrenList.map(words).join('');
};

it('passes View with overlay to tools, tracks visible picture bounds across fit/zoom/pan, resets zoom on every editor.open, and keeps Space on buttons', ({ onTestFinished }) => {
  const { elements, createElement, win } = setupShellDom();
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  let receivedView: View | undefined;
  const tool: Tool = {
    id: 'probe', name: 'Probe', icon: 'square', group: 'canvas',
    open(_panel, _editor, view) {
      receivedView = view;
      view.overlay.append(createElement('div'));
      return () => {};
    },
  };
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [tool] });
  const viewport = elements.find((el) => el.className === 'shell-viewport')!;
  const canvas = elements.find((el) => el.className === 'shell-canvas')!;

  editor.open({ bitmap: makeBitmap(), name: 'pasted.png' });
  shell.selectTool('probe');
  const overlay = receivedView!.overlay;
  expect(overlay.className).toBe('shell-overlay');
  // Fit: 400×300 in 848×648 with 24px margin → 800×600 at (24, 24).
  expect(overlay.style).toMatchObject({ width: '800px', height: '600px', transform: 'translate(24px, 24px)' });
  // The overlay sits exactly over the canvas (the canvas also carries the backdrop colours).
  expect(canvas.style).toMatchObject({ width: overlay.style.width, height: overlay.style.height, transform: overlay.style.transform });
  expect(receivedView!.pictureToScreen({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  expect(receivedView!.pictureToScreen({ x: 400, y: 300 })).toEqual({ x: 800, y: 600 });
  expect(receivedView!.screenToPicture(receivedView!.pictureToScreen({ x: 50, y: 25 }))).toEqual({ x: 50, y: 25 });

  let viewChanges = 0;
  const stopView = receivedView!.onViewChange(() => viewChanges++);
  // Zoom to 100% via Ctrl+1: 400×300 centered at (224, 174).
  win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: '1', ctrlKey: true }));
  expect(viewChanges).toBe(1);
  expect(overlay.style).toMatchObject({ width: '400px', height: '300px', transform: 'translate(224px, 174px)' });
  expect(receivedView!.pictureToScreen({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  expect(receivedView!.pictureToScreen({ x: 100, y: 0 }).x - receivedView!.pictureToScreen({ x: 0, y: 0 }).x).toBeCloseTo(100, 6);

  // Pan partly off the top-left edge with middle-drag: overlay clips to visible slice at (0, 0).
  viewport.dispatchEvent(Object.assign(new Event('pointerdown', { cancelable: true }), { pointerType: 'mouse', pointerId: 1, button: 1, clientX: 400, clientY: 300 }));
  viewport.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { pointerType: 'mouse', pointerId: 1, clientX: 100, clientY: 100 }));
  win.dispatchEvent(Object.assign(new Event('pointerup'), { pointerType: 'mouse', pointerId: 1 }));
  expect(overlay.style).toMatchObject({ width: '324px', height: '274px', transform: 'translate(0px, 0px)' });
  expect(receivedView!.screenToPicture({ x: 0, y: 0 })).toEqual({ x: 76, y: 26 });

  // Committing keeps zoom; opening a second picture with the same name and size resets to Fit (200%).
  editor.commit('Edit', makeBitmap());
  expect(receivedView!.pictureToScreen({ x: 100, y: 0 }).x - receivedView!.pictureToScreen({ x: 0, y: 0 }).x).toBeCloseTo(100, 6);
  editor.open({ bitmap: makeBitmap(), name: 'pasted.png' });
  expect(overlay.style).toMatchObject({ width: '800px', height: '600px', transform: 'translate(24px, 24px)' });
  expect(receivedView!.pictureToScreen({ x: 100, y: 0 }).x - receivedView!.pictureToScreen({ x: 0, y: 0 }).x).toBeCloseTo(200, 6);

  stopView();
  shell.selectTool(null);
  // The next tool gets an overlay of its own, in the same place, with nothing of this one's on it.
  expect(overlay.isConnected).toBe(false);
  shell.selectTool('probe');
  const next = receivedView!.overlay as HTMLElement & { childrenList: unknown[] };
  expect(next).not.toBe(overlay);
  expect(next.childrenList).toHaveLength(1);
  expect(next.style).toMatchObject({ width: '800px', height: '600px', transform: 'translate(24px, 24px)' });
  shell.selectTool(null);

  // Space on a focused button does not start panning; Space on the body does.
  const onButton = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Space', key: ' ' });
  Object.defineProperty(onButton, 'target', { value: createElement('button') });
  win.dispatchEvent(onButton);
  expect(onButton.defaultPrevented).toBe(false);
  expect(viewport.dataset.pan).toBeUndefined();

  const onBody = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Space', key: ' ' });
  Object.defineProperty(onBody, 'target', { value: createElement('body') });
  win.dispatchEvent(onBody);
  expect(onBody.defaultPrevented).toBe(true);
  expect(viewport.dataset.pan).toBe('ready');

  shell.destroy();
});

it('draws the picture over every pixel of its canvas, and tools exactly over what is drawn', ({ onTestFinished }) => {
  const { elements, createElement, win } = setupShellDom();
  Object.assign(win, { devicePixelRatio: 2 });
  onTestFinished(() => { vi.unstubAllGlobals(); });
  let toolView!: View;
  const tool: Tool = {
    id: 'probe', name: 'Probe', icon: 'square', group: 'canvas',
    open(_panel, _editor, view) { toolView = view; return () => {}; },
  };
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [tool] });
  const canvas = elements.find((el) => el.className === 'shell-canvas') as unknown as HTMLCanvasElement;
  const drawImage = vi.fn();
  const context = { clearRect() {}, drawImage, imageSmoothingQuality: 'low' };
  Object.assign(canvas, { getContext: () => context });
  shell.selectTool('probe');
  const opened = (width: number, height: number) => {
    editor.open({ bitmap: makeBitmap(width, height), name: 'odd.png' });
    const [, ...box] = drawImage.mock.lastCall as [unknown, ...number[]];
    return { box: box.map((value) => Number(value.toFixed(6))), canvas: [canvas.width, canvas.height] };
  };

  // At Fit, 1001 × 701 takes 800 × 560.24 CSS pixels and starts 43.88 down: 87.76 screen pixels, between two of them.
  expect(opened(1001, 701)).toEqual({ box: [0, 0, 1001, 701, 0, 0, 1600, 1120], canvas: [1600, 1120] });
  expect(canvas.style).toMatchObject({ width: '800px', height: '560px', transform: 'translate(24px, 44px)' });
  const corner = toolView.pictureToScreen({ x: 1001, y: 701 });
  expect(corner.x).toBeCloseTo(800, 6);
  expect(corner.y).toBeCloseTo(560, 6);
  expect(toolView.screenToPicture(corner).y).toBeCloseTo(701, 6);
  expect(context.imageSmoothingQuality).toBe('high');

  // One row of 10,000 pixels, 0.08 CSS pixels high, still shows.
  expect(opened(10_000, 1)).toEqual({ box: [0, 0, 10_000, 1, 0, 0, 1600, 1], canvas: [1600, 1] });

  shell.destroy();
});

it('draws again, and tells the tools, when the window moves to a screen of another density', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { elements, createElement, win } = setupShellDom();
  const queries: { text: string; target: EventTarget }[] = [];
  Object.assign(win, {
    devicePixelRatio: 2,
    matchMedia: (text: string) => { const target = new EventTarget(); queries.push({ text, target }); return target; },
  });
  let calls = 0;
  const tool: Tool = {
    id: 'probe', name: 'Probe', icon: 'square', group: 'canvas', open: (_panel, _editor, view) => view.onViewChange(() => calls++),
  };
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [tool] });
  const canvas = elements.find((el) => el.className === 'shell-canvas') as unknown as HTMLCanvasElement;
  editor.open({ bitmap: makeBitmap(), name: 'photo.png' });
  shell.selectTool('probe');
  const moveTo = (density: number) => {
    const { text, target } = queries.at(-1)!;
    Object.assign(win, { devicePixelRatio: density });
    calls = 0;
    target.dispatchEvent(new Event('change'));
    return { was: text, width: canvas.width, shown: canvas.style.width, calls };
  };

  expect(moveTo(1)).toEqual({ was: '(resolution: 2dppx)', width: 800, shown: '800px', calls: 1 });
  // A browser zoomed out to 75% has fewer screen pixels than CSS pixels.
  expect(moveTo(0.75)).toEqual({ was: '(resolution: 1dppx)', width: 600, shown: '800px', calls: 1 });
  shell.destroy();
  expect(moveTo(2)).toMatchObject({ width: 600, calls: 0 });
});

it('cancels an active pinch gesture when opening a new picture', ({ onTestFinished }) => {
  const { elements, createElement } = setupShellDom();
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [] });
  const viewport = elements.find((el) => el.className === 'shell-viewport')!;
  const zoomLabel = elements.find((el) => el.className.includes('shell-zoom-button'))!.childrenList[0] as HTMLElement;

  editor.open({ bitmap: makeBitmap(400, 300), name: 'first.png' });
  // Two-finger pinch doubles zoom from 200% to 400%.
  viewport.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch', pointerId: 1, clientX: 300, clientY: 300 }));
  viewport.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerType: 'touch', pointerId: 2, clientX: 400, clientY: 300 }));
  viewport.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { pointerType: 'touch', pointerId: 2, clientX: 500, clientY: 300 }));
  expect(zoomLabel.textContent).toBe('400%');

  // Opening a new picture while touches are still down resets to Fit (100%) and ignores leftover touch moves.
  editor.open({ bitmap: makeBitmap(800, 600), name: 'second.png' });
  expect(zoomLabel.textContent).toBe('100%');
  viewport.dispatchEvent(Object.assign(new Event('pointermove', { cancelable: true }), { pointerType: 'touch', pointerId: 2, clientX: 510, clientY: 300 }));
  expect(zoomLabel.textContent).toBe('100%');
  expect(shell.pictureToScreen({ x: 0, y: 0 })).toEqual({ x: 24, y: 24 });

  shell.destroy();
});

it('enforces the raised minimum zoom when enlarging the viewport after zooming out at 6%', ({ onTestFinished }) => {
  const { elements, createElement, win } = setupShellDom({ width: 648, height: 648 });
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [] });
  const viewport = elements.find((el) => el.className === 'shell-viewport')!;
  const zoomLabel = elements.find((el) => el.className.includes('shell-zoom-button'))!.childrenList[0] as HTMLElement;

  editor.open({ bitmap: makeBitmap(10000, 6000), name: 'panorama.jpg' });
  expect(zoomLabel.textContent).toBe('6%');
  // Zooming in and back out to 6% disables Fit.
  win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: '=', ctrlKey: true }));
  win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: '-', ctrlKey: true }));
  expect(zoomLabel.textContent).toBe('6%');

  // Enlarging the viewport raises the minimum zoom to Fit (8%), then caps the floor at 10% (Fit is 12%).
  Object.assign(viewport, { clientWidth: 848, clientHeight: 648 });
  win.dispatchEvent(new Event('resize'));
  expect(zoomLabel.textContent).toBe('8%');

  Object.assign(viewport, { clientWidth: 1248, clientHeight: 848 });
  win.dispatchEvent(new Event('resize'));
  expect(zoomLabel.textContent).toBe('10%');

  shell.destroy();
});

it('stops what a tool listened to before its open() threw', ({ onTestFinished }) => {
  const { createElement, win } = setupShellDom();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  let calls = 0;
  let toolOverlay: HTMLElement | undefined;
  const broken: Tool = {
    id: 'broken', name: 'Broken', icon: 'square', group: 'canvas',
    open(_panel, toolEditor, view) {
      view.onViewChange(() => calls++);
      toolEditor.onChange(() => calls++);
      toolOverlay = view.overlay;
      throw new Error('init failed');
    },
  };
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [broken] });

  editor.open({ bitmap: makeBitmap(), name: 'photo.png' });
  shell.selectTool('broken');
  const before = calls;
  // Zoom to 100% changes the view, a commit the picture; the failed tool must hear of neither.
  win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: '1', ctrlKey: true }));
  editor.commit('Edit', makeBitmap());
  expect(calls).toBe(before);
  // Its overlay goes with any listener it put there.
  expect(toolOverlay!.isConnected).toBe(false);

  shell.destroy();
});

it('clears partially mounted overlay children when tool.open throws', ({ onTestFinished }) => {
  const { elements, createElement } = setupShellDom();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const broken: Tool = {
    id: 'broken', name: 'Broken', icon: 'square', group: 'canvas',
    open(_panel, _editor, view) {
      view.overlay.append(createElement('div'));
      throw new Error('init failed');
    },
  };
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [broken] });
  editor.open({ bitmap: makeBitmap(), name: 'photo.png' });
  shell.selectTool('broken');
  const overlays = elements.filter((el) => el.className === 'shell-overlay' && el.isConnected);
  expect(overlays).toHaveLength(1);
  expect(overlays[0]!.childrenList).toEqual([]);

  shell.destroy();
});

it('gives each tool its own overlay, so a closed one that draws late marks nothing', ({ onTestFinished }) => {
  const { createElement } = setupShellDom();
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const views: View[] = [];
  const tool = (id: string): Tool => ({
    id, name: id, icon: 'square', group: 'canvas',
    open(_panel, _editor, view) { views.push(view); return () => {}; },
  });
  const shell = mountShell(createElement(), { editor: createEditor(), tools: [tool('first'), tool('second')] });
  shell.selectTool('first');
  shell.selectTool('second');
  views[0]!.overlay.append(createElement('div'));

  const [closed, current] = views.map((view) => view.overlay as HTMLElement & { childrenList: unknown[] });
  expect(closed!.isConnected).toBe(false);
  expect(current!.isConnected).toBe(true);
  expect(current!.childrenList).toEqual([]);

  shell.destroy();
});

it('keeps the large-picture warning through progress, backdrop changes and a finished job until it is answered', async ({ onTestFinished }) => {
  const { elements, createElement } = setupShellDom();
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(makeBitmap(10000, 6000)));
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [] });
  const banner = elements.find((el) => el.className === 'shell-error')!;
  editor.open({ bitmap: makeBitmap(), name: 'first.png' });

  // A picture is open (its background is being removed); the person drops one that is too large.
  const wide = new File(['GIF89a', new Uint8Array([0x10, 0x27, 0x70, 0x17])], 'wide.gif');
  document.documentElement.dispatchEvent(Object.assign(new Event('drop'), { dataTransfer: { files: [wide] } }));
  await vi.waitFor(() => expect(words(banner)).toContain('60 megapixels'), { timeout: 10_000 });
  const answer = () => elements.findLast((el) => el.textContent === 'Open anyway')!.dispatchEvent(new Event('click'));

  // The model's download progress and a backdrop choice must not take the warning away.
  editor.setBusy('Downloading the model, 40 MB of 98 MB');
  editor.setBackdrop({ kind: 'colour', colour: '#000000' });
  editor.commit('Remove background', makeBitmap());
  editor.setBusy(null);
  expect(banner.hidden).toBe(false);
  expect(words(banner)).toContain('60 megapixels');

  // The cut-out that finished meanwhile isn't downloaded, so that is asked next. Then the picture opens.
  answer();
  await vi.waitFor(() => expect(words(banner)).toContain("aren't downloaded yet"), { timeout: 10_000 });
  answer();
  await vi.waitFor(() => expect(editor.picture()?.name).toBe('wide.gif'), { timeout: 10_000 });
  expect(banner.hidden).toBe(true);
  expect(words(banner).trim()).toBe('');

  shell.destroy();
});

it('keeps a plain message through progress and clears it once the picture changes', async ({ onTestFinished }) => {
  const { elements, createElement } = setupShellDom();
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  vi.spyOn(console, 'error').mockImplementation(() => {});

  const editor = createEditor();
  const onDownload = vi.fn().mockRejectedValue(new Error('The disk is full. Free some space and try again.'));
  const shell = mountShell(createElement(), { editor, tools: [], onDownload });
  const banner = elements.find((el) => el.className === 'shell-error')!;
  editor.open({ bitmap: makeBitmap(), name: 'first.png' });

  const download = elements.find((el) => el.className.includes('shell-download'))!;
  download.dispatchEvent(new Event('click'));
  await vi.waitFor(() => expect(banner.hidden).toBe(false), { timeout: 10_000 });

  editor.setBusy('Downloading the model, 40 MB of 98 MB');
  editor.setBusy(null);
  editor.setBackdrop({ kind: 'colour', colour: '#000000' });
  expect(banner.hidden).toBe(false);

  editor.commit('Brightness +20', makeBitmap());
  expect(banner.hidden).toBe(true);

  shell.destroy();
});

it('counts a picture opened and a job whose tool changes it, and nothing else', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { createElement } = setupShellDom();
  const editor = createEditor();
  const upscale: Tool = { id: 'upscale', name: 'Upscale', icon: 'scaling', group: 'jobs', open: () => () => {} };
  const shell = mountShell(createElement(), { editor, tools: [upscale] });

  editor.open({ bitmap: makeBitmap(), name: 'first.png' });
  shell.selectTool('upscale');
  editor.setBusy('Upscaling…');
  expect(vi.mocked(count).mock.calls).toEqual([['open']]);
  editor.commit('Upscale 2×', makeBitmap());
  editor.undo();
  editor.redo();
  expect(vi.mocked(count).mock.calls).toEqual([['open'], ['upscale']]);

  shell.destroy();
});

function mountWithPicture(options: { bitmap?: ImageBitmap; onDownload?: () => Promise<void>; tools?: Tool[] } = {}) {
  const dom = setupShellDom();
  const editor = createEditor();
  const shell = mountShell(dom.createElement(), { editor, tools: options.tools ?? [], onDownload: options.onDownload });
  const find = (className: string) => dom.elements.find((el) => el.className === className)!;
  const viewport = dom.elements.find((el) => el.className === 'shell-viewport')!;
  const zoomLabel = dom.elements.find((el) => el.className.includes('shell-zoom-button'))!.childrenList[0] as HTMLElement;
  const banner = find('shell-error');
  editor.open({ bitmap: options.bitmap ?? makeBitmap(), name: 'first.png' });
  const send = (target: EventTarget, type: string, init: object) => {
    const event = Object.assign(new Event(type, { cancelable: true }), init);
    target.dispatchEvent(event);
    return event;
  };
  return { ...dom, editor, shell, viewport, zoomLabel, banner, send };
}

const dropTooLarge = () => {
  const wide = new File(['GIF89a', new Uint8Array([0x10, 0x27, 0x70, 0x17])], 'wide.gif');
  document.documentElement.dispatchEvent(Object.assign(new Event('drop'), { dataTransfer: { files: [wide] } }));
};

it('opens another picture from the top bar while one is open, and asks before changes are lost', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { elements, editor, shell, banner } = mountWithPicture();
  const button = elements.find((el) => el.className.includes('shell-open-another'))!;
  const fileInput = elements.find((el) => 'accept' in el) as unknown as HTMLInputElement;
  expect(button.hidden).toBe(false);
  // Both show only an icon on a phone, so their names are all a screen reader has.
  const download = elements.find((el) => el.className.includes('shell-download'))!;
  expect([button, download].map((el) => el.getAttribute('aria-label'))).toEqual(['Open another picture', 'Download']);
  const chooses = vi.fn();
  Object.assign(fileInput, { click: chooses });
  button.dispatchEvent(new Event('click'));
  expect(chooses).toHaveBeenCalledOnce();

  editor.commit('Rotate right', makeBitmap());
  Object.assign(fileInput, { files: [new File(['GIF89a', new Uint8Array([4, 0, 4, 0])], 'next.gif')] });
  fileInput.dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect(words(banner)).toContain("aren't downloaded yet"), { timeout: 10_000 });

  shell.destroy();
});

it('has nothing in the top bar to open another picture with while there is none', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { createElement, elements } = setupShellDom();
  const shell = mountShell(createElement(), { editor: createEditor(), tools: [] });
  expect(elements.find((el) => el.className.includes('shell-open-another'))!.hidden).toBe(true);
  shell.destroy();
});

it('drops the large-picture question when another picture is opened directly', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { elements, editor, shell, banner } = mountWithPicture();
  const question = elements.find((el) => el.className === 'shell-question')!;
  // The styles make room for the question by this.
  const { dataset } = elements.find((el) => el.className === 'shell')!;
  expect(dataset.asks).toBeUndefined();

  dropTooLarge();
  await vi.waitFor(() => expect(words(question)).toContain('60 megapixels'), { timeout: 10_000 });
  expect(dataset.asks).toBe('true');
  editor.open({ bitmap: makeBitmap(), name: 'second.png' });
  expect(banner.hidden).toBe(true);
  expect(question).toHaveProperty('childrenList', []);
  expect(dataset.asks).toBeUndefined();

  shell.destroy();
});

it('drops the large-picture question when another picture is dropped, even a damaged one', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { shell, banner } = mountWithPicture();
  let refuse!: (error: Error) => void;
  const decode = vi.fn(() => new Promise((_resolve, reject) => { refuse = reject; }));
  vi.stubGlobal('createImageBitmap', decode);

  dropTooLarge();
  await vi.waitFor(() => expect(words(banner)).toContain('Open anyway'), { timeout: 10_000 });
  const damaged = new File(['GIF89a', new Uint8Array([4, 0, 4, 0])], 'damaged.gif');
  document.documentElement.dispatchEvent(Object.assign(new Event('drop'), { dataTransfer: { files: [damaged] } }));
  await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce(), { timeout: 10_000 });
  // Gone while the new one still loads: answering the old question now would open the wrong picture.
  expect(banner.hidden).toBe(true);
  expect(words(banner)).not.toContain('Open anyway');
  refuse(new Error('not a picture'));
  await vi.waitFor(() => expect(words(banner)).toContain('damaged'), { timeout: 10_000 });
  expect(banner.hidden).toBe(false);
  expect(words(banner)).not.toContain('Open anyway');

  shell.destroy();
});

it('asks before a drop or a closed tab loses changes, each question on its own', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { elements, editor, shell, win, banner, send } = mountWithPicture();
  vi.stubGlobal('createImageBitmap', async () => makeBitmap(10000, 6000));
  const leave = () => send(win, 'beforeunload', {}).defaultPrevented;
  const asks = (part: string) => vi.waitFor(() => expect(words(banner)).toContain(part), { timeout: 10_000 });
  const openAnyway = () => elements.findLast((el) => el.textContent === 'Open anyway')!.dispatchEvent(new Event('click'));
  const opened = () => vi.waitFor(() => expect(editor.undoName()).toBeNull(), { timeout: 10_000 });

  expect(leave()).toBe(false);
  editor.commit('Rotate right', makeBitmap());
  expect(leave()).toBe(true);

  dropTooLarge();
  await asks("aren't downloaded yet");
  expect(words(banner)).not.toContain('megapixels');
  openAnyway();
  await asks('60 megapixels');
  openAnyway();
  await opened();
  expect(leave()).toBe(false);

  // A yes covers the changes made by the time it is said, and none after.
  editor.commit('Rotate right', makeBitmap());
  dropTooLarge();
  await asks("aren't downloaded yet");
  editor.commit('Brightness +20', makeBitmap());
  openAnyway();
  await asks('60 megapixels');
  editor.commit('Contrast +10', makeBitmap());
  openAnyway();
  await asks("aren't downloaded yet");
  expect(editor.undoName()).toBe('Contrast +10');
  openAnyway();
  await opened();

  editor.commit('Rotate right', makeBitmap());
  shell.destroy();
  expect(leave()).toBe(false);
  expect(console.error).not.toHaveBeenCalled(); // a question is no failure
});

/** A clipboard that takes the PNG it is handed, and a canvas that makes one. */
function stubClipboard(tools: Tool[] = []) {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const drawn: unknown[] = [];
  vi.stubGlobal('OffscreenCanvas', class {
    getContext() { return { drawImage: (bitmap: unknown) => drawn.push(bitmap) }; }
    async convertToBlob({ type }: { type: string }) { return new Blob(['png'], { type }); }
  });
  const copied: Blob[] = [];
  const write = vi.fn(async (items: { png: Promise<Blob> }[]) => { copied.push(await items[0]!.png); });
  vi.stubGlobal('navigator', { userAgent: 'test', clipboard: { write } });
  vi.stubGlobal('ClipboardItem', class {
    png: Promise<Blob>;
    constructor(items: Record<string, Promise<Blob>>) { this.png = items['image/png']!; }
  });
  const onDownload = vi.fn().mockRejectedValue(new Error('The disk is full.'));
  const mounted = mountWithPicture({ onDownload, tools });
  const { elements, win, banner, send } = mounted;
  Object.assign(win, { getSelection: () => null });
  const copy = async () => {
    const calls = write.mock.calls.length;
    send(win, 'keydown', { key: 'c', ctrlKey: true });
    await new Promise((resolve) => setTimeout(resolve));
    expect(write).toHaveBeenCalledTimes(calls + 1);
  };
  const failDownload = async () => {
    elements.find((el) => el.className.includes('shell-download'))!.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(words(banner)).toContain('disk is full'), { timeout: 10_000 });
  };
  return { ...mounted, write, copied, drawn, copy, onDownload, failDownload };
}

it('keeps the question through a copy, a failed one too, and clears a plain message', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { editor, shell, banner, write, copied, drawn, copy, failDownload } = stubClipboard();

  await failDownload();
  await copy();
  expect(banner.hidden).toBe(true);
  expect(copied.map((blob) => blob.type)).toEqual(['image/png']);
  expect(drawn).toEqual([editor.picture()!.bitmap]);
  editor.commit('Rotate right', makeBitmap());
  await copy();
  expect(editor.isUnsaved()).toBe(false);

  dropTooLarge();
  await vi.waitFor(() => expect(words(banner)).toContain('60 megapixels'), { timeout: 10_000 });
  await copy();
  expect(banner.hidden).toBe(false);
  expect(words(banner)).toContain('Open anyway');

  write.mockRejectedValue(new Error('denied'));
  editor.commit('Rotate right', makeBitmap());
  const rebuilt = vi.spyOn(banner, 'replaceChildren');
  await copy();
  expect(words(banner)).toContain("wouldn't copy");
  expect(words(banner)).toContain('Open anyway');
  expect(rebuilt).not.toHaveBeenCalled(); // or the keyboard leaves the question's button
  expect(editor.isUnsaved()).toBe(true);
  // The plain message goes with the next change; the question waits for its answer.
  editor.commit('Edit', makeBitmap());
  expect(words(banner)).not.toContain("wouldn't copy");
  expect(words(banner)).toContain('Open anyway');

  shell.destroy();
});

it('has the open tool make a change that only shows before a download or a copy, and stops where that fails', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const finish = vi.fn(() => true);
  const probe: Tool = { id: 'probe', name: 'Probe', icon: 'square', group: 'adjust', open: () => Object.assign(() => {}, { finish }) };
  const { editor, elements, shell, write, drawn, copy, onDownload, failDownload } = stubClipboard([probe]);
  const change = () => {
    const bitmap = makeBitmap();
    finish.mockImplementationOnce(() => { editor.commit('Brightness +20', bitmap); return true; });
    return bitmap;
  };
  const opened = editor.picture()!.bitmap;
  await copy();
  expect(finish).not.toHaveBeenCalled();
  shell.selectTool('probe');
  const brighter = change();
  await copy();
  expect(drawn).toEqual([opened, brighter]);
  const darker = change();
  await failDownload();
  expect(onDownload.mock.lastCall![0].bitmap).toBe(darker);

  finish.mockReturnValue(false);
  const calls = write.mock.calls.length;
  elements.find((el) => el.className.includes('shell-download'))!.dispatchEvent(new Event('click'));
  await expect(copy()).rejects.toThrow();
  expect([write.mock.calls.length, onDownload.mock.calls.length]).toEqual([calls, 1]);

  shell.destroy();
});

it('makes a change that waits before its tool closes or another picture opens, and says so when it can\'t', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const order: string[] = [];
  const finish = vi.fn(() => { order.push('finish'); return true; });
  const tool = (id: string): Tool => ({
    id, name: id, icon: 'square', group: 'adjust', open: () => { order.push(`open ${id}`); return Object.assign(() => { order.push(`close ${id}`); }, { finish }); },
  });
  const { editor, elements, shell } = stubClipboard([tool('Crop'), tool('Resize')]);
  const banner = elements.find((el) => el.className === 'shell-error')!;
  shell.selectTool('Crop');
  shell.selectTool('Resize');
  expect(order).toEqual(['open Crop', 'finish', 'close Crop', 'open Resize']);
  expect(banner.hidden).toBe(true);
  shell.selectTool('Crop');
  finish.mockReturnValueOnce(false);
  shell.selectTool('Resize'); // the way out for a picture that is too large
  expect(order.slice(-2)).toEqual(['close Crop', 'open Resize']);
  expect(words(banner)).toContain("so Crop wasn't applied. Resize it first");

  // Not one more change was made; the one that waits is asked about before another picture takes its place.
  finish.mockImplementationOnce(() => { editor.commit('Crop', makeBitmap()); return true; });
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(makeBitmap(4, 4)));
  const next = new File(['GIF89a', new Uint8Array([4, 0, 4, 0])], 'next.gif');
  document.documentElement.dispatchEvent(Object.assign(new Event('drop'), { dataTransfer: { files: [next] } }));
  await vi.waitFor(() => expect(words(banner)).toContain("aren't downloaded yet"), { timeout: 10_000 });
  expect(editor.undoName()).toBe('Crop');
  shell.destroy();
});

it('says nothing about an older picture when a slow copy ends, and leaves a newer message', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { editor, shell, banner, write, copy, failDownload } = stubClipboard();
  let finish!: () => void;
  let refuse!: () => void;
  write.mockImplementation(() => new Promise((resolve, reject) => {
    finish = resolve;
    refuse = () => reject(new Error('denied'));
  }));
  const settled = () => new Promise((resolve) => setTimeout(resolve));

  editor.commit('Rotate left', makeBitmap()); // the picture as it was opened counts as saved anyway
  await copy();
  editor.commit('Rotate right', makeBitmap());
  await failDownload();
  finish();
  await settled();
  expect(words(banner)).toContain('disk is full');
  // The copy has the picture as it was when it was asked for.
  expect(editor.isUnsaved()).toBe(true);
  editor.undo();
  expect(editor.isUnsaved()).toBe(false);

  await copy();
  editor.open({ bitmap: makeBitmap(), name: 'another.png' });
  refuse();
  await settled();
  expect(banner.hidden).toBe(true);

  // Asked again: the first one's failure is over, the last one's is said.
  await copy();
  const refuseFirst = refuse;
  await copy();
  refuseFirst();
  await settled();
  expect(banner.hidden).toBe(true);
  refuse();
  await settled();
  expect(words(banner)).toContain("wouldn't copy");

  shell.destroy();
});

it('draws only what is on screen, at the screen\'s pixel density, and not again for progress or a backdrop', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { elements, editor, shell, win, send } = mountWithPicture({ bitmap: makeBitmap(10000, 6000) });
  const draws: number[][] = [];
  const context = { clearRect() {}, drawImage: (_bitmap: unknown, ...box: number[]) => draws.push(box) };
  Object.assign(elements.find((el) => el.className === 'shell-canvas')!, { getContext: () => context });
  Object.assign(win, { devicePixelRatio: 2 });

  shell.redraw();
  // Fit: the whole picture in 800 of the stage's 848 px, twice as many pixels on this screen.
  expect(draws.pop()).toEqual([0, 0, 10000, 6000, 0, 0, 1600, 960]);

  // 100%: the pixels in the middle of the picture, one for each of the stage's 1696×1296 on this screen, and none around them.
  send(win, 'keydown', { key: '1', ctrlKey: true });
  expect(draws.pop()).toEqual([4152, 2352, 1696, 1296, 0, 0, 1696, 1296]);

  draws.length = 0;
  editor.setBusy('Downloading the model, 40 MB of 98 MB');
  editor.setBackdrop({ kind: 'colour', colour: '#000000' });
  expect(draws).toEqual([]);
  editor.commit('Edit', makeBitmap(10000, 6000));
  expect(draws).toHaveLength(1);

  shell.destroy();
});

it.each([0.8, 1, 2, 2.625])('shows each picture pixel on one of the screen at 100%%, at a density of %d', (density) => {
  const { elements, shell, win, zoomLabel, send } = mountWithPicture();
  Object.assign(win, { devicePixelRatio: density });
  const canvas = elements.find((el) => el.className === 'shell-canvas') as unknown as HTMLCanvasElement;

  send(win, 'keydown', { key: '1', ctrlKey: true });
  expect([canvas.width, canvas.height]).toEqual([400, 300]);
  expect(Number.parseFloat(canvas.style.width)).toBeCloseTo(400 / density, 6);
  expect(zoomLabel.textContent).toBe('100%');
  send(win, 'keydown', { key: '+', ctrlKey: true });
  expect([canvas.width, zoomLabel.textContent]).toEqual([500, '125%']);
  send(win, 'keydown', { key: '-', ctrlKey: true });
  expect([canvas.width, zoomLabel.textContent]).toEqual([400, '100%']);

  shell.destroy();
  vi.unstubAllGlobals();
});

it("draws to the stage's edges as the browser rounds them, so the thinnest picture shows at each", ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { elements, editor, shell, win, viewport, send } = mountWithPicture({ bitmap: makeBitmap(4000, 3000) });
  const canvas = elements.find((el) => el.className === 'shell-canvas') as unknown as HTMLCanvasElement;
  const place = (devicePixelRatio: number, left: number, top: number, width: number, height: number) => {
    Object.assign(win, { devicePixelRatio });
    // clientWidth rounds to whole CSS pixels.
    Object.assign(viewport, {
      clientWidth: Math.round(width), clientHeight: Math.round(height), getBoundingClientRect: () => ({ left, top, width, height }),
    });
  };
  place(3, 0, 0, 400.4, 300.2);
  send(win, 'keydown', { key: '1', ctrlKey: true });
  expect([canvas.width, canvas.height]).toEqual([1201, 901]);

  // 670.5 screen pixels round up, also when the browser's numbers come out a digit short.
  place(0.9, 0, 0, 1000, 744.999996);
  send(win, 'keydown', { key: '1', ctrlKey: true });
  expect([canvas.width, canvas.height]).toEqual([900, 671]);

  // A browser zoomed out to 80%: the stage goes from 44.8 to 600.4 on the screen, and gets the 555 pixels from 45 on.
  place(0.8, 0, 56, 1000, 694.5);
  editor.open({ bitmap: makeBitmap(10_000, 1), name: 'line.png' });
  const wheel = (deltaY: number) => send(viewport, 'wheel', { deltaX: 0, deltaY, deltaMode: 0, clientX: 500, clientY: 300 });
  const row = () => {
    const [, y] = canvas.style.transform.match(/, (.+)px\)/)!;
    return Number(y) * 0.8;
  };
  send(win, 'keydown', { key: '+', ctrlKey: true });
  wheel(-5000);
  expect(canvas.height).toBe(1);
  expect(row()).toBeCloseTo(554, 6);
  wheel(5000);
  expect(canvas.height).toBe(1);
  expect(row()).toBeCloseTo(0, 6);

  shell.destroy();
});

it('shows single pixels above 400%, counted on the screen', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { elements, shell, win, zoomLabel, send } = mountWithPicture();
  Object.assign(win, { devicePixelRatio: 2 });
  const context = { clearRect() {}, drawImage() {}, imageSmoothingEnabled: true };
  Object.assign(elements.find((el) => el.className === 'shell-canvas')!, { getContext: () => context });
  shell.redraw();
  expect([zoomLabel.textContent, context.imageSmoothingEnabled]).toEqual(['400%', true]);
  send(win, 'keydown', { key: '+', ctrlKey: true });
  expect([zoomLabel.textContent, context.imageSmoothingEnabled]).toEqual(['600%', false]);

  shell.destroy();
});

it('zooms on Ctrl+wheel, moves a zoomed picture on a plain wheel, and never lets the wheel through', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { shell, viewport, zoomLabel, send } = mountWithPicture();
  const wheel = (init: object) =>
    send(viewport, 'wheel', { deltaX: 0, deltaY: 0, deltaMode: 0, clientX: 424, clientY: 324, ...init });
  const origin = () => shell.pictureToScreen({ x: 0, y: 0 });

  expect(wheel({ deltaX: 50, deltaY: 30 }).defaultPrevented).toBe(true);
  expect(origin()).toEqual({ x: 24, y: 24 });

  expect(wheel({ deltaY: -80, ctrlKey: true }).defaultPrevented).toBe(true);
  expect(zoomLabel.textContent).toBe('275%');

  const before = origin();
  expect(wheel({ deltaX: 50, deltaY: 30 }).defaultPrevented).toBe(true);
  expect(origin().x).toBeCloseTo(before.x - 50, 6);
  expect(origin().y).toBeCloseTo(before.y - 30, 6);
  wheel({ deltaX: -1, deltaY: -2, deltaMode: 1 });
  expect(origin().x).toBeCloseTo(before.x - 50 + 16, 6);
  expect(origin().y).toBeCloseTo(before.y - 30 + 32, 6);
  expect(zoomLabel.textContent).toBe('275%');

  shell.destroy();
});

it('moves the picture on a left-button drag while Space is held', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { createElement, shell, win, viewport, send } = mountWithPicture();
  const space = Object.assign(new Event('keydown', { cancelable: true }), { code: 'Space', key: ' ' });
  Object.defineProperty(space, 'target', { value: createElement('body') });
  win.dispatchEvent(space);

  send(viewport, 'pointerdown', { pointerType: 'mouse', pointerId: 1, button: 0, clientX: 100, clientY: 100 });
  send(viewport, 'pointermove', { pointerType: 'mouse', pointerId: 1, clientX: 140, clientY: 130 });
  expect(shell.pictureToScreen({ x: 0, y: 0 })).toEqual({ x: 64, y: 54 });

  shell.destroy();
});

it("does what the zoom menu's Fit and 100% rows say", ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { elements, shell, zoomLabel } = mountWithPicture();
  const row = (label: string) =>
    elements.find((el) => el.className === 'shell-menu-item' && el.childrenList[0] === label)!;

  row('100%').dispatchEvent(new Event('click'));
  expect(zoomLabel.textContent).toBe('100%');
  row('Fit').dispatchEvent(new Event('click'));
  expect(zoomLabel.textContent).toBe('200%');

  shell.destroy();
});

it('returns to Fit after a pinch that ends at or under it, and not after a larger one', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { shell, win, viewport, zoomLabel, send } = mountWithPicture();
  const pinch = (from: number, to: number) => {
    const touch = (target: EventTarget, type: string, pointerId: number, clientX: number) =>
      send(target, type, { pointerType: 'touch', pointerId, clientX, clientY: 300 });
    touch(viewport, 'pointerdown', 1, 100);
    touch(viewport, 'pointerdown', 2, 100 + from);
    touch(viewport, 'pointermove', 2, 100 + to);
    touch(win, 'pointerup', 2, 100 + to);
    touch(win, 'pointerup', 1, 100);
  };
  // A re-fitting view follows the stage as it narrows; a fixed one keeps its zoom.
  const narrowed = () => {
    Object.assign(viewport, { clientWidth: 448 });
    win.dispatchEvent(new Event('resize'));
    const label = zoomLabel.textContent;
    Object.assign(viewport, { clientWidth: 848 });
    win.dispatchEvent(new Event('resize'));
    return label;
  };

  pinch(200, 100); // under Fit
  expect(zoomLabel.textContent).toBe('200%');
  expect(narrowed()).toBe('100%');

  pinch(200, 202); // 1% over Fit
  expect(zoomLabel.textContent).toBe('200%');
  expect(narrowed()).toBe('100%');

  pinch(200, 300);
  expect(zoomLabel.textContent).toBe('300%');
  expect(narrowed()).toBe('300%');

  shell.destroy();
});

it('never lets a sideways swipe go Back while a picture is open, but the rail still scrolls', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { createElement, elements, win } = setupShellDom();
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [] });
  const rail = elements.find((el) => el.className === 'shell-rail')!;
  const swipe = (deltaX: number, deltaY: number, target: EventTarget = win) => {
    const event = Object.assign(new Event('wheel', { cancelable: true }), { deltaX, deltaY });
    Object.defineProperty(event, 'target', { value: target });
    win.dispatchEvent(event);
    return event.defaultPrevented;
  };

  const page = document.documentElement.style;

  expect(swipe(-40, 3)).toBe(false); // nothing to lose yet: Back works
  expect(page.overscrollBehaviorX).toBe('');
  editor.open({ bitmap: makeBitmap(), name: 'first.png' });
  expect(page.overscrollBehaviorX).toBe('none'); // a finger's swipe
  expect(swipe(-40, 3)).toBe(true);
  expect(swipe(3, -40)).toBe(false); // a panel still scrolls up and down

  rail.scrollLeft = 0;
  expect(swipe(40, 0)).toBe(true);
  expect(rail.scrollLeft).toBe(0);
  expect(swipe(40, 0, rail)).toBe(true); // Safari goes Back at the rail's end otherwise
  expect(rail.scrollLeft).toBe(40);

  shell.destroy();
  expect(swipe(-40, 3)).toBe(false);
  expect(page.overscrollBehaviorX).toBe('');
});

it('tells a tool when more of the picture shows, though zoom and place stay', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { createElement, elements, win } = setupShellDom();
  const editor = createEditor();
  let seen: string[] = [];
  const tool: Tool = {
    id: 'crop', name: 'Crop', icon: 'crop', group: 'canvas',
    open: (_panel, _editor, view) => view.onViewChange(() => seen.push(view.overlay.style.width!)),
  };
  const shell = mountShell(createElement(), { editor, tools: [tool] });
  const viewport = elements.find((el) => el.className === 'shell-viewport')!;
  editor.open({ bitmap: makeBitmap(4000, 3000), name: 'large.png' });
  shell.selectTool('crop');
  win.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: '1', ctrlKey: true }));
  seen = [];

  Object.assign(viewport, { clientWidth: 900 });
  win.dispatchEvent(new Event('resize'));
  expect(seen).toEqual(['900px']);
  win.dispatchEvent(new Event('resize'));
  expect(seen).toEqual(['900px']); // nothing changed, nothing said
  // Half as wide and high on a screen twice as dense: as many screen pixels, and a quarter of the picture.
  Object.assign(win, { devicePixelRatio: 2 });
  Object.assign(viewport, { clientWidth: 450, clientHeight: 324 });
  win.dispatchEvent(new Event('resize'));
  expect(seen).toEqual(['900px', '450px']);

  shell.destroy();
});

it('stays fitted after a zoom that changes nothing, at any density', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { editor, shell, win, viewport, send } = mountWithPicture();
  const expectFitted = (width: number) => {
    const resize = (clientWidth: number) => {
      Object.assign(viewport, { clientWidth });
      win.dispatchEvent(new Event('resize'));
    };
    resize(648);
    // Fitted again, up to its margin of 24 px. A view of its own would keep its 800 px.
    expect(Math.abs(shell.pictureToScreen({ x: width, y: 0 }).x - 624)).toBeLessThan(2);
    resize(848);
  };

  editor.open({ bitmap: makeBitmap(10_000, 6000), name: 'panorama.jpg' });
  send(win, 'keydown', { key: '-', ctrlKey: true }); // at 8% there is nowhere to go
  expectFitted(10_000);

  // A pinch on a trackpad that hasn't moved. These zooms come back from screen pixels with another last digit.
  for (const [devicePixelRatio, width] of [[0.9, 1111], [1.1, 1666], [2.625, 1814], [3, 1000]] as const) {
    Object.assign(win, { devicePixelRatio });
    editor.open({ bitmap: makeBitmap(width, 600), name: 'wide.jpg' });
    send(viewport, 'wheel', { deltaX: 0, deltaY: 0, deltaMode: 0, clientX: 424, clientY: 324, ctrlKey: true });
    expectFitted(width);
  }

  shell.destroy();
});

it('says Save on Android and takes Back only for the frontmost tool panel', async ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { createElement, elements } = setupShellDom();
  document.documentElement.dataset.phone = 'android';
  vi.resetModules();
  const close = vi.fn();
  const tool: Tool = { id: 'probe', name: 'Probe', icon: 'square', group: 'canvas', open: () => close };
  const shell = (await import('./shell')).mountShell(createElement(), { editor: createEditor(), tools: [tool] });
  const button = elements.find(el => el.className.includes('shell-download'))!;
  expect([words(button), button.getAttribute('aria-label')]).toEqual(['Save', 'Save']);
  const back = () => document.dispatchEvent(new Event('phone-back', { cancelable: true }));
  shell.selectTool(tool.id);
  Object.assign(document, { querySelector: () => createElement('dialog') });
  expect(back()).toBe(true);
  Object.assign(document, { querySelector: () => null, querySelectorAll: () => [{ matches: () => true }] });
  expect(back()).toBe(true);
  expect(close).not.toHaveBeenCalled();
  Object.assign(document, { querySelectorAll: () => [] });
  // An open menu is in front of the tool's panel.
  const named = (className: string) => elements.find(el => el.className === className && el.getAttribute('aria-label') === 'Settings')!;
  const settings = named('button button-icon');
  const menu = named('shell-menu');
  settings.dispatchEvent(new Event('click'));
  expect(menu.hidden).toBe(false);
  expect(back()).toBe(false);
  expect([menu.hidden, close.mock.calls.length]).toEqual([true, 0]);
  expect(back()).toBe(false);
  expect(close).toHaveBeenCalledOnce();
  expect(back()).toBe(true);
  shell.destroy();
});

it.each([undefined, 'ios'])('shows the pages about the app without leaving the editor (%s)', async (phone) => {
  onTestFinished(() => { vi.doUnmock('./page-sheet'); vi.unstubAllGlobals(); });
  const { createElement, elements } = setupShellDom();
  if (phone) document.documentElement.dataset.phone = phone;
  vi.resetModules();
  const openPageSheet = vi.fn();
  vi.doMock('./page-sheet', () => ({ openPageSheet }));
  const shell = (await import('./shell')).mountShell(createElement(), { editor: createEditor(), tools: [] });
  const links = elements.filter(el => el.className === 'shell-menu-item' && el.getAttribute('role') === 'menuitem' && 'href' in el) as unknown as HTMLAnchorElement[];
  expect(links.map(link => [words(link), link.href])).toEqual([['About hubnx Photo', '/about/'], ['Privacy', '/privacy/']]);
  for (const link of links) {
    const press = new Event('click', { cancelable: true });
    link.dispatchEvent(press);
    expect([press.defaultPrevented, link.target]).toEqual(phone ? [true, undefined] : [false, '_blank']);
  }
  expect(openPageSheet.mock.calls).toEqual(phone ? [['/about/', 'About hubnx Photo'], ['/privacy/', 'Privacy']] : []);
  shell.destroy();
});

it('asks before a picture that comes late takes a change with it that was set meanwhile', async () => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const finish = vi.fn(() => true);
  const light: Tool = { id: 'light', name: 'Light', icon: 'square', group: 'adjust', open: () => Object.assign(() => {}, { finish }) };
  const { editor, elements, shell } = stubClipboard([light]);
  Object.assign(document, { querySelectorAll: () => [] });
  vi.stubGlobal('createImageBitmap', async () => makeBitmap());
  shell.selectTool('light');
  let arrive!: (file: File) => void;
  const coming = shell.openPicture(new Promise((done) => { arrive = done; }));
  const brighter = makeBitmap();
  finish.mockImplementationOnce(() => { editor.commit('Brightness +30', brighter); return true; });
  arrive(new File(['GIF89a'], 'late.gif'));
  await coming;
  expect(editor.picture()?.bitmap).toBe(brighter);
  expect(words(elements.find(el => el.className === 'shell-error')!)).toContain('Open anyway');
  shell.destroy();
});

it('opens a picture another app hands over, over whatever stands there, and never loses changes without asking', async () => {
  onTestFinished(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const { createElement, elements } = setupShellDom();
  vi.stubGlobal('createImageBitmap', async () => makeBitmap());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const dialog = { close: vi.fn() };
  Object.assign(document, { querySelectorAll: (what: string) => (what === 'dialog[open]' ? [dialog] : []) });
  const editor = createEditor();
  const shell = mountShell(createElement(), { editor, tools: [] });
  const picture = (name: string) => Promise.resolve(new File(['GIF89a'], name));

  await shell.openPicture(picture('first.gif'));
  expect(editor.picture()?.name).toBe('first.gif');
  expect(dialog.close).toHaveBeenCalledOnce();

  await shell.openPicture(Promise.reject(new Error('gone')));
  const banner = elements.find(el => el.className === 'shell-error')!;
  expect(words(banner)).toContain("Photo couldn't read this picture. Open it from here instead.");

  // The newest one stays, however slow the one before it, and so does the word on it.
  let arrive!: (file: File) => void;
  const slow = shell.openPicture(new Promise((done) => { arrive = done; }));
  let fail!: (error: Error) => void;
  const lost = shell.openPicture(new Promise((_, failed) => { fail = failed; }));
  await shell.openPicture(picture('newest.gif'));
  arrive(await picture('older.gif'));
  fail(new Error('gone'));
  await Promise.all([slow, lost]);
  expect(editor.picture()?.name).toBe('newest.gif');
  expect(banner.hidden).toBe(true);

  editor.commit('Edit', makeBitmap());
  await shell.openPicture(picture('second.gif'));
  expect(editor.picture()?.name).toBe('newest.gif');
  expect(words(banner)).toContain('Open anyway');
  shell.destroy();
});

it('keeps an upright phone\'s layout while its keyboard takes half the window, and turns with the phone', ({ onTestFinished }) => {
  onTestFinished(() => { vi.unstubAllGlobals(); });
  const { elements, createElement, win } = setupShellDom();
  const matchMedia = (query: string) => Object.assign(new EventTarget(), { matches: query === '(pointer: coarse)' });
  Object.assign(win, { innerWidth: 360, innerHeight: 568, matchMedia });
  const shell = mountShell(createElement('div'), { editor: createEditor(), tools: [] });
  const { dataset } = elements.find((el) => el.className === 'shell')!;
  const scrollIntoView = vi.fn();
  const after = (innerWidth: number, innerHeight: number, tagName = 'INPUT', inFront = true) => {
    Object.assign(win, { innerWidth, innerHeight });
    Object.assign(document, { activeElement: { tagName, type: 'number', scrollIntoView }, hasFocus: () => inFront });
    win.dispatchEvent(new Event('resize'));
    return [dataset.layout, dataset.keyboard];
  };
  expect(dataset.layout).toBe('narrow');
  expect(after(360, 305)).toEqual(['narrow', 'up']);
  expect(scrollIntoView).toHaveBeenCalledOnce(); // the lower panel would cut the field off
  expect(after(360, 280)).toEqual(['narrow', 'up']); // its row of suggested words came too
  expect(after(360, 568)).toEqual(['narrow', undefined]); // closed by the phone's own back: the field keeps the focus
  // One that opens and closes in steps, its field left before the last ones.
  expect([after(360, 468), after(360, 400), after(360, 305)]).toEqual([['narrow', undefined], ['narrow', 'up'], ['narrow', 'up']]);
  expect([after(360, 400, 'BODY'), after(360, 568, 'BODY')]).toEqual([['narrow', 'up'], ['narrow', undefined]]);
  // The phone turned with its keyboard open.
  expect([after(360, 305), after(568, 150), after(568, 360)]).toEqual([['narrow', 'up'], ['sideways-phone', undefined], ['sideways-phone', undefined]]);
  // A screen shared with another app: another window has the focus, whatever field had it here.
  expect([after(360, 568), after(360, 305, 'INPUT', false)]).toEqual([['narrow', undefined], ['sideways-phone', undefined]]);
  shell.destroy();
});
