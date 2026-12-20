import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareSelection, preload, release, removeBackground, removeObject } from './client';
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

  constructor() {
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

  terminate(): void {
    this.terminated = true;
  }
}

const originalWorker = globalThis.Worker;
const originalImageBitmap = globalThis.ImageBitmap;
const originalCreateImageBitmap = globalThis.createImageBitmap;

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

  it('wraps bitmap clone failures as PictureModelsError out-of-memory with cause', async () => {
    const cloneError = new DOMException('Could not allocate bitmap', 'InvalidStateError');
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

  it('wraps worker startup failures as PictureModelsError download-failed (or out-of-memory) with cause', async () => {
    const startError = new Error('module worker script failed to load');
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
    expect((caught as PictureModelsError).code).toBe('download-failed');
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
