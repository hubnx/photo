import { unzipSync, ZipPassThrough } from 'fflate';
import * as models from '@hubnx/picture-models';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { count } from '../../core/count';
import { createEditor } from '../../core/editor';
import type { View } from '../../core/types';
import { mountShell } from '../../shell/shell';
import { tools } from '../index';

vi.mock('../../core/count', () => ({ count: vi.fn() }));
vi.mock('@hubnx/picture-models', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@hubnx/picture-models')>();
  return {
    ...actual,
    removeBackground: vi.fn(),
  };
});

import {
  PictureModelsError,
  removeBackground,
  type Mask,
  type Progress,
} from '@hubnx/picture-models';
import {
  describeError,
  FIRST_RUN_NOTICE,
  formatBatchStatus,
  formatProgress,
  STEP_NAME,
  ZipError,
} from './messages';
import { runBatchRemoveBackground, runRemoveBackground } from './runner';
import {
  currentMask,
  customBackdropColor,
  hasMaskFor,
  hasModelDownloaded,
  onMaskChange,
  resetRemoveBackgroundState,
} from './state';
import { removeBackgroundTool } from './index';
import { createZipWriter, uniqueZipEntryName } from './zip';

const mockedRemoveBackground = vi.mocked(removeBackground);

interface FakeBitmap {
  id: string;
  width: number;
  height: number;
  closed: boolean;
  close(): void;
}

function makeBitmap(id: string, width = 100, height = 80): ImageBitmap & FakeBitmap {
  const bitmap: FakeBitmap = {
    id,
    width,
    height,
    closed: false,
    close() {
      bitmap.closed = true;
    },
  };
  return bitmap as unknown as ImageBitmap & FakeBitmap;
}

function makeMask(width = 100, height = 80, fill = 255): Mask {
  const values = new Uint8ClampedArray(width * height);
  values.fill(fill);
  return { width, height, values };
}

function makeFile(name: string): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });
}

interface StubElement extends EventTarget {
  tagName: string;
  id: string;
  className: string;
  type: string;
  value: string;
  textContent: string;
  hidden: boolean;
  disabled: boolean;
  tabIndex: number;
  title: string;
  htmlFor: string;
  accept: string;
  multiple: boolean;
  style: Record<string, string>;
  dataset: Record<string, string>;
  children: StubElement[];
  parentElement: StubElement | null;
  lastElementChild: StubElement | null;
  classList: {
    add(...names: string[]): void;
    remove(...names: string[]): void;
    toggle(name: string, force?: boolean): void;
    contains(name: string): boolean;
  };
  setAttribute(name: string, value: string): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  append(...nodes: Array<StubElement | string>): void;
  appendChild(node: StubElement): StubElement;
  replaceChildren(...nodes: Array<StubElement | string>): void;
  before(...nodes: Array<StubElement | string>): void;
  after(...nodes: Array<StubElement | string>): void;
  remove(): void;
  contains(node: unknown): boolean;
  querySelectorAll(selector: string): StubElement[];
  matches(): boolean;
  closest(): null;
  getClientRects(): unknown[];
  getBoundingClientRect(): { left: number; top: number; width: number; height: number };
  focus(): void;
  scrollIntoView(): void;
  click(): void;
  getContext(): null;
}

function setupDom() {
  const allElements: StubElement[] = [];

  const createStub = (tag: string): StubElement => {
    const attrs = new Map<string, string>();
    const classes = new Set<string>();
    const el = Object.assign(new EventTarget(), {
      tagName: tag.toUpperCase(),
      id: '',
      type: '',
      value: '',
      textContent: '',
      hidden: false,
      disabled: false,
      tabIndex: 0,
      title: '',
      htmlFor: '',
      accept: '',
      multiple: false,
      style: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      children: [] as StubElement[],
      parentElement: null as StubElement | null,
      classList: {
        add(...names: string[]) {
          for (const n of names) classes.add(n);
        },
        remove(...names: string[]) {
          for (const n of names) classes.delete(n);
        },
        toggle(name: string, force?: boolean) {
          const on = force ?? !classes.has(name);
          if (on) classes.add(name);
          else classes.delete(name);
        },
        contains(name: string) {
          return classes.has(name);
        },
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
        if (name === 'class') el.className = value;
      },
      getAttribute(name: string) {
        return attrs.get(name) ?? null;
      },
      removeAttribute(name: string) {
        attrs.delete(name);
      },
      append(...nodes: Array<StubElement | string>) {
        for (const node of nodes) {
          if (typeof node === 'string') continue;
          node.parentElement = el;
          el.children.push(node);
        }
      },
      appendChild(node: StubElement) {
        node.parentElement = el;
        el.children.push(node);
        return node;
      },
      replaceChildren(...nodes: Array<StubElement | string>) {
        el.children = [];
        el.append(...nodes);
      },
      before() {},
      after() {},
      remove() {
        if (!el.parentElement) return;
        el.parentElement.children = el.parentElement.children.filter((c) => c !== el);
        el.parentElement = null;
      },
      contains(target: unknown): boolean {
        if (target === el) return true;
        return el.children.some((child) => child.contains(target));
      },
      querySelectorAll() {
        return [];
      },
      matches: () => false,
      closest: () => null,
      getClientRects: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 0, height: 0 }),
      scrollIntoView() {},
      focus() {},
      click() {
        el.dispatchEvent(new Event('click'));
      },
      getContext: () => null,
    }) as unknown as StubElement;
    Object.defineProperties(el, {
      lastElementChild: {
        get(): StubElement | null {
          return el.children.at(-1) ?? null;
        },
      },
      className: {
        get(): string {
          return Array.from(classes).join(' ');
        },
        set(val: string) {
          classes.clear();
          for (const token of val.split(/\s+/).filter(Boolean)) classes.add(token);
        },
      },
    });
    allElements.push(el);
    return el;
  };

  const docRoot = createStub('html');
  const body = createStub('body');
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), {
      documentElement: docRoot,
      body,
      createElement: (tag: string) => createStub(tag),
      createElementNS: (_ns: string, tag: string) => createStub(tag),
    }),
  );
  vi.stubGlobal(
    'window',
    Object.assign(new EventTarget(), {
      innerWidth: 1280,
      innerHeight: 800,
      matchMedia: () => Object.assign(new EventTarget(), { matches: true }),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    }),
  );
  vi.stubGlobal('history', { state: null, replaceState() {} });
  vi.stubGlobal(
    'MutationObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );

  return {
    allElements,
    createStub,
    cleanup() {
      vi.unstubAllGlobals();
    },
  };
}

function openToolPanel(dom: ReturnType<typeof setupDom>, editor: ReturnType<typeof createEditor>, tool = removeBackgroundTool) {
  const panel = dom.createStub('div') as unknown as HTMLElement;
  const close = tool.open(panel, editor, {} as View) as () => void;
  const byClass = (name: string) => dom.allElements.find((el) => el.classList.contains(name))!;
  return { panel, byClass, close };
}

/** Picks files on the panel's batch input, as the file chooser would. */
function chooseFiles(dom: ReturnType<typeof setupDom>, names: string[]) {
  const input = dom.allElements.find((el) => el.tagName === 'INPUT' && el.type === 'file')!;
  Object.assign(input, { files: names.map(makeFile) });
  input.dispatchEvent(new Event('change'));
}

/** Counts how often an element's words are written: a screen reader reads them out each time. */
function countWrites(element: object) {
  const count = { writes: 0 };
  let words = '';
  Object.defineProperty(element, 'textContent', {
    get: () => words,
    set: (value: string) => {
      words = value;
      count.writes++;
    },
  });
  return count;
}

