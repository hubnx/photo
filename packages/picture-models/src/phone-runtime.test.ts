import { hash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { float32ArrayToFloat16Bits } from './mask';
import type { ModelFiles, ModelNumbers, OpenModel, PhoneModels, WorkerRequest, WorkerResponse } from './protocol';

class PixelImageData {
  readonly data: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

class PixelBitmap {
  closed = false;
  constructor(readonly width: number, readonly height: number, readonly pixels = new Uint8ClampedArray(width * height * 4).fill(255)) {}
  close(): void { this.closed = true; }
}

class PixelCanvas {
  private readonly pixels: Uint8ClampedArray;
  constructor(readonly width: number, readonly height: number) {
    this.pixels = new Uint8ClampedArray(width * height * 4);
  }
  getContext() {
    const { width, height, pixels } = this;
    return {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      drawImage(source: PixelBitmap | PixelCanvas, _dx: number, _dy: number, dw = source.width, dh = source.height) {
        const src = source instanceof PixelCanvas ? source.pixels : source.pixels;
        if (dw === source.width && dh === source.height && dw === width && dh === height) {
          pixels.set(src);
          return;
        }
        for (let y = 0; y < dh; y++) {
          const sy = Math.min(source.height - 1, Math.floor((y * source.height) / dh));
          for (let x = 0; x < dw; x++) {
            const sx = Math.min(source.width - 1, Math.floor((x * source.width) / dw));
            pixels.set(src.subarray((sy * source.width + sx) * 4, (sy * source.width + sx) * 4 + 4), (y * width + x) * 4);
          }
        }
      },
      getImageData(sx: number, sy: number, sw: number, sh: number): PixelImageData {
        const out = new PixelImageData(sw, sh);
        for (let y = 0; y < sh; y++) {
          const from = ((sy + y) * width + sx) * 4;
          out.data.set(pixels.subarray(from, from + sw * 4), y * sw * 4);
        }
        return out;
      },
      putImageData(image: PixelImageData, dx: number, dy: number): void {
        for (let y = 0; y < image.height; y++) {
          pixels.set(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4), ((dy + y) * width + dx) * 4);
        }
      },
    };
  }
  transferToImageBitmap(): PixelBitmap {
    return new PixelBitmap(this.width, this.height, new Uint8ClampedArray(this.pixels));
  }
}

/** In-process Worker that runs the real worker-phone.ts and transfers phone-model buffers via structuredClone. */
class BridgedWorker {
  static instances: BridgedWorker[] = [];
  static bootId = 0;
  static onRequestPost: ((request: WorkerRequest, worker: BridgedWorker) => void) | null = null;
  static onReplyPost:
    | ((request: Extract<WorkerRequest, { type: 'phone-model-reply' }>, transfer: Transferable[]) => void)
    | null = null;
  terminated = false;
  postedAfterTerminate = 0;
  readonly transfers: Array<{ direction: 'to-page' | 'to-worker'; kind: string; buffers: number }> = [];
  private readonly pageListeners = new Map<string, Set<(event: unknown) => void>>();
  private readonly workerListeners = new Map<string, Set<(event: unknown) => void>>();
  private readonly ready: Promise<void>;

  constructor(readonly url: URL, readonly options: WorkerOptions = {}) {
    BridgedWorker.instances.push(this);
    if (url.pathname.endsWith('/worker-phone.ts')) {
      const workerSelf = {
        name: options.name ?? '',
        location: { href: 'https://photo.hubnx.test/' },
        addEventListener: (type: string, fn: (event: unknown) => void) => {
          (this.workerListeners.get(type) ?? this.workerListeners.set(type, new Set()).get(type)!).add(fn);
        },
        postMessage: (message: WorkerResponse, transfer: Transferable[] = []) => {
          if (this.terminated) return;
          let delivered = message;
          if (message.type === 'phone-model') {
            this.transfers.push({ direction: 'to-page', kind: message.call.kind, buffers: transfer.length });
            delivered = structuredClone(message, { transfer });
          }
          queueMicrotask(() => {
            if (!this.terminated) for (const fn of this.pageListeners.get('message') ?? []) fn({ data: delivered });
          });
        },
      };
      this.ready = (async () => {
        Object.defineProperty(globalThis, 'self', { value: workerSelf, configurable: true, writable: true });
        await import(/* @vite-ignore */ `./worker-phone.ts?boot=${++BridgedWorker.bootId}`);
      })();
    } else {
      this.ready = Promise.resolve();
    }
  }

  addEventListener(type: string, fn: (event: unknown) => void): void {
    (this.pageListeners.get(type) ?? this.pageListeners.set(type, new Set()).get(type)!).add(fn);
  }

  postMessage(request: WorkerRequest, transfer: Transferable[] = []): void {
    if (this.terminated) { this.postedAfterTerminate++; return; }
    BridgedWorker.onRequestPost?.(request, this);
    let delivered = request;
    if (request.type === 'phone-model-reply') {
      BridgedWorker.onReplyPost?.(request, transfer);
      this.transfers.push({ direction: 'to-worker', kind: request.result.ok ? request.result.kind : 'error', buffers: transfer.length });
      delivered = structuredClone(request, { transfer });
    }
    if (!this.url.pathname.endsWith('/worker-phone.ts')) {
      if (request.type === 'preload' || request.type === 'release') {
        queueMicrotask(() => {
          if (this.terminated) return;
          const payload = request.type === 'release' ? { kind: 'release' as const, remainingCount: 0 } : { kind: 'preload' as const };
          for (const fn of this.pageListeners.get('message') ?? []) fn({ data: { type: 'result', requestId: request.requestId, payload } });
        });
      }
      return;
    }
    void this.ready.then(() => {
      if (!this.terminated) for (const fn of this.workerListeners.get('message') ?? []) fn({ data: delivered });
    });
  }

  crash(message = 'worker crashed'): void {
    for (const fn of this.pageListeners.get('error') ?? []) fn({ message });
  }
  terminate(): void { this.terminated = true; }
}

const originals = {
  self: globalThis.self,
  Worker: globalThis.Worker,
  ImageBitmap: globalThis.ImageBitmap,
  createImageBitmap: globalThis.createImageBitmap,
  OffscreenCanvas: globalThis.OffscreenCanvas,
  ImageData: globalThis.ImageData,
  fetch: globalThis.fetch,
};

function solidBitmap(width: number, height: number, r: number, g: number, b: number): ImageBitmap {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) pixels.set([r, g, b, 255], i * 4);
  return new PixelBitmap(width, height, pixels) as unknown as ImageBitmap;
}

