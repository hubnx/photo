import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { prepareSelection, preload, release, removeBackground, removeObject, upscale } from './client';
import type { WorkerRequest, WorkerResponse } from './protocol';
import { PictureModelsError } from './types';

class FakeBitmap {
  closed = false;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  close(): void {
    this.closed = true;
  }
}

class FakeWorker {
  static instances: FakeWorker[] = [];
  readonly posted: Array<{ request: WorkerRequest; transfer: Transferable[] }> = [];
  terminated = false;
  private listeners = new Map<string, Set<(event: unknown) => void>>();
  private nextEncodingId = 1;
  onRequest?: (worker: FakeWorker, request: WorkerRequest, transfer: Transferable[]) => void;

  constructor(readonly url?: URL, readonly options: WorkerOptions = {}) {
    FakeWorker.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }

  postMessage(request: WorkerRequest, transfer: Transferable[] = []): void {
    this.posted.push({ request, transfer });
    if (this.onRequest) {
      this.onRequest(this, request, transfer);
      return;
    }
    queueMicrotask(() => {
      if (this.terminated) return;
      if (request.type === 'prepare-selection') {
        this.emit({
          type: 'result',
          requestId: request.requestId,
          payload: { kind: 'prepare-selection', encodingId: this.nextEncodingId++ },
        });
      } else if (request.type === 'select') {
        this.emit({
          type: 'result',
          requestId: request.requestId,
          payload: {
            kind: 'select',
            mask: { width: 2, height: 2, values: new Uint8ClampedArray([255, 0, 0, 0]) },
            confidence: 0.95,
          },
        });
      } else if (request.type === 'release') {
        this.emit({
          type: 'result',
          requestId: request.requestId,
          payload: { kind: 'release', remainingCount: 0 },
        });
      } else if (request.type === 'preload') {
        this.emit({
          type: 'result',
          requestId: request.requestId,
          payload: { kind: 'preload' },
        });
      }
    });
  }

  emit(message: WorkerResponse): void {
    for (const listener of this.listeners.get('message') ?? []) {
      listener({ data: message });
    }
  }

  fail(message?: string): void {
    for (const listener of this.listeners.get('error') ?? []) {
      listener({ message });
    }
  }

  terminate(): void {
    this.terminated = true;
  }
}

class FakeCanvas {
  constructor(readonly width: number, readonly height: number) {}
  getContext(): { drawImage: () => void } {
    return { drawImage: () => {} };
  }
  transferToImageBitmap(): FakeBitmap {
    return new FakeBitmap(this.width, this.height);
  }
}

const originalWorker = globalThis.Worker;
const originalImageBitmap = globalThis.ImageBitmap;
const originalCreateImageBitmap = globalThis.createImageBitmap;

/** The number of the first request a worker got. */
const requestIdOf = ({ posted }: FakeWorker): number => (posted[0]!.request as { requestId: number }).requestId;