/** Stands in for the browser's decoder and PNG encoder, and records each download clicked. */
function stubBatchBrowser(badFiles: string[] = []) {
  vi.stubGlobal('createImageBitmap', async (file: File) => {
    if (badFiles.includes(file.name)) throw new Error('cannot decode');
    return makeBitmap(file.name);
  });
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return { drawImage() {} };
      }
      async convertToBlob() {
        return new Blob([new Uint8Array([1])], { type: 'image/png' });
      }
    },
  );
  const blobs: Blob[] = [];
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    blobs.push(blob as Blob);
    return 'blob:zip';
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const clicked: string[] = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const element = create(tag);
    if (tag === 'a') {
      element.addEventListener('click', () => clicked.push((element as HTMLAnchorElement).download));
    }
    return element;
  });
  return { blobs, clicked };
}

const cutOut = async () => ({ cutout: makeBitmap('out'), mask: makeMask() });
/** The worker says this once the model has arrived, before any result. */
const RUNNING: Progress = { job: 'remove-background', stage: 'running' };

beforeEach(() => {
  resetRemoveBackgroundState();
  mockedRemoveBackground.mockReset();
  vi.mocked(count).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('remove-background tool registration', () => {
  it('registers with the required id, name, group, and Lucide icon', () => {
    expect(removeBackgroundTool.id).toBe('remove-background');
    expect(removeBackgroundTool.name).toBe('Remove background');
    expect(removeBackgroundTool.group).toBe('jobs');
    expect(removeBackgroundTool.icon).toBe('eraser');
    expect(tools).toContain(removeBackgroundTool);
  });
});

describe('first-run download size line', () => {
  it('treats the bundled model as present and never suggests a download', () => {
    vi.spyOn(models, 'modelsAreBundled').mockReturnValue(true);
    const { byClass, close } = openToolPanel(setupDom(), createEditor());
    expect(hasModelDownloaded()).toBe(true);
    expect(byClass('rb-notice').hidden).toBe(true);
    expect(describeError(new PictureModelsError('download-failed', 'missing')).message).not.toMatch(/download/i);
    close();
  });

  it('states the 98 MB one-time offline download before the first run', () => {
    expect(FIRST_RUN_NOTICE).toBe('Downloads 98 MB once, then works offline.');
    expect(hasModelDownloaded()).toBe(false);
  });

  it('shows the first-run notice until the model arrives, except while an error is showing', async () => {
    const dom = setupDom();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('orig'), name: 'portrait.jpg' });
    const { byClass, close } = openToolPanel(dom, editor);
    const [notice, errorBox, runButton] = [byClass('rb-notice'), byClass('rb-error'), byClass('rb-run')];
    expect(notice.hidden).toBe(false);

    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedRemoveBackground.mockRejectedValueOnce(
      new PictureModelsError('download-failed', 'network down'),
    );
    runButton.click();
    await vi.waitFor(() => expect(errorBox.hidden).toBe(false), { timeout: 10_000 });
    expect(notice.hidden).toBe(true);
    expect(hasModelDownloaded()).toBe(false);

    // Another picture clears the error, and the model has still not arrived.
    editor.open({ bitmap: makeBitmap('second'), name: 'second.jpg' });
    expect(errorBox.hidden).toBe(true);
    expect(notice.hidden).toBe(false);

    // It arrives, and this picture has no subject: the download is done all the same.
    let arrivedHalfway: boolean | undefined;
    mockedRemoveBackground.mockImplementationOnce(async (_picture, options) => {
      options?.onProgress?.({ job: 'remove-background', stage: 'downloading', loadedBytes: 1, totalBytes: 2 });
      arrivedHalfway = hasModelDownloaded();
      options?.onProgress?.(RUNNING);
      throw new PictureModelsError('empty-mask', 'blank');
    });
    runButton.click();
    await vi.waitFor(() => expect(errorBox.hidden).toBe(false), { timeout: 10_000 });
    expect(arrivedHalfway).toBe(false);
    editor.open({ bitmap: makeBitmap('third'), name: 'third.jpg' });
    expect(errorBox.hidden).toBe(true);
    expect(notice.hidden).toBe(true);
    close();
  });
});

describe('single-picture background removal', () => {
  it('commits the cut-out as "Remove background", keeps the mask, and reports progress via editor.setBusy', async () => {
    vi.useFakeTimers();
    const editor = createEditor();
    const original = makeBitmap('orig');
    const cutout = makeBitmap('cutout');
    const mask = makeMask(100, 80, 200);
    editor.open({ bitmap: original, name: 'beach.jpg' });

    const busyMessages: Array<string | null> = [];
    editor.onChange(() => {
      busyMessages.push(editor.busy());
    });

    mockedRemoveBackground.mockImplementationOnce(async (_picture, options) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      options?.onProgress?.({
        job: 'remove-background',
        stage: 'downloading',
        loadedBytes: 40_000_000,
        totalBytes: 98_000_000,
      });
      options?.onProgress?.({
        job: 'remove-background',
        stage: 'preparing',
      });
      options?.onProgress?.({
        job: 'remove-background',
        stage: 'running',
      });
      return { cutout, mask };
    });

    const pending = runRemoveBackground(editor);
    await vi.advanceTimersByTimeAsync(299);
    expect(busyMessages).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result).toEqual({ cutout, mask });
    expect(editor.undoName()).toBe(STEP_NAME);
    expect(editor.undoName()).toBe('Remove background');
    expect(editor.picture()?.bitmap).toBe(cutout);
    expect(currentMask()).toBe(mask);
    expect(editor.busy()).toBeNull();

    expect(busyMessages).toContain('Downloading the model, 40 MB of 98 MB');
    expect(busyMessages).toContain('Preparing the model…');
    expect(busyMessages).toContain('Removing background…');
    expect(busyMessages.at(-1)).toBeNull();
  });

  it('does not call editor.setBusy before 300 ms for single-picture or batch runs', async () => {
    vi.useFakeTimers();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('fast'), name: 'fast.png' });
    const setBusy = vi.spyOn(editor, 'setBusy');

    mockedRemoveBackground.mockImplementationOnce(
      () => new Promise((r) => setTimeout(() => r({ cutout: makeBitmap('out'), mask: makeMask() }), 200)),
    );
    const fastSingle = runRemoveBackground(editor);
    await vi.advanceTimersByTimeAsync(299);
    await fastSingle;
    expect(setBusy).not.toHaveBeenCalled();

    let resolveBatch!: (value: { cutout: ImageBitmap; mask: Mask }) => void;
    mockedRemoveBackground.mockImplementationOnce(() => new Promise((r) => { resolveBatch = r; }));
    const slowBatch = runBatchRemoveBackground([makeFile('a.jpg'), makeFile('b.jpg')], editor, {
      decodeFile: async (file) => makeBitmap(file.name),
      encodePng: async () => new Blob([new Uint8Array([1])], { type: 'image/png' }),
    });
    await vi.advanceTimersByTimeAsync(299);
    expect(setBusy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(setBusy).toHaveBeenCalledWith('Picture 1 of 2: Removing background…');
    mockedRemoveBackground.mockResolvedValueOnce({ cutout: makeBitmap('b-out'), mask: makeMask() });
    resolveBatch({ cutout: makeBitmap('a-out'), mask: makeMask() });
    await slowBatch;
    expect(editor.busy()).toBeNull();
  });

  it('formats progress stages with bytes and batch position', () => {
    const downloading: Progress = {
      job: 'remove-background',
      stage: 'downloading',
      loadedBytes: 4_500_000,
      totalBytes: 98_500_000,
    };
    expect(formatProgress(downloading)).toBe('Downloading the model, 4.5 MB of 99 MB');
    expect(formatProgress(downloading, { index: 2, total: 5 })).toBe(
      'Picture 2 of 5: Downloading the model, 4.5 MB of 99 MB',
    );
    expect(
      formatProgress({ job: 'remove-background', stage: 'downloading', loadedBytes: 12_000_000 }),
    ).toBe('Downloading the model, 12 MB');
    expect(formatProgress({ job: 'remove-background', stage: 'downloading' })).toBe(
      'Downloading the model…',
    );
    expect(formatProgress({ job: 'remove-background', stage: 'preparing' })).toBe(
      'Preparing the model…',
    );
    expect(formatProgress({ job: 'remove-background', stage: 'running' })).toBe(
      'Removing background…',
    );
  });
});