function bounded<T>(promise: Promise<T>, ms = 10_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('stalled')), ms); }),
  ]).finally(() => clearTimeout(timer));
}

describe('phone-runtime and worker-phone through the shell door', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.resetModules();
    BridgedWorker.instances = [];
    BridgedWorker.onRequestPost = null;
    BridgedWorker.onReplyPost = null;
    fetchMock = vi.fn(() => { throw new Error('fetch must not be called'); });
    globalThis.Worker = BridgedWorker as unknown as typeof Worker;
    globalThis.ImageBitmap = PixelBitmap as unknown as typeof ImageBitmap;
    globalThis.createImageBitmap = vi.fn(async (source: ImageBitmapSource) => {
      const b = source as unknown as PixelBitmap;
      return new PixelBitmap(b.width, b.height, new Uint8ClampedArray(b.pixels)) as unknown as ImageBitmap;
    }) as unknown as typeof createImageBitmap;
    globalThis.OffscreenCanvas = PixelCanvas as unknown as typeof OffscreenCanvas;
    globalThis.ImageData = PixelImageData as unknown as typeof ImageData;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'self', { value: originals.self, configurable: true, writable: true });
    globalThis.Worker = originals.Worker;
    globalThis.ImageBitmap = originals.ImageBitmap;
    globalThis.createImageBitmap = originals.createImageBitmap;
    globalThis.OffscreenCanvas = originals.OffscreenCanvas;
    globalThis.ImageData = originals.ImageData;
    globalThis.fetch = originals.fetch;
    vi.unstubAllGlobals();
  });

  it('runs a float16 cut-out and a multi-tile float32 upscale through the door byte for byte, without fetching', async () => {
    const openedFiles: ModelFiles[] = [];
    const seenBgInputs: ModelNumbers[] = [];
    const seenUpscaleInputs: ModelNumbers[] = [];
    const seenOutputs: Array<{ name: string; numbers: ModelNumbers }> = [];
    const closes = { bg: 0, upscale: 0 };

    // Varied float16 and float32 outputs so byte-for-byte comparison catches any offset, endian or value corruption.
    const bgLogits = new Float32Array(512 * 512);
    for (let i = 0; i < 512 * 256; i++) bgLogits[i] = 5 - (i % 7) * 0.25;
    for (let i = 512 * 256; i < 512 * 512; i++) bgLogits[i] = -5 + (i % 7) * 0.25;
    const expectedBgOutputBytes = new Uint8Array(float32ArrayToFloat16Bits(bgLogits).buffer);

    const plane = 512 * 512;
    const upscaleOut = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      upscaleOut[i] = 0.2 + (i % 5) * 0.0001;
      upscaleOut[plane + i] = 0.4 + (i % 5) * 0.0001;
      upscaleOut[2 * plane + i] = 0.8 + (i % 5) * 0.0001;
    }
    const expectedUpscaleOutputBytes = new Uint8Array(upscaleOut.buffer);
    let upscaleTile = 0;

    const { phoneRuntime } = await import('./phone-runtime');
    const realCreate = phoneRuntime.InferenceSession.create.bind(phoneRuntime.InferenceSession);
    vi.spyOn(phoneRuntime.InferenceSession, 'create').mockImplementation((async (...args: Parameters<typeof realCreate>) => {
      const session = await realCreate(...args);
      const realRun = session.run.bind(session) as (...runArgs: unknown[]) => ReturnType<typeof session.run>;
      session.run = (async (...runArgs: unknown[]) => {
        const outputs = await realRun(...runArgs);
        for (const [name, tensor] of Object.entries(outputs)) {
          const data = tensor.data as Uint16Array | Float32Array;
          seenOutputs.push({
            name,
            numbers: {
              type: tensor.type as 'float16' | 'float32',
              dims: [...tensor.dims],
              bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice(),
            },
          });
        }
        return outputs;
      }) as typeof session.run;
      return session;
    }) as typeof realCreate);

    const door: PhoneModels = {
      async open(files: ModelFiles): Promise<OpenModel> {
        openedFiles.push(files);
        if (files.steps instanceof Uint8Array) {
          return {
            inputs: [{ name: 'input_image', type: 'float16' }],
            outputs: ['output_image'],
            async run(inputs) {
              const input = inputs['input_image']!;
              seenBgInputs.push({ type: input.type, dims: [...input.dims], bytes: input.bytes.slice() });
              return { output_image: { type: 'float16', dims: [1, 1, 512, 512], bytes: expectedBgOutputBytes.slice() } };
            },
            async close() { closes.bg++; },
          };
        }
        return {
          inputs: [{ name: 'image', type: 'float32' }],
          outputs: ['upscaled'],
          async run(inputs) {
            const input = inputs['image']!;
            seenUpscaleInputs.push({ type: input.type, dims: [...input.dims], bytes: input.bytes.slice() });
            // Second tile uses an unaligned byteOffset to verify fromModelNumbers handles offset views byte for byte.
            if (upscaleTile++ === 1) {
              const padded = new Uint8Array(expectedUpscaleOutputBytes.byteLength + 1);
              padded.set(expectedUpscaleOutputBytes, 1);
              return { upscaled: { type: 'float32', dims: [1, 3, 512, 512], bytes: padded.subarray(1) } };
            }
            return { upscaled: { type: 'float32', dims: [1, 3, 512, 512], bytes: expectedUpscaleOutputBytes.slice() } };
          },
          async close() { closes.upscale++; },
        };
      },
    };

    const models = await import('./index');
    models.useModelsOf(async () => door);

    // 1. Float16 cut-out both ways.
    const bgPicture = solidBitmap(4, 4, 102, 153, 204);
    const { cutout, mask } = await models.removeBackground(bgPicture);
    expect([mask.width, mask.height]).toEqual([4, 4]);
    expect(mask.values[0]).toBeGreaterThan(240);
    expect(mask.values[12]).toBeLessThan(15);
    expect((cutout as unknown as PixelBitmap).pixels[3]).toBe(mask.values[0]);
    expect((cutout as unknown as PixelBitmap).pixels[12 * 4 + 3]).toBe(mask.values[12]);

    const expectedF32 = new Float32Array(3 * 512 * 512);
    const mean = [0.485, 0.456, 0.406], std = [0.229, 0.224, 0.225], rgb = [102, 153, 204];
    for (let c = 0; c < 3; c++) expectedF32.fill((rgb[c]! / 255 - mean[c]!) / std[c]!, c * 512 * 512, (c + 1) * 512 * 512);
    expect(seenBgInputs[0]).toEqual({
      type: 'float16',
      dims: [1, 3, 512, 512],
      bytes: new Uint8Array(float32ArrayToFloat16Bits(expectedF32).buffer),
    });
    expect(seenOutputs[0]).toEqual({
      name: 'output_image',
      numbers: { type: 'float16', dims: [1, 1, 512, 512], bytes: expectedBgOutputBytes },
    });

    // 2. Multi-tile float32 upscaling (140×128 = 2 tiles).
    const { upscaled } = await models.upscale(solidBitmap(140, 128, 51, 102, 153), { factor: 4 });
    const upBitmap = upscaled as unknown as PixelBitmap;
    expect([upBitmap.width, upBitmap.height]).toEqual([560, 512]);
    expect([...upBitmap.pixels.slice(0, 4)]).toEqual([51, 102, 204, 255]);
    expect([...upBitmap.pixels.slice((512 * 560 - 1) * 4)]).toEqual([51, 102, 204, 255]);

    const tilePlane = 128 * 128;
    const expectedTile = new Float32Array(3 * tilePlane);
    expectedTile.fill(51 / 255, 0, tilePlane).fill(102 / 255, tilePlane, 2 * tilePlane).fill(153 / 255, 2 * tilePlane, 3 * tilePlane);
    expect(seenUpscaleInputs).toHaveLength(2);
    for (const seen of seenUpscaleInputs) {
      expect(seen).toEqual({ type: 'float32', dims: [1, 3, 128, 128], bytes: new Uint8Array(expectedTile.buffer) });
    }
    expect(seenOutputs.slice(1)).toEqual([
      { name: 'upscaled', numbers: { type: 'float32', dims: [1, 3, 512, 512], bytes: expectedUpscaleOutputBytes } },
      { name: 'upscaled', numbers: { type: 'float32', dims: [1, 3, 512, 512], bytes: expectedUpscaleOutputBytes } },
    ]);

    // Places asked for, nothing fetched, buffers transferred both ways, unbundled job fails in words.
    expect(openedFiles).toHaveLength(2);
    expect(hash('sha256', openedFiles[0]!.steps as Uint8Array)).toBe(
      '2a47f9bc0d59c0103ba5a21d5c02cd2c9ffb22429f75218983b9b0659d944adc',
    );
    expect(openedFiles[0]!.weights).toEqual({ weights: '/models/remove-background/model_fp16.onnx' });
    expect(openedFiles[1]).toEqual({
      steps: '/models/upscale/model.onnx',
      weights: { 'real_esrgan_general_x4v3.data': '/models/upscale/model.data' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(BridgedWorker.instances.map((w) => w.url.pathname.split('/').at(-1))).toEqual(['worker-phone.ts']);
    const runTransfers = BridgedWorker.instances[0]!.transfers.filter((t) => t.kind === 'run');
    expect(runTransfers).toHaveLength(6);
    for (const t of runTransfers) expect(t.buffers).toBe(1);

    await expect(
      models.removeObject(bgPicture, { width: 4, height: 4, values: new Uint8ClampedArray(16).fill(255) }),
    ).rejects.toMatchObject({ code: 'failed', message: expect.stringMatching(/not bundled/i) });
    expect(fetchMock).not.toHaveBeenCalled();

    await models.release();
    expect(closes).toEqual({ bg: 1, upscale: 1 });
  });

  it('delivers bad_alloc, RangeError and OutOfMemoryError as no-room-for-model on open and out-of-memory on upscale run', async () => {
    const models = await import('./index');
    let failOn: 'open' | 'run' = 'open';
    let makeError = (): Error => new Error('OrtException: std::bad_alloc');
    models.useModelsOf(async () => ({
      async open(): Promise<OpenModel> {
        if (failOn === 'open') throw makeError();
        return {
          inputs: [{ name: 'input', type: 'float32' }],
          outputs: ['output'],
          async run() { throw makeError(); },
          async close() {},
        };
      },
    }));

    const picture = solidBitmap(128, 128, 128, 128, 128);
    const cases: Array<() => Error> = [
      () => new Error('OrtException: std::bad_alloc'),
      () => new RangeError('Invalid array length'),
      () => new Error('java.lang.OutOfMemoryError: heap'),
      () => Object.assign(new Error('Java heap space'), { name: 'OutOfMemoryError' }),
    ];

    for (const nextError of cases) {
      makeError = nextError;
      failOn = 'open';
      await expect(models.removeBackground(picture)).rejects.toMatchObject({ code: 'no-room-for-model' });
      failOn = 'run';
      await expect(models.removeBackground(picture)).rejects.toMatchObject({ code: 'no-room-for-model' });
      await expect(models.upscale(picture, { factor: 2 })).rejects.toMatchObject({ code: 'out-of-memory' });
      await models.release();
    }
  });

  it('replies with an error without a transfer list when posting a model reply fails, unblocking queued jobs', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      let closed = 0, runCount = 0;
      let finishFirstRun!: () => void;
      const models = await import('./index');
      models.useModelsOf(async () => ({
        open: async () => ({
          inputs: [{ name: 'input_image', type: 'float32' }],
          outputs: ['output_image'],
          async run() {
            if (++runCount === 1) await new Promise<void>((resolve) => { finishFirstRun = resolve; });
            const bytes = new Uint8Array(new Float32Array(512 * 512).fill(5).fill(-5, 512 * 256).buffer);
            if (runCount === 1) structuredClone(bytes.buffer, { transfer: [bytes.buffer] }); // detach so reply transfer throws
            return { output_image: { type: 'float32', dims: [1, 1, 512, 512], bytes } };
          },
          close: async () => { closed++; },
        }),
      }));

      const picture = solidBitmap(4, 4, 100, 120, 140);
      const first = bounded(models.removeBackground(picture)).catch((error: unknown) => error);
      await vi.waitFor(() => expect(finishFirstRun).toBeTypeOf('function'), { timeout: 10_000 });
      const second = bounded(models.removeBackground(picture));
      await Promise.resolve(); // let second's bitmap clone finish so release queues after it
      const released = bounded(models.release());
      finishFirstRun();

      expect(await first).toMatchObject({ code: 'failed' });
      expect((await second).mask.values[0]).toBe(253);
      await released;
      expect(closed).toBe(1);
    } finally {
      quiet.mockRestore();
    }
  });

  it('ends the worker and rejects every waiting job when the fallback error reply also fails to post', async () => {
    const quietWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const quietError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let closed = 0;
      let finishRun!: () => void;
      const models = await import('./index');
      models.useModelsOf(async () => ({
        open: async () => ({
          inputs: [{ name: 'input_image', type: 'float32' }],
          outputs: ['output_image'],
          async run() {
            await new Promise<void>((resolve) => { finishRun = resolve; });
            return { output_image: { type: 'float32', dims: [1, 1, 512, 512], bytes: new Uint8Array(512 * 512 * 4) } };
          },
          close: async () => { closed++; },
        }),
      }));

      await models.preload(['remove-background']);
      const first = bounded(models.removeBackground(solidBitmap(4, 4, 10, 20, 30))).catch((error: unknown) => error);
      await vi.waitFor(() => expect(finishRun).toBeTypeOf('function'), { timeout: 10_000 });
      const second = bounded(models.release()).catch((error: unknown) => error);

      const replyAttempts: Array<{ ok: boolean; transfers: number }> = [];
      BridgedWorker.onReplyPost = (request, transfer) => {
        replyAttempts.push({ ok: request.result.ok, transfers: transfer.length });
        throw new Error('worker port closed');
      };
      finishRun();

      expect(await first).toMatchObject({ code: 'failed' });
      expect(await second).toMatchObject({ code: 'failed' });
      expect(replyAttempts).toEqual([{ ok: true, transfers: 1 }, { ok: false, transfers: 0 }]);
      expect(BridgedWorker.instances[0]!.terminated).toBe(true);
      expect(closed).toBe(1);
    } finally {
      quietWarn.mockRestore();
      quietError.mockRestore();
    }
  });

  it.each([true, false])('ends the worker and its models between remove-background and cut-out on a >4 MP picture, and once idle (a touch screen: %s)', async (touch) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: touch && query === '(pointer: coarse)' }));
    const timers = vi.spyOn(globalThis, 'setTimeout');
    const events: string[] = [];
    BridgedWorker.onRequestPost = (request) => {
      if (request.type === 'remove-background' || request.type === 'cut-out') events.push(request.type);
    };

    const models = await import('./index');
    models.useModelsOf(async () => ({
      open: async () => {
        events.push('open');
        return {
          inputs: [{ name: 'input_image', type: 'float16' }],
          outputs: ['output_image'],
          async run() {
            const f16 = float32ArrayToFloat16Bits(new Float32Array(512 * 512).fill(5).fill(-5, 512 * 256));
            return { output_image: { type: 'float16', dims: [1, 1, 512, 512], bytes: new Uint8Array(f16.buffer) } };
          },
          close: async () => { events.push('close'); },
        };
      },
    }));

    const { cutout, mask } = await models.removeBackground(solidBitmap(2001, 2000, 80, 120, 160));
    expect([mask.width, mask.height, mask.values[0], mask.values[2001 * 1999]]).toEqual([2001, 2000, 253, 2]);
    expect([(cutout as unknown as PixelBitmap).width, (cutout as unknown as PixelBitmap).height]).toEqual([2001, 2000]);
    expect(events).toEqual(['remove-background', 'open', 'close', 'cut-out']);
    expect(BridgedWorker.instances.map((w) => w.url.pathname.split('/').at(-1))).toEqual(['worker-phone.ts', 'worker-phone.ts']);
    expect(BridgedWorker.instances.map((w) => w.terminated)).toEqual([true, false]);
    const idle = timers.mock.calls.filter(([, ms]) => ms === 10_000).at(-1)?.[0] as (() => void) | undefined;
    timers.mockRestore();
    idle?.();
    expect(BridgedWorker.instances.map((w) => w.terminated)).toEqual([true, true]);
  });

  it('opens the next model only once one that came too late is closed', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const events: string[] = [];
      const answers: Array<() => void> = [];
      const models = await import('./index');
      models.useModelsOf(async () => ({
        open: () => new Promise<OpenModel>((resolve) => {
          const nth = answers.length + 1;
          events.push(`open ${nth}`);
          answers.push(() => resolve({
            inputs: [{ name: 'input', type: 'float32' }],
            outputs: ['output'],
            run: async () => ({}),
            close: async () => { events.push(`close ${nth}`); },
          }));
        }),
      }));

      const first = models.preload(['upscale']).catch((error: unknown) => error);
      await vi.waitFor(() => expect(events).toEqual(['open 1']), { timeout: 10_000 });
      BridgedWorker.instances[0]!.crash('gone');
      await first;

      const second = models.preload(['upscale']);
      await vi.waitFor(() => expect(BridgedWorker.instances[1]?.transfers.map(({ kind }) => kind)).toEqual(['open']), { timeout: 10_000 });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(events).toEqual(['open 1']);

      answers[0]!();
      await vi.waitFor(() => expect(events).toEqual(['open 1', 'close 1', 'open 2']), { timeout: 10_000 });
      answers[1]!();
      await bounded(second);
    } finally {
      quiet.mockRestore();
    }
  });

  it('closes open models when the worker ends, also one still opening as soon as it stands, and drops late answers', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const closed: string[] = [];
      let resolvePendingOpen!: (model: OpenModel) => void;
      let openCount = 0;

      const models = await import('./index');
      models.useModelsOf(async () => ({
        open(): Promise<OpenModel> {
          openCount++;
          if (openCount === 1) {
            return Promise.resolve({
              inputs: [{ name: 'input', type: 'float32' }],
              outputs: ['output'],
              async run() { return {}; },
              async close() { closed.push('first'); },
            });
          }
          return new Promise((resolve) => { resolvePendingOpen = resolve; });
        },
      }));

      await models.preload(['remove-background']);
      const second = models.preload(['upscale']).catch((error: unknown) => error);
      await vi.waitFor(() => expect(resolvePendingOpen).toBeTypeOf('function'), { timeout: 10_000 });

      const activeWorker = BridgedWorker.instances[0]!;
      activeWorker.crash('terminated by system');
      await second;
      expect(closed).toEqual(['first']);

      resolvePendingOpen({
        inputs: [{ name: 'input', type: 'float32' }],
        outputs: ['output'],
        async run() { return {}; },
        async close() { closed.push('second'); },
      });
      await vi.waitFor(() => expect(closed).toEqual(['first', 'second']), { timeout: 10_000 });
      expect(activeWorker.postedAfterTerminate).toBe(0);
    } finally {
      quiet.mockRestore();
    }
  });

  it('drops a late run() answer after the worker has ended', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let resolveRun!: (outputs: Record<string, ModelNumbers>) => void;
      let closed = false;
      const models = await import('./index');
      models.useModelsOf(async () => ({
        async open(): Promise<OpenModel> {
          return {
            inputs: [{ name: 'input', type: 'float32' }],
            outputs: ['output'],
            run: () => new Promise((resolve) => { resolveRun = resolve; }),
            async close() { closed = true; },
          };
        },
      }));

      const job = models.removeBackground(solidBitmap(4, 4, 10, 20, 30)).catch((error: unknown) => error);
      await vi.waitFor(() => expect(resolveRun).toBeTypeOf('function'), { timeout: 10_000 });

      const activeWorker = BridgedWorker.instances[0]!;
      activeWorker.crash('gone');
      await job;
      expect(closed).toBe(true);

      resolveRun({ output: { type: 'float32', dims: [1, 1, 512, 512], bytes: new Uint8Array(512 * 512 * 4) } });
      await new Promise((resolve) => queueMicrotask(() => queueMicrotask(() => resolve(undefined))));
      expect(activeWorker.postedAfterTerminate).toBe(0);
    } finally {
      quiet.mockRestore();
    }
  });

  it('never starts worker-phone.ts without useModelsOf', async () => {
    const models = await import('./index');
    for (const phone of [false, true]) {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: phone && query === '(pointer: coarse)' }));
      await models.preload(['remove-background']);
      await models.preload(['upscale']);
      await models.release();
    }
    const paths = BridgedWorker.instances.map((w) => w.url.pathname.split('/').at(-1));
    expect(paths.length).toBeGreaterThan(0);
    expect(paths).not.toContain('worker-phone.ts');
  });
});