describe('client worker generation, error wrapping, and mask transfer', () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    globalThis.ImageBitmap = FakeBitmap as unknown as typeof ImageBitmap;
    globalThis.createImageBitmap = vi.fn(
      async (source: ImageBitmapSource) =>
        new FakeBitmap((source as FakeBitmap).width, (source as FakeBitmap).height) as unknown as ImageBitmap,
    ) as unknown as typeof createImageBitmap;
  });

  afterEach(async () => {
    await release();
    globalThis.Worker = originalWorker;
    globalThis.ImageBitmap = originalImageBitmap;
    globalThis.createImageBitmap = originalCreateImageBitmap;
  });

  it('starts every new worker in bundled mode after opting in', async () => {
    vi.resetModules();
    const models = await import('./index');
    expect(models.modelsAreBundled()).toBe(false);
    await models.preload(['upscale']);
    await models.release();
    models.useBundledModels();
    expect(models.modelsAreBundled()).toBe(true);
    for (let i = 0; i < 2; i++) {
      await models.preload(['upscale']);
      await models.release();
    }
    expect(FakeWorker.instances.map(worker => worker.options.name)).toEqual([undefined, 'bundled-models', 'bundled-models']);
  });

  it('rejects stale selection handles with cancelled and ignores their close() after release and restart', async () => {
    const picture = new FakeBitmap(16, 16) as unknown as ImageBitmap;

    const firstHandle = await prepareSelection(picture);
    expect(FakeWorker.instances).toHaveLength(1);

    await release();
    expect(FakeWorker.instances[0]!.terminated).toBe(true);

    // Calling select() on an old handle while no worker exists rejects without spawning a worker.
    await expect(firstHandle.select({ include: [{ x: 1, y: 1 }] })).rejects.toMatchObject({
      code: 'cancelled',
    });
    expect(FakeWorker.instances).toHaveLength(1);

    // A new prepareSelection starts a fresh worker whose encoding ids also begin at 1.
    const secondHandle = await prepareSelection(picture);
    expect(FakeWorker.instances).toHaveLength(2);
    const secondWorker = FakeWorker.instances[1]!;
    const countBeforeStaleCalls = secondWorker.posted.length;

    await expect(firstHandle.select({ include: [{ x: 2, y: 2 }] })).rejects.toMatchObject({
      code: 'cancelled',
    });
    firstHandle.close();

    // Neither stale call touched the new worker or closed the new picture's encoding.
    expect(secondWorker.posted).toHaveLength(countBeforeStaleCalls);

    const selected = await secondHandle.select({ include: [{ x: 4, y: 4 }] });
    expect(selected.confidence).toBe(0.95);
    expect(secondWorker.posted.at(-1)?.request.type).toBe('select');
  });

  it('ends the worker soon after the last job on a phone, though not while a selection is open', async ({ onTestFinished }) => {
    vi.useFakeTimers();
    onTestFinished(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
    let isPhone = true;
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: isPhone && query === '(pointer: coarse)' }));
    const selection = await prepareSelection(new FakeBitmap(16, 16) as unknown as ImageBitmap);
    const first = FakeWorker.instances[0]!;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(first.terminated).toBe(false);
    selection.close();
    await vi.advanceTimersByTimeAsync(9_000);
    await preload(['upscale']); // another job in time puts it off
    await vi.advanceTimersByTimeAsync(9_000);
    expect(first.terminated).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(first.terminated).toBe(true);

    // Released with its model, a selection is closed, though another model keeps the worker.
    const released = await prepareSelection(new FakeBitmap(16, 16) as unknown as ImageBitmap);
    const second = FakeWorker.instances[1]!;
    second.onRequest = (self, request) => {
      if (request.type !== 'release') return;
      queueMicrotask(() => self.emit({ type: 'result', requestId: request.requestId, payload: { kind: 'release', remainingCount: 1 } }));
    };
    await release(['select']);
    released.close();
    expect(second.posted.at(-1)?.request.type).toBe('release');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(second.terminated).toBe(true);

    isPhone = false;
    await preload(['upscale']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWorker.instances.map(({ terminated }) => terminated)).toEqual([true, true, false]);
  });

  it("on a phone gives the cut-out the processor's worker and other jobs the graphics card's, never both at once", async ({ onTestFinished }) => {
    onTestFinished(() => { vi.unstubAllGlobals(); });
    let isPhone = true;
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: isPhone && query === '(pointer: coarse)' }));
    vi.stubGlobal('navigator', { gpu: {} });
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    const picture = new FakeBitmap(16, 16) as unknown as ImageBitmap;
    const workers = () => FakeWorker.instances.map(({ url, terminated }) => `${url!.pathname.split('/').at(-1)}${terminated ? ', ended' : ''}`);

    void removeBackground(picture).catch(() => {});
    await vi.waitFor(() => { expect(FakeWorker.instances[0]?.posted[0]?.request).toMatchObject({ type: 'remove-background', backend: 'wasm' }); });
    await preload(['upscale']); // the cut-out is still being made, and ending its worker would lose it
    expect(workers()).toEqual(['worker-wasm.ts']);
    FakeWorker.instances[0]!.emit({ type: 'error', requestId: requestIdOf(FakeWorker.instances[0]!), code: 'failed', message: 'over', isSpent: false });
    const selection = await prepareSelection(picture);
    await preload(['remove-background']); // the selection lives in the worker that stands
    expect(workers()).toEqual(['worker-wasm.ts, ended', 'worker-webgpu.ts']);
    selection.close();
    await preload(['remove-background']);
    await preload(['upscale', 'remove-background']); // both together are the processor's
    expect(workers()).toEqual(['worker-wasm.ts, ended', 'worker-webgpu.ts, ended', 'worker-wasm.ts']);

    isPhone = false;
    await preload(['remove-background']);
    expect(workers().slice(2)).toEqual(['worker-wasm.ts, ended', 'worker-webgpu.ts']);
  });

  it.each([
    ['an iPhone', 'Apple Computer, Inc.', 5, true, 'wasm'],
    ['an iPad with a mouse', 'Apple Computer, Inc.', 5, false, 'wasm'],
    ['a Mac', 'Apple Computer, Inc.', 0, false, 'webgpu'],
    ['an Android phone', 'Google Inc.', 5, true, 'webgpu'],
    ['a computer with a touch screen', 'Google Inc.', 10, false, 'webgpu'],
  ])("upscales on %s with what its memory allows", async (_device, vendor, maxTouchPoints, coarse, backend) => {
    onTestFinished(() => { vi.unstubAllGlobals(); });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: coarse && query === '(pointer: coarse)' }));
    vi.stubGlobal('navigator', { gpu: {}, vendor, maxTouchPoints });
    void upscale(new FakeBitmap(200, 200) as unknown as ImageBitmap, { factor: 2 }).catch(() => {});
    await vi.waitFor(() => { expect(FakeWorker.instances[0]?.posted[0]?.request).toMatchObject({ type: 'upscale', backend }); });
    expect(FakeWorker.instances[0]!.url!.pathname).toMatch(new RegExp(`/worker-${backend}\\.ts$`));
    FakeWorker.instances[0]!.emit({ type: 'error', requestId: requestIdOf(FakeWorker.instances[0]!), code: 'failed', message: 'over', isSpent: true });
  });

  it.each([
    ['', 2000, 1500, [['remove-background 512', 'cut-out 2000']]],
    [' in a new worker, for it is large', 4000, 3000, [['remove-background 512'], ['cut-out 4000']]],
  ])('on a phone shows the model a small copy, and cuts the whole picture out after that%s', async (_how, width, height, expected) => {
    onTestFinished(() => { vi.unstubAllGlobals(); });
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(pointer: coarse)' }));
    vi.stubGlobal('OffscreenCanvas', FakeCanvas);
    const made: FakeBitmap[] = [];
    vi.stubGlobal('Worker', class extends FakeWorker {
      override onRequest = (self: FakeWorker, request: WorkerRequest) => {
        if (request.type !== 'remove-background' && request.type !== 'cut-out') return;
        const { width, height } = request.picture;
        if (request.type === 'remove-background') expect(createImageBitmap).not.toHaveBeenCalled();
        const cutout = new FakeBitmap(width, height);
        made.push(cutout);
        const mask = { width, height, values: new Uint8ClampedArray(request.type === 'cut-out' ? request.mask.values : [7]) };
        queueMicrotask(() => self.emit({ type: 'result', requestId: request.requestId, payload: { kind: 'remove-background', cutout: cutout as unknown as ImageBitmap, mask } }));
      };
    });
    const { cutout, mask } = await removeBackground(new FakeBitmap(width, height) as unknown as ImageBitmap);
    expect(cutout).toBe(made[1]);
    expect(made.map(({ closed }) => closed)).toEqual([true, false]);
    expect(mask).toEqual({ width, height, values: new Uint8ClampedArray([7]) });
    expect(FakeWorker.instances.map(({ posted }) => posted.map(({ request }) => `${request.type} ${(request as { picture: ImageBitmap }).picture.width}`))).toEqual(expected);
    expect(FakeWorker.instances.slice(0, -1).every(({ terminated }) => terminated)).toBe(true);
    // The next picture's model is asked for in the worker that stands.
    for (const { url } of FakeWorker.instances) expect(url!.pathname).toMatch(/worker-wasm\.ts$/);
    FakeWorker.instances.at(-1)!.fail(); // so that no worker is left to answer the release after each test
  });

  it('wraps bitmap clone failures as PictureModelsError out-of-memory with cause', async () => {
    // An AbortError too: nobody cancelled this job.
    const cloneError = new DOMException('Could not allocate bitmap', 'AbortError');
    globalThis.createImageBitmap = vi.fn(async () => {
      throw cloneError;
    }) as unknown as typeof createImageBitmap;

    const picture = new FakeBitmap(16, 16) as unknown as ImageBitmap;
    const caught = await removeBackground(picture).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(PictureModelsError);
    expect((caught as PictureModelsError).code).toBe('out-of-memory');
    expect((caught as PictureModelsError).cause).toBe(cloneError);
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('says failed, or out-of-memory, with the cause, when the browser refuses to start the worker', async () => {
    const startError = new Error('Refused to create a worker');
    const createdCopies: FakeBitmap[] = [];
    globalThis.createImageBitmap = vi.fn(async (source: ImageBitmapSource) => {
      const copy = new FakeBitmap((source as FakeBitmap).width, (source as FakeBitmap).height);
      createdCopies.push(copy);
      return copy as unknown as ImageBitmap;
    }) as unknown as typeof createImageBitmap;

    globalThis.Worker = class BrokenWorker {
      constructor() {
        throw startError;
      }
    } as unknown as typeof Worker;

    const picture = new FakeBitmap(16, 16) as unknown as ImageBitmap;
    const caught = await removeBackground(picture).catch((error: unknown) => error);

    expect(caught).toBeInstanceOf(PictureModelsError);
    // Nothing was fetched yet: a script that doesn't load says so later, by an error event.
    expect((caught as PictureModelsError).code).toBe('failed');
    expect((caught as PictureModelsError).cause).toBe(startError);
    expect(createdCopies[0]?.closed).toBe(true);

    const oomError = new RangeError('out of memory');
    globalThis.Worker = class OomWorker {
      constructor() {
        throw oomError;
      }
    } as unknown as typeof Worker;

    const oomCaught = await preload(['remove-background']).catch((error: unknown) => error);
    expect(oomCaught).toBeInstanceOf(PictureModelsError);
    expect((oomCaught as PictureModelsError).code).toBe('out-of-memory');
    expect((oomCaught as PictureModelsError).cause).toBe(oomError);
  });

  it('tells a worker that crashed from one whose script never loaded', async ({ onTestFinished }) => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => quiet.mockRestore());
    const failWith = async (message?: string) => {
      const started = FakeWorker.instances.length;
      const caught = removeBackground(new FakeBitmap(4, 4) as unknown as ImageBitmap).catch((error: unknown) => error);
      await vi.waitFor(() => expect(FakeWorker.instances[started]?.posted).toHaveLength(1));
      FakeWorker.instances[started]!.fail(message);
      return caught;
    };

    expect(await failWith('Uncaught TypeError: x is undefined')).toMatchObject({ code: 'failed' });
    // A script that doesn't load fires an error with no message.
    expect(await failWith()).toMatchObject({ code: 'download-failed' });
  });

  it('starts a new worker after one that is spent, and fails what still waited in it', async () => {
    globalThis.Worker = class SilentWorker extends FakeWorker {
      constructor() {
        super();
        this.onRequest = () => {};
      }
    } as unknown as typeof Worker;
    const picture = new FakeBitmap(4, 4) as unknown as ImageBitmap;
    const spend = (worker: FakeWorker) =>
      worker.emit({ type: 'error', requestId: 1e6, code: 'download-failed', message: 'no runtime', isSpent: true });
    const stop = new AbortController();
    const cancelled = removeBackground(picture, { signal: stop.signal }).catch((error: unknown) => error);
    const waiting = removeBackground(picture).catch((error: unknown) => error);
    await vi.waitFor(() => expect(FakeWorker.instances[0]?.posted).toHaveLength(2));
    stop.abort();

    // Even when the job that found out was cancelled meanwhile.
    spend(FakeWorker.instances[0]!);
    expect(await cancelled).toMatchObject({ code: 'cancelled' });
    expect(await waiting).toMatchObject({ code: 'download-failed' });
    expect(FakeWorker.instances[0]!.terminated).toBe(true);

    globalThis.Worker = FakeWorker as unknown as typeof Worker;
    await preload(['remove-background']);
    expect(FakeWorker.instances).toHaveLength(2);
  });

  it('closes the copy of a job cancelled after copying and before sending', async ({ onTestFinished }) => {
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const copy = new FakeBitmap(4, 4);
    globalThis.createImageBitmap = vi.fn(async () => copy) as unknown as typeof createImageBitmap;
    const stop = new AbortController();
    // The saved backend is read in between.
    vi.stubGlobal('localStorage', { getItem: () => { stop.abort(); return null; } });

    const picture = new FakeBitmap(4, 4) as unknown as ImageBitmap;
    await expect(removeBackground(picture, { signal: stop.signal })).rejects.toMatchObject({ code: 'cancelled' });
    expect(copy.closed).toBe(true);
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('frees what a cancelled job still brings: its bitmap here, its selection in the worker', async () => {
    globalThis.Worker = class SlowWorker extends FakeWorker {
      constructor() {
        super();
        this.onRequest = (self, request) => {
          if (request.type !== 'release') return;
          const { requestId } = request;
          queueMicrotask(() => self.emit({ type: 'result', requestId, payload: { kind: 'release', remainingCount: 0 } }));
        };
      }
    } as unknown as typeof Worker;
    const picture = new FakeBitmap(4, 4) as unknown as ImageBitmap;
    const stop = new AbortController();
    const cancelled = [removeBackground, prepareSelection].map((job) =>
      job(picture, { signal: stop.signal }).catch((error: unknown) => error),
    );
    await vi.waitFor(() => expect(FakeWorker.instances[0]?.posted).toHaveLength(2));
    const slow = FakeWorker.instances[0]!;
    const [cutting, selecting] = slow.posted.map(({ request }) => (request as { requestId: number }).requestId);
    stop.abort();
    expect(await Promise.all(cancelled)).toMatchObject([{ code: 'cancelled' }, { code: 'cancelled' }]);

    // Both had finished in the worker before the cancel reached it.
    const cutout = new FakeBitmap(4, 4);
    const mask = { width: 4, height: 4, values: new Uint8ClampedArray(16) };
    slow.emit({
      type: 'result',
      requestId: cutting!,
      payload: { kind: 'remove-background', cutout: cutout as unknown as ImageBitmap, mask },
    });
    slow.emit({ type: 'result', requestId: selecting!, payload: { kind: 'prepare-selection', encodingId: 7 } });
    expect(cutout.closed).toBe(true);
    expect(slow.posted.at(-1)!.request).toEqual({ type: 'close-selection', encodingId: 7 });
  });

  it('sends the brush mask to the worker and transfers its buffer without scanning pixels on the main thread', async () => {
    const picture = new FakeBitmap(4, 4) as unknown as ImageBitmap;
    const allZeroMask = new Uint8ClampedArray(16);

    globalThis.Worker = class RemoveObjectWorker extends FakeWorker {
      constructor() {
        super();
        this.onRequest = (selfWorker, request) => {
          queueMicrotask(() => {
            if (request.type === 'remove-object') {
              selfWorker.emit({
                type: 'error',
                requestId: request.requestId,
                code: 'empty-mask',
                message: 'picture-models.remove-object: brushed mask is empty',
                isSpent: false,
              });
            } else if (request.type === 'release') {
              selfWorker.emit({
                type: 'result',
                requestId: request.requestId,
                payload: { kind: 'release', remainingCount: 0 },
              });
            }
          });
        };
      }
    } as unknown as typeof Worker;

    await expect(removeObject(picture, { width: 4, height: 4, values: allZeroMask })).rejects.toMatchObject({
      code: 'empty-mask',
    });

    expect(FakeWorker.instances).toHaveLength(1);
    const sent = FakeWorker.instances[0]!.posted[0]!;
    expect(sent.request.type).toBe('remove-object');
    if (sent.request.type === 'remove-object') {
      expect(sent.transfer).toContain(sent.request.brushed.values.buffer);
      expect(sent.request.brushed.values.buffer).not.toBe(allZeroMask.buffer);
    }
    expect(allZeroMask.byteLength).toBe(16);
  });
});