describe('cancel via AbortSignal', () => {
  it('passes AbortSignal to removeBackground, commits nothing, and clears busy state on cancel', async () => {
    const editor = createEditor();
    const original = makeBitmap('orig');
    editor.open({ bitmap: original, name: 'cat.jpg' });

    const controller = new AbortController();
    mockedRemoveBackground.mockImplementationOnce((_picture, options) => {
      return new Promise((_resolve, reject) => {
        expect(options?.signal).toBe(controller.signal);
        options?.signal?.addEventListener('abort', () => {
          reject(new PictureModelsError('cancelled', 'aborted by user'));
        });
      });
    });

    const pending = runRemoveBackground(editor, { signal: controller.signal });
    controller.abort();

    const result = await pending;
    expect(result).toBeNull();
    expect(editor.undoName()).toBeNull();
    expect(editor.picture()?.bitmap).toBe(original);
    expect(currentMask()).toBeNull();
    expect(hasModelDownloaded()).toBe(false);
    expect(editor.busy()).toBeNull();
  });

  it.each([
    new DOMException('aborted by the browser', 'AbortError'),
    new PictureModelsError('cancelled', 'by nobody'),
  ])('takes only its own signal for a cancel: %s is a failure', async (error) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    mockedRemoveBackground.mockRejectedValue(error);

    await expect(runRemoveBackground(editor)).rejects.toBe(error);
    const files = [makeFile('a.jpg'), makeFile('b.jpg')];
    await expect(
      runBatchRemoveBackground(files, editor, { decodeFile: async (file) => makeBitmap(file.name) }),
    ).rejects.toBe(error);
    expect(mockedRemoveBackground).toHaveBeenCalledTimes(3);
    expect(describeError(error).message).toBe('Could not remove the background. Try again, or open a different picture.');
  });

  it('closes the cut-out and skips commit if aborted right before resolution', async () => {
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('orig'), name: 'cat.jpg' });
    const cutout = makeBitmap('late-cutout');
    const controller = new AbortController();

    mockedRemoveBackground.mockImplementationOnce(async () => {
      controller.abort();
      return { cutout, mask: makeMask() };
    });

    const result = await runRemoveBackground(editor, { signal: controller.signal });
    expect(result).toBeNull();
    expect(cutout.closed).toBe(true);
    expect(editor.undoName()).toBeNull();
    expect(currentMask()).toBeNull();
    expect(editor.busy()).toBeNull();
  });

  it('discards a stale cut-out if a different picture is opened while running', async () => {
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    const dog = makeBitmap('dog');
    const staleCutout = makeBitmap('cat-cutout');

    mockedRemoveBackground.mockImplementationOnce(async () => {
      editor.open({ bitmap: dog, name: 'dog.jpg' });
      return { cutout: staleCutout, mask: makeMask() };
    });

    const result = await runRemoveBackground(editor);
    expect(result).toBeNull();
    expect(staleCutout.closed).toBe(true);
    expect(editor.picture()?.bitmap).toBe(dog);
    expect(editor.undoName()).toBeNull();
    expect(currentMask()).toBeNull();
  });

  it('ignores a stale failure when another picture opened while running', async () => {
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    const dog = makeBitmap('dog');

    mockedRemoveBackground.mockImplementationOnce(async () => {
      editor.open({ bitmap: dog, name: 'dog.jpg' });
      throw new PictureModelsError('empty-mask', 'no subject on old picture');
    });

    const result = await runRemoveBackground(editor);
    expect(result).toBeNull();
    expect(editor.picture()?.bitmap).toBe(dog);
  });

  it('clears the busy line only when it is still this job’s message', async () => {
    vi.useFakeTimers();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    const cutout = makeBitmap('cat-cutout');

    mockedRemoveBackground.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      editor.setBusy('Another tool is working…');
      return { cutout, mask: makeMask() };
    });

    const pending = runRemoveBackground(editor);
    await vi.advanceTimersByTimeAsync(300);
    await pending;
    expect(editor.busy()).toBe('Another tool is working…');
  });

  it('does not let a cancelled run clear a newer run’s identical busy message', async () => {
    vi.useFakeTimers();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    const setBusy = vi.spyOn(editor, 'setBusy');

    const firstController = new AbortController();
    let rejectFirst!: (reason?: unknown) => void;
    let resolveSecond!: (value: { cutout: ImageBitmap; mask: Mask }) => void;
    mockedRemoveBackground
      .mockImplementationOnce(() => new Promise((_r, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    const firstRun = runRemoveBackground(editor, { signal: firstController.signal });
    await vi.advanceTimersByTimeAsync(300);
    firstController.abort();
    setBusy.mockClear();

    const secondRun = runRemoveBackground(editor);
    await vi.advanceTimersByTimeAsync(299);
    expect(setBusy).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(setBusy).toHaveBeenCalledWith('Removing background…');
    expect(editor.busy()).toBe('Removing background…');

    rejectFirst(new PictureModelsError('cancelled', 'aborted late'));
    expect(await firstRun).toBeNull();
    expect(setBusy).not.toHaveBeenCalledWith(null);
    expect(editor.busy()).toBe('Removing background…');

    resolveSecond({ cutout: makeBitmap('cat-cutout'), mask: makeMask() });
    await secondRun;
    expect(editor.busy()).toBeNull();
  });

  it('takes a cancelled run’s busy line away at once, though the job ends later', async () => {
    vi.useFakeTimers();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    const setBusy = vi.spyOn(editor, 'setBusy');

    const firstController = new AbortController();
    let rejectFirst!: (reason?: unknown) => void;
    let resolveSecond!: (value: { cutout: ImageBitmap; mask: Mask }) => void;
    mockedRemoveBackground
      .mockImplementationOnce(() => new Promise((_r, reject) => { rejectFirst = reject; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    const firstRun = runRemoveBackground(editor, { signal: firstController.signal });
    await vi.advanceTimersByTimeAsync(300);
    expect(editor.busy()).toBe('Removing background…');
    firstController.abort();
    expect(editor.busy()).toBeNull();
    setBusy.mockClear();

    const secondRun = runRemoveBackground(editor);
    await vi.advanceTimersByTimeAsync(100);
    resolveSecond({ cutout: makeBitmap('cat-cutout'), mask: makeMask() });
    await secondRun;
    rejectFirst(new PictureModelsError('cancelled', 'aborted late'));
    expect(await firstRun).toBeNull();
    expect(setBusy).not.toHaveBeenCalled();
  });

  it('cancels the busy timer if the initial onProgress callback throws', async () => {
    vi.useFakeTimers();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    const setBusy = vi.spyOn(editor, 'setBusy');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    await expect(
      runRemoveBackground(editor, { onProgress: () => { throw new Error('progress failed'); } }),
    ).rejects.toThrow('progress failed');
    await vi.advanceTimersByTimeAsync(500);
    expect(setBusy).not.toHaveBeenCalled();
    expect(editor.busy()).toBeNull();
    errorSpy.mockRestore();
  });

  it('drops the stored mask when another picture opens even if the panel is closed', async () => {
    const editor = createEditor();
    const cat = makeBitmap('cat');
    const cutout = makeBitmap('cat-cutout');
    const mask = makeMask(100, 80, 180);
    editor.open({ bitmap: cat, name: 'cat.jpg' });

    const seenMasks: Array<Mask | null> = [];
    const stop = onMaskChange((next) => seenMasks.push(next));

    mockedRemoveBackground.mockResolvedValueOnce({ cutout, mask });
    await runRemoveBackground(editor);
    expect(currentMask()).toBe(mask);

    // Changing backdrop keeps the mask for the same cut-out.
    editor.setBackdrop({ kind: 'colour', colour: '#000000' });
    expect(currentMask()).toBe(mask);

    // Opening another picture drops the mask even with no panel open.
    editor.open({ bitmap: makeBitmap('dog'), name: 'dog.jpg' });
    expect(currentMask()).toBeNull();
    expect(seenMasks).toEqual([mask, null]);
    stop();
  });

  it('keeps a cut-out\'s mask through undo and redo, and tells listeners as the picture on screen changes', async () => {
    const editor = createEditor();
    const original = makeBitmap('cat');
    const cutout = makeBitmap('cat-cutout');
    const mask = makeMask(100, 80, 180);
    editor.open({ bitmap: original, name: 'cat.jpg' });

    const seenMasks: Array<Mask | null> = [];
    const stop = onMaskChange((next) => seenMasks.push(next));

    mockedRemoveBackground.mockResolvedValueOnce({ cutout, mask });
    await runRemoveBackground(editor);
    expect(currentMask()).toBe(mask);

    // Undo shows the original, which has no mask; the cut-out stays in history with its mask.
    editor.undo();
    expect(currentMask()).toBeNull();
    expect(hasMaskFor(original)).toBe(false);
    expect(hasMaskFor(cutout)).toBe(true);

    // Redo brings the cut-out back with its mask for the edge brush.
    editor.redo();
    expect(editor.picture()?.bitmap).toBe(cutout);
    expect(currentMask()).toBe(mask);
    expect(hasMaskFor(cutout)).toBe(true);

    // A new picture leaves no mask on screen.
    editor.open({ bitmap: makeBitmap('dog'), name: 'dog.jpg' });
    expect(currentMask()).toBeNull();
    expect(seenMasks).toEqual([mask, null, mask, null]);
    stop();
  });

  it('tells listeners one mask then the next when a cut-out is run again, never none between', async () => {
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    const [maskA, maskB] = [makeMask(100, 80, 10), makeMask(100, 80, 20)];
    const seenMasks: Array<Mask | null> = [];
    const stop = onMaskChange((next) => seenMasks.push(next));

    mockedRemoveBackground
      .mockResolvedValueOnce({ cutout: makeBitmap('first'), mask: maskA })
      .mockResolvedValueOnce({ cutout: makeBitmap('second'), mask: maskB });
    await runRemoveBackground(editor);
    await runRemoveBackground(editor);

    expect(seenMasks).toHaveLength(2);
    expect(seenMasks[0]).toBe(maskA);
    expect(seenMasks[1]).toBe(maskB);
    stop();
  });

  it('leaves the mask on screen as it was when the commit throws', async () => {
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.jpg' });
    const maskA = makeMask(100, 80, 10);
    mockedRemoveBackground.mockResolvedValueOnce({ cutout: makeBitmap('first'), mask: maskA });
    await runRemoveBackground(editor);
    const seenMasks: Array<Mask | null> = [];
    const stop = onMaskChange((next) => seenMasks.push(next));

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(editor, 'commit').mockImplementationOnce(() => {
      throw new Error('commit failed');
    });
    mockedRemoveBackground.mockResolvedValueOnce({ cutout: makeBitmap('second'), mask: makeMask() });
    await expect(runRemoveBackground(editor)).rejects.toThrow('commit failed');

    expect(currentMask()).toBe(maskA);
    expect(seenMasks).toEqual([]);
    stop();
  });

  it('stops a multi-picture batch mid-way when cancelled and frees bitmaps', async () => {
    const editor = createEditor();
    const controller = new AbortController();
    const decoded: FakeBitmap[] = [];
    const cutouts: FakeBitmap[] = [];

    mockedRemoveBackground.mockImplementationOnce(async () => {
      const cutout = makeBitmap('cutout-1');
      cutouts.push(cutout);
      return { cutout, mask: makeMask() };
    });

    const result = await runBatchRemoveBackground(
      [makeFile('one.jpg'), makeFile('two.jpg'), makeFile('three.jpg')],
      editor,
      {
        signal: controller.signal,
        decodeFile: async (file) => {
          const bitmap = makeBitmap(`in-${file.name}`);
          decoded.push(bitmap);
          return bitmap;
        },
        encodePng: async () => {
          controller.abort();
          return new Blob([new Uint8Array([9, 8, 7])], { type: 'image/png' });
        },
      },
    );

    expect(result).toBeNull();
    expect(mockedRemoveBackground).toHaveBeenCalledTimes(1);
    expect(decoded.every((b) => b.closed)).toBe(true);
    expect(cutouts.every((b) => b.closed)).toBe(true);
    expect(editor.busy()).toBeNull();
  });
});

describe('multi-picture batch zip export', () => {
  it('runs pictures one after another and zips PNGs named <name>-no-background.png', async () => {
    const editor = createEditor();
    const callOrder: string[] = [];
    const decodedBitmaps: FakeBitmap[] = [];
    const cutoutBitmaps: FakeBitmap[] = [];
    let inFlight = 0;
    let maxInFlight = 0;

    mockedRemoveBackground.mockImplementation(async (bitmap) => {
      const id = (bitmap as unknown as FakeBitmap).id;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      callOrder.push(`start:${id}`);
      await new Promise((resolve) => setTimeout(resolve, 10));
      const cutout = makeBitmap(`cutout:${id}`);
      cutoutBitmaps.push(cutout);
      callOrder.push(`end:${id}`);
      inFlight--;
      return { cutout, mask: makeMask() };
    });

    const files = [
      makeFile('beach.jpg'),
      makeFile('portrait.photo.webp'),
      makeFile('beach.png'),
    ];

    const result = await runBatchRemoveBackground(files, editor, {
      decodeFile: async (file) => {
        const bitmap = makeBitmap(file.name);
        decodedBitmaps.push(bitmap);
        return bitmap;
      },
      encodePng: async (bitmap) => {
        const id = (bitmap as unknown as FakeBitmap).id;
        return new Blob([new TextEncoder().encode(`png:${id}`)], { type: 'image/png' });
      },
    });

    expect(result).not.toBeNull();
    expect(maxInFlight).toBe(1);
    expect(callOrder).toEqual([
      'start:beach.jpg',
      'end:beach.jpg',
      'start:portrait.photo.webp',
      'end:portrait.photo.webp',
      'start:beach.png',
      'end:beach.png',
    ]);

    expect(result!.fileNames).toEqual([
      'beach-no-background.png',
      'portrait.photo-no-background.png',
      'beach-no-background-2.png',
    ]);

    const zipBytes = new Uint8Array(await result!.zipBlob.arrayBuffer());
    const unpacked = unzipSync(zipBytes);
    expect(Object.keys(unpacked)).toEqual([
      'beach-no-background.png',
      'portrait.photo-no-background.png',
      'beach-no-background-2.png',
    ]);
    expect(new TextDecoder().decode(unpacked['beach-no-background.png'])).toBe(
      'png:cutout:beach.jpg',
    );
    expect(new TextDecoder().decode(unpacked['portrait.photo-no-background.png'])).toBe(
      'png:cutout:portrait.photo.webp',
    );
    expect(new TextDecoder().decode(unpacked['beach-no-background-2.png'])).toBe(
      'png:cutout:beach.png',
    );

    expect(decodedBitmaps.every((b) => b.closed)).toBe(true);
    expect(cutoutBitmaps.every((b) => b.closed)).toBe(true);
    expect(editor.busy()).toBeNull();
  });

  it('uses downloadName cleaning and appends -2, -3 for duplicate zip entries', () => {
    const used = new Set<string>();
    expect(uniqueZipEntryName('a/b\\c:d*e?f"g<h>i|j.jpg', used)).toBe(
      'a-b-c-d-e-f-g-h-i-j-no-background.png',
    );
    expect(uniqueZipEntryName('party🎉.png', used)).toBe('party🎉-no-background.png');
    expect(uniqueZipEntryName('beach.jpg', used)).toBe('beach-no-background.png');
    expect(uniqueZipEntryName('beach.png', used)).toBe('beach-no-background-2.png');
    expect(uniqueZipEntryName('beach.webp', used)).toBe('beach-no-background-3.png');
  });

  it('keeps names that differ only in letter case apart, each in its own case', () => {
    const used = new Set<string>();
    expect(uniqueZipEntryName('Logo.jpg', used)).toBe('Logo-no-background.png');
    expect(uniqueZipEntryName('logo.png', used)).toBe('logo-no-background-2.png');
    expect(uniqueZipEntryName('LOGO.webp', used)).toBe('LOGO-no-background-3.png');
  });

  it('keeps names apart whose accent is only stored in another way', () => {
    const used = new Set<string>();
    expect(uniqueZipEntryName('caf\u00e9.jpg', used)).toBe('caf\u00e9-no-background.png');
    expect(uniqueZipEntryName('cafe\u0301.png', used)).toBe('cafe\u0301-no-background-2.png');
  });
});

it('says that the zip failed, also when the zip only reports it', () => {
  const zip = createZipWriter();
  zip.finish();
  expect(() => zip.finish()).toThrow(ZipError);
});

describe('a batch with pictures that fail', () => {
  const files = [makeFile('a.jpg'), makeFile('scan.psd'), makeFile('c.jpg')];
  const png = async () => new Blob([new Uint8Array([1])], { type: 'image/png' });

  it('zips the others, names the ones left out and closes every bitmap', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const bitmaps: FakeBitmap[] = [];
    const make = (id: string) => {
      const bitmap = makeBitmap(id);
      bitmaps.push(bitmap);
      return bitmap;
    };
    mockedRemoveBackground.mockImplementation(async (picture, options) => {
      const { id } = picture as unknown as FakeBitmap;
      // The model is there when the first picture breaks the job; the next can't fetch it again, and the last can.
      if (id === 'scan.psd') throw new PictureModelsError('download-failed', 'offline');
      options?.onProgress?.(RUNNING);
      if (id === 'a.jpg') throw new PictureModelsError('failed', 'inference failed');
      return { cutout: make('out'), mask: makeMask() };
    });

    const result = await runBatchRemoveBackground(files, createEditor(), {
      decodeFile: async (file) => make(file.name),
      encodePng: png,
    });

    expect(result!.leftOut).toEqual(['a.jpg', 'scan.psd']);
    const unpacked = unzipSync(new Uint8Array(await result!.zipBlob.arrayBuffer()));
    expect(Object.keys(unpacked)).toEqual(['c-no-background.png']);
    expect(bitmaps.every((b) => b.closed)).toBe(true);
  });

  it('leaves out a picture that the browser lost while it was cut out, and saves no empty file of it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let lost: string[] = [];
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() {
        const data = new Uint8ClampedArray(33 * 32 * 4);
        return {
          fillRect: () => { data[32 * 4 + 3] = 255; },
          drawImage: ({ id }: FakeBitmap) => { if (!lost.includes(id)) data[3] = 255; },
          getImageData: () => ({ data }),
        };
      }
      convertToBlob = async ({ type }: { type: string }) => new Blob(['file'], { type });
    });
    mockedRemoveBackground.mockImplementation(async (picture, options) => {
      const { id } = picture as unknown as FakeBitmap;
      options?.onProgress?.(RUNNING);
      // The model has read its pixels by the time the browser loses them, so the cut-out is an empty picture.
      if (id === 'a.jpg') lost = [id, 'out of a.jpg'];
      return { cutout: makeBitmap(`out of ${id}`), mask: makeMask() };
    });
    try {
      const result = await runBatchRemoveBackground(files, createEditor(), { decodeFile: async (file) => makeBitmap(file.name) });
      expect(result!.leftOut).toEqual(['a.jpg']);
      expect(Object.keys(unzipSync(new Uint8Array(await result!.zipBlob.arrayBuffer())))).toEqual(['scan-no-background.png', 'c-no-background.png']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('stops at once when the model never arrived', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedRemoveBackground.mockRejectedValue(new PictureModelsError('download-failed', 'offline'));
    const source = makeBitmap('a');

    await expect(
      runBatchRemoveBackground(files, createEditor(), {
        decodeFile: async () => source,
        encodePng: png,
      }),
    ).rejects.toMatchObject({ code: 'download-failed' });
    expect(mockedRemoveBackground).toHaveBeenCalledTimes(1);
    expect(source.closed).toBe(true);
  });

  it('keeps a failed download as the reason, whatever is wrong with the pictures after it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedRemoveBackground.mockImplementation(async (_picture, options) => {
      options?.onProgress?.({ job: 'remove-background', stage: 'preparing' });
      throw new PictureModelsError('download-failed', 'the model is here, its runtime is not');
    });

    await expect(
      runBatchRemoveBackground(files, createEditor(), {
        decodeFile: async (file) => {
          if (file.name !== 'scan.psd') throw new Error(`cannot decode ${file.name}`);
          return makeBitmap(file.name);
        },
      }),
    ).rejects.toMatchObject({ code: 'download-failed' });
  });

  it('throws the last error, not an empty zip, when every picture fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let decoded = 0;
    await expect(
      runBatchRemoveBackground(files, createEditor(), {
        decodeFile: async (file) => {
          decoded++;
          throw new Error(`cannot decode ${file.name}`);
        },
      }),
    ).rejects.toThrow('cannot decode c.jpg');
    expect(decoded).toBe(3);
  });

  it('names every left-out picture', () => {
    expect(formatBatchStatus(1, [])).toBe('Downloaded 1 picture in no-background.zip.');
    expect(formatBatchStatus(19, ['scan.psd'])).toBe(
      'Downloaded 19 of 20 pictures in no-background.zip. Left out scan.psd. Try it on its own to see why.',
    );
    expect(formatBatchStatus(1, ['a.psd', 'b.heic'])).toContain('Left out a.psd and b.heic. Try each');
    expect(formatBatchStatus(1, ['a.psd', 'b.heic', 'c.jpg'])).toContain(
      'Left out a.psd, b.heic and c.jpg. Try each on its own to see why.',
    );
    expect(formatBatchStatus(1, ['a.psd', 'b.heic', 'c.jpg', 'd.png', 'e.png'])).toContain(
      'Left out a.psd, b.heic, c.jpg, d.png and e.png. Try each on its own to see why.',
    );
    // A comma inside a name is part of the name.
    expect(formatBatchStatus(2, ['Paris, France.heic'])).toContain('Left out Paris, France.heic. Try it');
  });
});

describe('panel batch, Cancel and error', () => {
  it('saves no-background.zip for the chosen pictures and says so', async () => {
    const dom = setupDom();
    const browser = stubBatchBrowser();
    mockedRemoveBackground.mockImplementation(cutOut);
    const editor = createEditor();
    const { byClass, close } = openToolPanel(dom, editor);
    const status = countWrites(byClass('rb-status-copy'));

    chooseFiles(dom, ['a.jpg', 'b.jpg']);
    await vi.waitFor(() => expect(byClass('rb-status').hidden).toBe(false), { timeout: 10_000 });
    editor.setBackdrop({ kind: 'colour', colour: '#000000' });

    expect(browser.clicked).toEqual(['no-background.zip']);
    expect(byClass('rb-status-copy').textContent).toBe('Downloaded 2 pictures in no-background.zip.');
    expect(byClass('rb-save-again').hidden).toBe(true);
    expect(status.writes).toBe(1);
    expect(count).toHaveBeenCalledExactlyOnceWith('remove-background');
    close();
  });

  it.each(['ios', 'android'] as const)('saves each cut-out by itself in the phone app, and keeps them until they are saved (%s)', async (phone) => {
    const dom = setupDom();
    document.documentElement.dataset.phone = phone;
    vi.resetModules();
    const browser = stubBatchBrowser(['scan.psd']);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedRemoveBackground.mockImplementation(cutOut);
    const save = vi.spyOn(await import('../../core/save-file'), 'savePictures')
      .mockResolvedValueOnce(false) // the sheet was closed, or didn't say
      .mockImplementationOnce(async (pictures) => { pictures.shift(); throw new Error('no room'); }) // for the second
      .mockResolvedValueOnce(true);
    const { byClass, close } = openToolPanel(dom, createEditor(), (await import('./index')).removeBackgroundTool);
    const again = byClass('rb-save-again');
    const says = () => byClass('rb-status-copy').textContent;

    chooseFiles(dom, ['a.jpg', 'scan.psd', 'a.jpg']);
    await vi.waitFor(() => expect([again.hidden, again.disabled]).toEqual([false, false]), { timeout: 10_000 });
    expect(says()).toBe('2 of 3 pictures done. Left out scan.psd. Try it on its own to see why.');
    expect(save.mock.calls[0]![0].map((picture) => [picture.name, picture.type])).toEqual([
      ['a-no-background.png', 'image/png'], ['a-no-background-2.png', 'image/png'],
    ]);

    again.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(byClass('rb-error').hidden).toBe(false));
    expect(byClass('rb-error-cause').textContent).toBe("1 cut-out couldn't be saved.");
    expect([again.hidden, again.disabled]).toEqual([false, false]);

    again.dispatchEvent(new Event('click'));
    await vi.waitFor(() => expect(again.hidden).toBe(true));
    expect(save.mock.calls[2]![0].map((picture) => picture.name)).toEqual(['a-no-background-2.png']);
    expect(byClass('rb-error').hidden).toBe(true);
    expect(says()).toBe(`Saved 2 of 3 pictures${phone === 'android' ? ' to Downloads' : ''}. Left out scan.psd. Try it on its own to see why.`);
    expect(browser.clicked).toEqual([]);
    close();
  });

  it('goes on with the chosen pictures when another one opens in the editor', async () => {
    const dom = setupDom();
    const browser = stubBatchBrowser();
    const editor = createEditor();
    let finishFirst!: () => void;
    mockedRemoveBackground
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = () => void cutOut().then(resolve); }))
      .mockImplementation(cutOut);
    const { byClass, close } = openToolPanel(dom, editor);

    chooseFiles(dom, ['a.jpg', 'b.jpg']);
    await vi.waitFor(() => expect(mockedRemoveBackground).toHaveBeenCalledOnce(), { timeout: 10_000 });
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.png' });
    finishFirst();
    await vi.waitFor(() => expect(byClass('rb-status').hidden).toBe(false), { timeout: 10_000 });

    expect(browser.clicked).toEqual(['no-background.zip']);
    expect(byClass('rb-status-copy').textContent).toBe('Downloaded 2 pictures in no-background.zip.');
    expect(editor.picture()?.name).toBe('cat.png');
    close();
  });

  it('gives a zip of the others and names the bad picture in the middle', async () => {
    const dom = setupDom();
    const browser = stubBatchBrowser(['scan.psd']);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedRemoveBackground.mockImplementation(cutOut);
    const { byClass, close } = openToolPanel(dom, createEditor());

    chooseFiles(dom, ['a.jpg', 'scan.psd', 'c.jpg']);
    await vi.waitFor(() => expect(byClass('rb-status').hidden).toBe(false), { timeout: 10_000 });

    expect(byClass('rb-status-copy').textContent).toBe(
      'Downloaded 2 of 3 pictures in no-background.zip. Left out scan.psd. Try it on its own to see why.',
    );
    const unpacked = unzipSync(new Uint8Array(await browser.blobs[0]!.arrayBuffer()));
    expect(Object.keys(unpacked)).toEqual(['a-no-background.png', 'c-no-background.png']);
    close();
  });

  const noMemory = () => { throw new RangeError('Array buffer allocation failed'); };
  it.each([
    ['take a picture', 1, () => vi.spyOn(ZipPassThrough.prototype, 'push').mockImplementation(noMemory)],
    ['be made', 2, () => vi.stubGlobal('Blob', class { constructor() { noMemory(); } })],
    ['be downloaded', 2, () => vi.spyOn(URL, 'createObjectURL').mockImplementation(() => { throw new Error('no room'); })],
  ])("blames the zip, not the pictures, when it can't %s", async (_step, runs, breakZip) => {
    const dom = setupDom();
    const browser = stubBatchBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { byClass, close } = openToolPanel(dom, createEditor());
    mockedRemoveBackground.mockImplementation(cutOut);
    // Only once a picture's bytes are read, so the pictures themselves work.
    const png = { type: 'image/png', arrayBuffer: async () => { breakZip(); return new ArrayBuffer(1); } };
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return { drawImage() {} }; }
      async convertToBlob() { return png; }
    });

    chooseFiles(dom, ['a.jpg', 'b.jpg']);
    await vi.waitFor(() => expect(byClass('rb-error').hidden).toBe(false), { timeout: 10_000 });

    expect(byClass('rb-error-cause').textContent).toBe("The cut-outs couldn't be saved as a zip file.");
    expect(byClass('rb-error-fix').textContent).toBe('Choose fewer pictures and try again.');
    expect(byClass('rb-status').hidden).toBe(true);
    expect(browser.clicked).toEqual([]);
    expect(count).not.toHaveBeenCalled();
    expect(mockedRemoveBackground).toHaveBeenCalledTimes(runs);
    close();
  });

  it("frees the zip and takes its link away when the download can't start", async () => {
    const dom = setupDom();
    stubBatchBrowser();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const later = vi.spyOn(window, 'setTimeout').mockReturnValue(0 as never);
    vi.spyOn(document.body, 'append').mockImplementation((link) => {
      document.body.appendChild(link as Node);
      throw new Error('blocked');
    });
    const { byClass, close } = openToolPanel(dom, createEditor());
    mockedRemoveBackground.mockImplementation(cutOut);

    chooseFiles(dom, ['a.jpg']);
    await vi.waitFor(() => expect(byClass('rb-error').hidden).toBe(false), { timeout: 10_000 });

    expect(document.body.children).toHaveLength(0);
    expect(later).toHaveBeenCalledOnce();
    (later.mock.calls[0]![0] as () => void)();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:zip');
    close();
  });

  it('downloads nothing and shows the error when every picture fails', async () => {
    const dom = setupDom();
    const browser = stubBatchBrowser(['a.jpg', 'b.jpg']);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { byClass, close } = openToolPanel(dom, createEditor());

    chooseFiles(dom, ['a.jpg', 'b.jpg']);
    await vi.waitFor(() => expect(byClass('rb-error').hidden).toBe(false), { timeout: 10_000 });

    expect(byClass('rb-error-cause').textContent).toBe('None of the 2 pictures worked.');
    expect(byClass('rb-status').hidden).toBe(true);
    expect(browser.clicked).toEqual([]);
    close();
  });

  it.each<[string, (dom: ReturnType<typeof setupDom>, run: StubElement) => void]>([
    ['the open picture', (_dom, run) => run.click()],
    ['several files', (dom) => chooseFiles(dom, ['a.jpg', 'b.jpg'])],
  ])('commits and downloads nothing when the panel closes during a run on %s', async (_what, start) => {
    const dom = setupDom();
    const browser = stubBatchBrowser();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.png' });
    const cutout = makeBitmap('late');
    let finish!: () => void;
    mockedRemoveBackground
      .mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve({ cutout, mask: makeMask() }); }))
      .mockImplementation(cutOut);
    const { byClass, close } = openToolPanel(dom, editor);

    start(dom, byClass('rb-run'));
    await vi.waitFor(() => expect(mockedRemoveBackground).toHaveBeenCalledOnce(), { timeout: 10_000 });
    close();
    finish();
    await vi.waitFor(() => expect(cutout.closed).toBe(true), { timeout: 10_000 });
    await new Promise((resolve) => setTimeout(resolve));

    expect(mockedRemoveBackground).toHaveBeenCalledOnce();
    expect(editor.undoName()).toBeNull();
    expect(browser.clicked).toEqual([]);
  });

  it('aborts the run from the Cancel button', async () => {
    vi.useFakeTimers();
    const dom = setupDom();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.png' });
    const { byClass, close } = openToolPanel(dom, editor);
    let signal: AbortSignal | undefined;
    mockedRemoveBackground.mockImplementationOnce((_picture, options) => {
      signal = options?.signal;
      return new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new PictureModelsError('cancelled', 'stop')));
      });
    });

    byClass('rb-run').click();
    await vi.advanceTimersByTimeAsync(300);
    byClass('rb-cancel').click();
    await vi.advanceTimersByTimeAsync(0);

    expect(signal?.aborted).toBe(true);
    expect(byClass('rb-progress').hidden).toBe(true);
    expect(byClass('rb-error').hidden).toBe(true);
    close();
  });

  it('frees the panel at the press of Cancel, while a picture is still being read', async () => {
    vi.useFakeTimers();
    const dom = setupDom();
    const browser = stubBatchBrowser();
    const editor = createEditor();
    const late = makeBitmap('late');
    let finishReading!: () => void;
    vi.stubGlobal('createImageBitmap', () => new Promise((resolve) => { finishReading = () => resolve(late); }));
    const { byClass, close } = openToolPanel(dom, editor);

    chooseFiles(dom, ['a.jpg', 'b.jpg']);
    await vi.advanceTimersByTimeAsync(300);
    expect(byClass('rb-progress').hidden).toBe(false);
    byClass('rb-cancel').click();

    expect(byClass('rb-progress').hidden).toBe(true);
    expect(byClass('rb-batch').disabled).toBe(false);
    expect(editor.busy()).toBeNull();

    finishReading();
    await vi.advanceTimersByTimeAsync(0);
    expect(late.closed).toBe(true);
    expect(mockedRemoveBackground).not.toHaveBeenCalled();
    expect(browser.clicked).toEqual([]);
    expect(byClass('rb-error').hidden).toBe(true);
    close();
  });

  it('shows a failed run in the error box, above the rest, and writes its words once', async () => {
    const dom = setupDom();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.png' });
    const { byClass, close } = openToolPanel(dom, editor);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedRemoveBackground.mockRejectedValueOnce(new PictureModelsError('empty-mask', 'blank'));
    const count = countWrites(byClass('rb-error-cause'));

    byClass('rb-run').click();
    await vi.waitFor(() => expect(byClass('rb-error').hidden).toBe(false), { timeout: 10_000 });
    editor.setBackdrop({ kind: 'colour', colour: '#000000' });

    expect(byClass('rb-error-cause').textContent).toBe('No subject was found in this picture.');
    expect(byClass('rb-error-fix').textContent).toBe(
      'Try a picture with a clearer subject and background.',
    );
    expect(count.writes).toBe(1);
    expect(byClass('rb-settings').children.slice(0, 3).map((el) => el.className)).toEqual([
      'rb-progress',
      'rb-error',
      'rb-status',
    ]);
    expect(byClass('rb-progress').getAttribute('role')).toBeNull();
    close();
  });

  it('brings a new message into view, once', async () => {
    const dom = setupDom();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.png' });
    const { byClass, close } = openToolPanel(dom, editor);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockedRemoveBackground.mockRejectedValueOnce(new PictureModelsError('empty-mask', 'blank'));
    const comesIntoView = vi.fn();
    Object.assign(byClass('rb-error'), { scrollIntoView: comesIntoView });

    byClass('rb-run').click();
    await vi.waitFor(() => expect(byClass('rb-error').hidden).toBe(false), { timeout: 10_000 });
    editor.setBackdrop({ kind: 'colour', colour: '#000000' });
    expect(comesIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' });
    close();
  });

  it('moves the backdrop choice with Up and Down as with Left and Right', () => {
    const dom = setupDom();
    const editor = createEditor();
    const { close } = openToolPanel(dom, editor);
    const segments = dom.allElements.filter((el) => el.classList.contains('rb-segment'));
    const press = (index: number, key: string) =>
      segments[index]!.dispatchEvent(Object.assign(new Event('keydown'), { key }));
    const checked = () => segments.findIndex((el) => el.getAttribute('aria-checked') === 'true');

    press(0, 'ArrowDown');
    expect(checked()).toBe(1);
    press(1, 'ArrowUp');
    expect(checked()).toBe(0);
    press(0, 'ArrowUp');
    expect(checked()).toBe(3);
    close();
  });
});

describe('PictureModelsError messages', () => {
  it('explains cause and fix for every PictureModelsError code', () => {
    const download = describeError(new PictureModelsError('download-failed', 'offline'));
    expect(download.cause).toContain('98 MB');
    expect(download.fix).toContain('internet');

    // The download went through and the job broke, so going online won't help.
    const failed = describeError(new PictureModelsError('failed', 'inference failed'));
    expect(failed.message).toBe('Could not remove the background. Try again, or open a different picture.');

    const oom = describeError(new PictureModelsError('out-of-memory', 'oom'));
    expect(oom.cause).toContain('memory');
    expect(oom.fix).toContain('smaller');

    const noRoom = describeError(new PictureModelsError('no-room-for-model', 'oom'));
    expect(noRoom.message).toBe(
      'This browser has too little memory left to remove the background. Close other tabs and try again, or use a device with more memory.',
    );
    expect(describeError(new PictureModelsError('no-room-for-model', 'oom'), 3)).toEqual(noRoom);

    const tooSmall = describeError(new PictureModelsError('picture-too-small', 'tiny'));
    expect(tooSmall.cause).toContain('too small');
    expect(tooSmall.fix).toContain('larger');

    const empty = describeError(new PictureModelsError('empty-mask', 'blank'));
    expect(empty.cause).toContain('No subject');
    expect(empty.fix).toContain('clearer');
  });

  it('speaks for all when none of several pictures worked, and still names a missing download', () => {
    expect(describeError(new PictureModelsError('out-of-memory', 'oom'), 3).message).toBe(
      'None of the 3 pictures worked. Try one on its own to see why.',
    );
    expect(describeError(new PictureModelsError('download-failed', 'offline'), 3).fix).toContain('internet');
  });

  it('falls back to a clear cause and fix for unexpected errors', () => {
    const fallback = describeError(new Error('unexpected failure'));
    expect(fallback.cause).toBeTruthy();
    expect(fallback.fix).toBeTruthy();
  });
});

describe('panel backdrop and delayed working UI', () => {
  it('paints the chosen backdrop colour on the shell picture area and resets on open', () => {
    const dom = setupDom();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('bird'), name: 'bird.png' });

    const shell = mountShell(dom.createStub('div') as unknown as HTMLElement, {
      editor,
      tools: [removeBackgroundTool],
    });
    shell.selectTool('remove-background');

    const canvas = dom.allElements.find((el) => el.classList.contains('shell-canvas'))!;
    const segments = dom.allElements.filter((el) => el.classList.contains('rb-segment'));
    const colorInput = dom.allElements.find((el) => el.classList.contains('rb-color-input'))!;
    const byLabel = (label: string) => segments.find((el) => el.textContent === label)!;

    expect(canvas.style.backgroundColor).toBe('');
    expect(canvas.style.backgroundImage).toBe('');

    byLabel('Black').click();
    expect(editor.backdrop()).toEqual({ kind: 'colour', colour: '#000000' });
    expect(canvas.style.backgroundColor).toBe('#000000');
    expect(canvas.style.backgroundImage).toBe('none');

    byLabel('White').click();
    expect(editor.backdrop()).toEqual({ kind: 'colour', colour: '#ffffff' });
    expect(canvas.style.backgroundColor).toBe('#ffffff');
    expect(canvas.style.backgroundImage).toBe('none');

    byLabel('Color').click();
    colorInput.value = '#0C6CB3';
    colorInput.dispatchEvent(new Event('input'));
    expect(customBackdropColor()).toBe('#0c6cb3');
    expect(editor.backdrop()).toEqual({ kind: 'colour', colour: '#0c6cb3' });
    expect(canvas.style.backgroundColor).toBe('#0c6cb3');
    expect(canvas.style.backgroundImage).toBe('none');
    expect(editor.undoName()).toBeNull();

    // Opening a new picture resets the shell canvas and panel segment to checks.
    editor.open({ bitmap: makeBitmap('next'), name: 'next.png' });
    expect(editor.backdrop()).toEqual({ kind: 'checks' });
    expect(canvas.style.backgroundColor).toBe('');
    expect(canvas.style.backgroundImage).toBe('');
    expect(byLabel('Checks').getAttribute('aria-checked')).toBe('true');

    shell.destroy();
    dom.cleanup();
  });

  it('waits 300 ms before showing the working progress and Cancel state', async () => {
    vi.useFakeTimers();
    const dom = setupDom();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('quick'), name: 'quick.png' });

    const panel = dom.createStub('div') as unknown as HTMLElement;
    const closePanel = removeBackgroundTool.open(panel, editor, {} as View);

    const runButton = dom.allElements.find((el) => el.classList.contains('rb-run'))!;
    const cancelButton = dom.allElements.find((el) => el.classList.contains('rb-cancel'))!;
    const progressBox = dom.allElements.find((el) => el.classList.contains('rb-progress'))!;

    // Quick job (< 300 ms): progress and Cancel never appear.
    let resolveQuick!: (v: { cutout: ImageBitmap; mask: Mask }) => void;
    mockedRemoveBackground.mockImplementationOnce(
      () => new Promise((resolve) => { resolveQuick = resolve; }),
    );
    runButton.click();
    await vi.advanceTimersByTimeAsync(150);
    expect(progressBox.hidden).toBe(true);
    expect(cancelButton.hidden).toBe(true);
    expect(runButton.hidden).toBe(false);

    resolveQuick({ cutout: makeBitmap('quick-out'), mask: makeMask() });
    await vi.advanceTimersByTimeAsync(200);
    expect(progressBox.hidden).toBe(true);
    expect(cancelButton.hidden).toBe(true);

    // Slow job (>= 300 ms): hidden at 299 ms, shown at 300 ms.
    editor.open({ bitmap: makeBitmap('slow'), name: 'slow.png' });
    let resolveSlow!: (v: { cutout: ImageBitmap; mask: Mask }) => void;
    mockedRemoveBackground.mockImplementationOnce(
      () => new Promise((resolve) => { resolveSlow = resolve; }),
    );
    runButton.click();
    await vi.advanceTimersByTimeAsync(299);
    expect(progressBox.hidden).toBe(true);
    expect(cancelButton.hidden).toBe(true);
    expect(runButton.hidden).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(progressBox.hidden).toBe(false);
    expect(cancelButton.hidden).toBe(false);
    expect(runButton.hidden).toBe(true);

    resolveSlow({ cutout: makeBitmap('slow-out'), mask: makeMask() });
    await vi.advanceTimersByTimeAsync(0);
    expect(progressBox.hidden).toBe(true);
    expect(cancelButton.hidden).toBe(true);
    expect(runButton.hidden).toBe(false);

    closePanel();
    dom.cleanup();
  });

  it('keeps Remove background secondary on a restored cut-out after undo and redo', async () => {
    const dom = setupDom();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('bird'), name: 'bird.png' });
    const closePanel = removeBackgroundTool.open(dom.createStub('div') as unknown as HTMLElement, editor, {} as View);
    const runButton = dom.allElements.find((el) => el.classList.contains('rb-run'))!;

    mockedRemoveBackground.mockResolvedValueOnce({ cutout: makeBitmap('bird-out'), mask: makeMask() });
    runButton.click();
    await vi.waitFor(() => expect(editor.undoName()).toBe(STEP_NAME), { timeout: 10_000 });
    await vi.waitFor(() => expect(runButton.dataset.primary).toBe('false'), { timeout: 10_000 });

    editor.undo();
    expect(runButton.dataset.primary).toBe('true');
    editor.redo();
    expect(runButton.dataset.primary).toBe('false');

    closePanel();
    dom.cleanup();
  });

  it('cancels an in-flight run and keeps action buttons working when another picture opens before 300 ms', async () => {
    vi.useFakeTimers();
    const dom = setupDom();
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap('cat'), name: 'cat.png' });
    const closePanel = removeBackgroundTool.open(dom.createStub('div') as unknown as HTMLElement, editor, {} as View);
    const byClass = (name: string) => dom.allElements.find((el) => el.classList.contains(name))!;
    const [runButton, cancelButton, progressBox] = [byClass('rb-run'), byClass('rb-cancel'), byClass('rb-progress')];

    let firstSignal: AbortSignal | undefined;
    let secondSignal: AbortSignal | undefined;
    let rejectFirst!: (reason?: unknown) => void;
    let resolveSecond!: (v: { cutout: ImageBitmap; mask: Mask }) => void;
    mockedRemoveBackground
      .mockImplementationOnce((_pic, o) => { firstSignal = o?.signal; return new Promise((_r, rej) => { rejectFirst = rej; }); })
      .mockImplementationOnce((_pic, o) => { secondSignal = o?.signal; return new Promise((res) => { resolveSecond = res; }); });

    runButton.click();
    await vi.advanceTimersByTimeAsync(100);
    editor.open({ bitmap: makeBitmap('dog'), name: 'dog.png' });
    expect(firstSignal?.aborted).toBe(true);

    runButton.click();
    expect(mockedRemoveBackground).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300);
    expect(progressBox.hidden).toBe(false);
    expect(cancelButton.hidden).toBe(false);

    const dogCutout = makeBitmap('dog-out');
    resolveSecond({ cutout: dogCutout, mask: makeMask() });
    await vi.advanceTimersByTimeAsync(0);
    expect(editor.picture()?.bitmap).toBe(dogCutout);
    expect(secondSignal?.aborted).toBe(false);
    expect(progressBox.hidden).toBe(true);
    expect(cancelButton.hidden).toBe(true);
    expect(runButton.dataset.primary).toBe('false');

    rejectFirst(new PictureModelsError('cancelled', 'aborted on picture switch'));
    await vi.advanceTimersByTimeAsync(0);
    expect(editor.picture()?.bitmap).toBe(dogCutout);
    closePanel();
    dom.cleanup();
  });
});
