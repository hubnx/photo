import { hash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { JOB_MODELS } from './models';
import type { WorkerRequest, WorkerResponse } from './protocol';

interface MockSession {
  inputNames: string[];
  outputNames: string[];
  inputMetadata: Array<{ isTensor: boolean; type: string }>;
  run: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
}

const createSessionMock = vi.fn();
const downloadJobFilesMock = vi.fn();

const makeRuntime = () => ({
  env: { wasm: { proxy: true, wasmPaths: {} } },
  Tensor: class MockTensor {
    disposed = false;
    constructor(
      readonly type: string,
      readonly data: ArrayLike<number>,
      readonly dims: number[],
    ) {}
    dispose(): void {
      this.disposed = true;
    }
  },
  InferenceSession: {
    create: (...args: unknown[]) => createSessionMock(...args),
  },
});

vi.mock('onnxruntime-web/webgpu', () => makeRuntime());
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url', () => ({ default: '/ort-wasm.wasm' }));
vi.mock('onnxruntime-web/wasm', () => makeRuntime());
vi.mock('onnxruntime-web/ort-wasm-simd-threaded.wasm?url', () => ({ default: '/ort-wasm-small.wasm' }));

vi.mock('./cache', () => ({
  downloadJobFiles: (...args: unknown[]) => downloadJobFilesMock(...args),
}));

class FakeImageData {
  readonly data: Uint8ClampedArray;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

class FakeBitmap {
  static made: FakeBitmap[] = [];
  closed = false;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    FakeBitmap.made.push(this);
  }
  close(): void {
    this.closed = true;
  }
}

class FakeOffscreenCanvas {
  constructor(
    public width: number,
    public height: number,
  ) {
    FakeOffscreenCanvas.made.push(this);
  }
  static made: FakeOffscreenCanvas[] = [];
  static asked: unknown[] = [];
  getContext(...asked: unknown[]): Record<string, unknown> {
    FakeOffscreenCanvas.asked.push(asked);
    return {
      drawImage: () => {},
      getImageData: (_x: number, _y: number, width: number, height: number) => new FakeImageData(width, height),
      putImageData: () => {},
    };
  }
  transferToImageBitmap(): ImageBitmap {
    return new FakeBitmap(this.width, this.height) as unknown as ImageBitmap;
  }
  static encode: () => Promise<Blob> = async () => new Blob(['png']);
  convertToBlob(): Promise<Blob> {
    return FakeOffscreenCanvas.encode();
  }
}

const originalSelf = globalThis.self;
const originalOffscreenCanvas = globalThis.OffscreenCanvas;
const originalImageData = globalThis.ImageData;

interface WorkerHarness {
  send(request: WorkerRequest): Promise<WorkerResponse>;
  messages: WorkerResponse[];
}

async function bootWorker(name = 'picture-models-test-worker', build: 'webgpu' | 'wasm' = 'webgpu'): Promise<WorkerHarness> {
  vi.resetModules();

  const messages: WorkerResponse[] = [];
  const waiters = new Map<number, (response: WorkerResponse) => void>();
  let messageListener: ((event: MessageEvent<WorkerRequest>) => void) | undefined;

  const fakeSelf = {
    name,
    location: { href: 'https://photo.hubnx.test/' },
    addEventListener(type: string, listener: (event: MessageEvent<WorkerRequest>) => void) {
      if (type === 'message') messageListener = listener;
    },
    postMessage(message: WorkerResponse) {
      messages.push(message);
      if (message.type === 'result' || message.type === 'error') {
        const resolve = waiters.get(message.requestId);
        if (resolve) {
          waiters.delete(message.requestId);
          resolve(message);
        }
      }
    },
  };

  Object.defineProperty(globalThis, 'self', { value: fakeSelf, configurable: true, writable: true });
  globalThis.OffscreenCanvas = FakeOffscreenCanvas as unknown as typeof OffscreenCanvas;
  globalThis.ImageData = FakeImageData as unknown as typeof ImageData;

  await (build === 'webgpu' ? import('./worker-webgpu') : import('./worker-wasm'));

  return {
    messages,
    send(request: WorkerRequest): Promise<WorkerResponse> {
      return new Promise((resolve) => {
        // A cancel has no answer of its own: its job answers.
        if (request.type !== 'cancel' && 'requestId' in request) {
          waiters.set(request.requestId, resolve);
        }
        messageListener?.({ data: request } as MessageEvent<WorkerRequest>);
      });
    },
  };
}

/** What a model gives for a picture with a subject, here its top half. */
const SUBJECT = new Float32Array(512 * 512).fill(5).fill(-5, 512 * 256);

function makeBgSession(outputData: Float32Array): MockSession {
  return {
    inputNames: ['input'],
    outputNames: ['output'],
    inputMetadata: [{ isTensor: true, type: 'float32' }],
    run: vi.fn(async () => ({
      output: {
        type: 'float32',
        data: outputData,
        dims: [1, 1, 512, 512],
        dispose: vi.fn(),
      },
    })),
    release: vi.fn(async () => {}),
  };
}

describe('worker WebGPU checks, SlimSAM cleanup, and preload fallback', () => {
  beforeEach(() => {
    createSessionMock.mockReset();
    downloadJobFilesMock.mockReset();
    downloadJobFilesMock.mockImplementation(async (files: unknown[]) =>
      files.map(() => new Uint8Array([0x08, 0x08, 0x12])),
    );
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'self', { value: originalSelf, configurable: true, writable: true });
    globalThis.OffscreenCanvas = originalOffscreenCanvas;
    globalThis.ImageData = originalImageData;
  });

  it.each([
    ['bundled-models', 'remove-background', true],
    ['bundled-models', 'upscale', true],
    ['', 'remove-background', false],
    ['bundled-models', 'remove-object', false],
  ] as const)('loads %s / %s with the right URL, cache and progress', async (name, job, bundled) => {
    const worker = await bootWorker(name);
    const { bundledModelPath, modelSpecFor } = await import('./models');
    const { downloadJobFiles } = await vi.importActual<typeof import('./cache')>('./cache');
    // Run the real download and cache logic with a two-byte ONNX header.
    downloadJobFilesMock.mockImplementation((files: { url: string }[], options) =>
      downloadJobFiles(files.map(file => ({ ...file, expectedBytes: 2 })), options));
    createSessionMock.mockResolvedValue(makeBgSession(SUBJECT));
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(new Uint8Array([8, 1])));
    const open = vi.fn(async () => ({ match: vi.fn(), put: vi.fn() }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('caches', { open });
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const reply = await worker.send({ type: 'preload', requestId: 1, jobs: [job], backend: 'wasm' });
    expect(reply.type).toBe('result');
    const urls = modelSpecFor(job).files.map(file => bundled
      ? 'https://photo.hubnx.test' + bundledModelPath(job, file) : file.url);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(urls);
    expect(open).toHaveBeenCalledTimes(bundled ? 0 : 1);
    const stages = worker.messages.filter(m => m.type === 'progress').map(m => m.progress.stage);
    expect([...new Set(stages)]).toEqual(bundled ? ['preparing'] : ['downloading', 'preparing']);
  });

  const triedOn = () => createSessionMock.mock.calls.map(([, options]) => options.executionProviders[0]);
  const isFallback = (message: WorkerResponse) => message.type === 'backend-fallback';
  const removeFrom = (requestId: number) => ({
    type: 'remove-background' as const,
    requestId,
    picture: new FakeBitmap(4, 4) as unknown as ImageBitmap,
    backend: 'webgpu' as const,
  });

  // A Mac's older graphics card, on a picture with a clear subject: opacities of 4 to 39 in Chromium, 232 to 233 in Safari.
  it.each([['faint', -4.2, -1.7], ['even', 2.31, 2.35]])('has WASM look again at a %s WebGPU mask, and takes its answer', async (_kind, some, others) => {
    const brokenWebGpu = new Float32Array(512 * 512).fill(some).fill(others, 512 * 256); // both in the small picture's mask
    const smoke = new Float32Array(512 * 512).fill(0.2);
    const opacityOf = (response: WorkerResponse) =>
      response.type === 'result' && response.payload.kind === 'remove-background' ? response.payload.mask.values[0] : null;

    createSessionMock.mockResolvedValueOnce(makeBgSession(brokenWebGpu)).mockResolvedValueOnce(makeBgSession(SUBJECT));
    let worker = await bootWorker();
    expect(opacityOf(await worker.send(removeFrom(1)))).toBe(253);
    expect(worker.messages.filter(isFallback)).toHaveLength(1);

    // Smoke is flat on both: a cut-out all the same, and WebGPU wasn't wrong.
    createSessionMock.mockReset();
    createSessionMock.mockImplementation(async () => makeBgSession(smoke));
    worker = await bootWorker();
    expect(opacityOf(await worker.send(removeFrom(1)))).toBe(51);
    expect(opacityOf(await worker.send(removeFrom(2)))).toBe(51);
    expect(worker.messages.some(isFallback)).toBe(false);
    expect(triedOn()).toEqual(['webgpu', 'wasm', 'webgpu', 'wasm']);
  });

  it('believes a WebGPU mask with contrast, and has ONNX Runtime log errors only', async () => {
    const session = makeBgSession(SUBJECT);
    createSessionMock.mockResolvedValue(session);
    const worker = await bootWorker();
    await worker.send(removeFrom(1));
    expect(triedOn()).toEqual(['webgpu']);
    const ort = await import('onnxruntime-web/webgpu');
    expect(ort.env.logLevel).toBe('error');
    expect(createSessionMock.mock.calls[0]![1]).toMatchObject({ logSeverityLevel: 3 });
    expect(session.run.mock.calls.map(([, options]) => options)).toEqual([{ logSeverityLevel: 3 }]);
  });

  it("does every job on the processor with the processor's runtime, tells no page to remember that, and keeps no copy of the model", async () => {
    const file = new Uint8Array(3);
    downloadJobFilesMock.mockResolvedValue([file]);
    createSessionMock.mockResolvedValue(makeBgSession(new Float32Array(512 * 512).fill(0.2))); // flat: WebGPU's would be made again
    const worker = await bootWorker(undefined, 'wasm');
    expect((await worker.send(removeFrom(1))).type).toBe('result');
    expect(triedOn()).toEqual(['wasm']);
    expect(worker.messages.some(isFallback)).toBe(false);
    expect(file.buffer.byteLength).toBe(0);
    const ort = await import('onnxruntime-web/wasm');
    expect(ort.env.wasm.wasmPaths).toEqual({ wasm: 'https://photo.hubnx.test/ort-wasm-small.wasm' });
  });

  it("runs the background model by our own steps, whose weights all lie in the model's own file", async () => {
    const file = new Uint8Array([0x08, 0x08, 0x12]);
    downloadJobFilesMock.mockResolvedValue([file]);
    createSessionMock.mockResolvedValue(makeBgSession(SUBJECT));
    await (await bootWorker()).send(removeFrom(1));
    const [graph, { externalData }] = createSessionMock.mock.calls[0]!;
    expect(externalData).toEqual([{ path: 'weights', data: file }]);
    // The file graphs/make.py read and what it made of it, by its own words: neither changes without the other.
    const { expectedBytes, sha256 } = JOB_MODELS['remove-background'].files[0]!;
    expect(sha256).toBe('eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516');
    expect(hash('sha256', graph)).toBe('2a47f9bc0d59c0103ba5a21d5c02cd2c9ffb22429f75218983b9b0659d944adc');
    const places = new TextDecoder('latin1').decode(graph).matchAll(/offset[^]{2}(\d+)[^]{4}length[^]{2}(\d+)/g);
    const ends = Array.from(places, ([, offset, length]) => Number(offset) + Number(length));
    expect(ends.length).toBeGreaterThan(300);
    expect(Math.max(...ends)).toBeLessThanOrEqual(expectedBytes!);
  });

  it('has WASM look again when the clicks select nothing, or everything, on WebGPU', async () => {
    const tensor = (data: Float32Array, dims: number[]) => ({ type: 'float32', data, dims, dispose: vi.fn() });
    /** The logits of the mask's top and bottom half: above 0 is selected. */
    type Halves = readonly [number, number];
    const makeSelectSessions = ([top, bottom]: Halves) => {
      const encoder = makeBgSession(new Float32Array(1));
      encoder.run = vi.fn(async () => ({ image_embeddings: tensor(new Float32Array(1), [1]) }));
      const decoder = makeBgSession(new Float32Array(1));
      decoder.inputNames = ['input_points', 'input_labels', 'image_embeddings'];
      decoder.run = vi.fn(async () => ({
        iou_scores: tensor(new Float32Array([0.5, 0.9, 0.1]), [1, 1, 3]),
        pred_masks: tensor(Float32Array.from({ length: 3 * 256 * 256 }, (_, index) => (index % (256 * 256) < 256 * 128 ? top : bottom)), [1, 1, 3, 256, 256]),
      }));
      return [encoder, decoder];
    };
    const select = async (onWebGpu: Halves, onWasm: Halves) => {
      createSessionMock.mockReset();
      for (const session of [...makeSelectSessions(onWebGpu), ...makeSelectSessions(onWasm)]) {
        createSessionMock.mockResolvedValueOnce(session);
      }
      const worker = await bootWorker();
      const picture = new FakeBitmap(4, 4) as unknown as ImageBitmap;
      await worker.send({ type: 'prepare-selection', requestId: 1, picture, backend: 'webgpu' });
      const answer = await worker.send({
        type: 'select', requestId: 2, encodingId: 1, include: [{ x: 1, y: 1 }], backend: 'webgpu',
      });
      return { answer, isRemembered: worker.messages.some(isFallback) };
    };

    for (const flat of [[-5, -5], [5, 5]] as const) {
      expect(await select(flat, [5, -5])).toMatchObject({ answer: { type: 'result' }, isRemembered: true });
    }
    // The same on both: nothing under those clicks, or an object that fills the picture, and WebGPU wasn't wrong.
    expect(await select([-5, -5], [-5, -5])).toMatchObject({ answer: { code: 'empty-mask' }, isRemembered: false });
    expect(await select([5, 5], [5, 5])).toMatchObject({ answer: { type: 'result' }, isRemembered: false });
  });

  it('makes every picture in memory: one on the graphics card goes with the worker on an Android phone', async () => {
    createSessionMock.mockImplementation(async () => makeBgSession(new Float32Array(512 * 512).fill(0.8)));
    const worker = await bootWorker();
    FakeOffscreenCanvas.asked = [];
    expect(await worker.send(removeFrom(1))).toMatchObject({ type: 'result' });
    expect(FakeOffscreenCanvas.asked.length).toBeGreaterThan(1);
    for (const asked of FakeOffscreenCanvas.asked) expect(asked).toEqual(['2d', { willReadFrequently: true }]);
  });

  it("cuts a picture out a few rows at a time, once the picture itself is let go: a second copy is a lot for a phone", async () => {
    const [width, height] = [2, 600];
    const values = Uint8ClampedArray.from({ length: width * height }, (_, index) => index % 251);
    const held = new Uint8ClampedArray(width * height * 4).fill(255);
    held[200 * 4 + 3] = 128; // see-through before the cut-out
    const picture = new FakeBitmap(width, height);
    const reads: unknown[] = [];
    const context = vi.spyOn(FakeOffscreenCanvas.prototype, 'getContext').mockImplementation(() => ({
      drawImage: () => {},
      getImageData: (_x: number, top: number, wide: number, high: number) => {
        reads.push([top, high, picture.closed]);
        const rows = new FakeImageData(wide, high);
        rows.data.set(held.subarray(top * wide * 4, (top + high) * wide * 4));
        return rows;
      },
      putImageData: (rows: FakeImageData, _x: number, top: number) => { held.set(rows.data, top * width * 4); },
    }));
    onTestFinished(() => context.mockRestore());
    const worker = await bootWorker(undefined, 'wasm');
    const mask = { width, height, values: values.slice() };
    const answer = await worker.send({ type: 'cut-out', requestId: 1, picture: picture as unknown as ImageBitmap, mask });
    expect(answer).toMatchObject({ type: 'result', payload: { kind: 'remove-background', cutout: { width, height }, mask: { width, height, values } } });
    expect(reads).toEqual([[0, 256, true], [256, 256, true], [512, 88, true]]);
    expect(held.filter((_, index) => index % 4 === 3)).toEqual(values.map((value, index) => (index === 200 ? 100 : value)));
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  it('finds nothing when a small picture has no pixel for the speck that the model found', async () => {
    const speck = new Float32Array(512 * 512);
    speck[512 + 1] = 1;
    createSessionMock.mockResolvedValue(makeBgSession(speck));
    expect(await (await bootWorker()).send(removeFrom(1))).toMatchObject({ code: 'empty-mask' });
  });

  it('closes a cut-out that could not be sent to the page', async () => {
    createSessionMock.mockResolvedValue(makeBgSession(SUBJECT));
    const worker = await bootWorker();
    const page = self as unknown as { postMessage: (message: WorkerResponse) => void };
    const { postMessage } = page;
    page.postMessage = (message) => {
      if (message.type === 'result') throw new Error('out of memory');
      postMessage(message);
    };
    FakeBitmap.made = [];
    expect(await worker.send(removeFrom(1))).toMatchObject({ type: 'error', code: 'out-of-memory' });
    expect(FakeBitmap.made.map(({ closed }) => closed)).toEqual([true, true]); // the photo, and the cut-out
  });

  it('leaves no bitmap open when the mask cannot be made into a PNG', async () => {
    createSessionMock.mockImplementation(async () => makeBgSession(new Float32Array(512 * 512).fill(0.8)));
    const worker = await bootWorker();
    onTestFinished(() => { FakeOffscreenCanvas.encode = async () => new Blob(['png']); });
    FakeBitmap.made = [];
    FakeOffscreenCanvas.encode = async () => { throw new Error('encoding failed'); };
    expect(await worker.send({ ...removeFrom(1), encode: 'png' })).toMatchObject({ type: 'error', code: 'failed' });
    expect(FakeBitmap.made.map(({ closed }) => closed)).toEqual([true]); // the picture it was sent
  });

  it('never has the page remember WASM for a job that was cancelled', async () => {
    createSessionMock.mockRejectedValueOnce(new Error('WebGPU broke'));
    let started!: () => void;
    const starts = new Promise<void>((resolve) => { started = resolve; });
    let finish!: (session: MockSession) => void;
    createSessionMock.mockImplementationOnce(() => {
      started();
      return new Promise((resolve) => { finish = resolve; });
    });
    const worker = await bootWorker();
    const answer = worker.send({ type: 'preload', requestId: 1, jobs: ['remove-background'], backend: 'webgpu' });
    await starts;
    void worker.send({ type: 'cancel', requestId: 1 });
    finish(makeBgSession(new Float32Array(512 * 512).fill(0.8)));
    await answer;
    expect(worker.messages.some(isFallback)).toBe(false);
  });

  it('falls back to WASM on WebGPU blank mask (all zeros), NaN output, or size mismatch', async () => {
    // 1. All-zero blank mask on WebGPU
    createSessionMock
      .mockResolvedValueOnce(makeBgSession(new Float32Array(512 * 512)))
      .mockResolvedValueOnce(makeBgSession(SUBJECT));
    let worker = await bootWorker();
    let response = await worker.send({
      type: 'remove-background',
      requestId: 1,
      picture: new FakeBitmap(4, 4) as unknown as ImageBitmap,
      backend: 'webgpu',
    });
    expect(response.type).toBe('result');
    expect(worker.messages.some((message) => message.type === 'backend-fallback')).toBe(true);

    // 2. NaN output on WebGPU
    const nanOutput = new Float32Array(512 * 512).fill(0.5);
    nanOutput[10] = Number.NaN;
    createSessionMock.mockReset();
    createSessionMock
      .mockResolvedValueOnce(makeBgSession(nanOutput))
      .mockResolvedValueOnce(makeBgSession(SUBJECT));
    worker = await bootWorker();
    response = await worker.send({
      type: 'remove-background',
      requestId: 2,
      picture: new FakeBitmap(4, 4) as unknown as ImageBitmap,
      backend: 'webgpu',
    });
    expect(response.type).toBe('result');
    expect(worker.messages.some((message) => message.type === 'backend-fallback')).toBe(true);

    // 3. Size mismatch on WebGPU
    createSessionMock.mockReset();
    createSessionMock
      .mockResolvedValueOnce(makeBgSession(new Float32Array(100).fill(0.5)))
      .mockResolvedValueOnce(makeBgSession(SUBJECT));
    worker = await bootWorker();
    response = await worker.send({
      type: 'remove-background',
      requestId: 3,
      picture: new FakeBitmap(4, 4) as unknown as ImageBitmap,
      backend: 'webgpu',
    });
    expect(response.type).toBe('result');
    expect(worker.messages.some((message) => message.type === 'backend-fallback')).toBe(true);
  });

  it('says out of memory for a picture that lost its pixels on the way', async () => {
    const worker = await bootWorker();
    const lost = { requestId: 1, backend: 'webgpu', picture: new FakeBitmap(0, 0) as unknown as ImageBitmap } as const;
    const brushed = { width: 4, height: 4, values: new Uint8ClampedArray(16).fill(255) };
    for (const request of [
      { ...lost, type: 'remove-background' },
      { ...lost, type: 'prepare-selection' },
      { ...lost, type: 'remove-object', brushed },
      { ...lost, type: 'upscale', factor: 2 },
    ] as const) {
      expect(await worker.send(request)).toMatchObject({ type: 'error', code: 'out-of-memory' });
    }
    expect(createSessionMock).not.toHaveBeenCalled();
  });

  it('tells a model that finds no room from a picture that is too large', async () => {
    const full = { inputNames: ['input'], outputNames: ['output'], inputMetadata: [], release: async () => {}, run: async () => { throw new Error('std::bad_alloc'); } };
    createSessionMock.mockResolvedValue(full);
    const ask = { requestId: 1, backend: 'wasm', picture: new FakeBitmap(200, 200) as unknown as ImageBitmap } as const;

    // The background's model sees every picture at one size. What it upscales stands beside the model, and grows with the picture.
    expect(await (await bootWorker()).send({ ...ask, type: 'remove-background' })).toMatchObject({ code: 'no-room-for-model' });
    expect(await (await bootWorker()).send({ ...ask, type: 'upscale', factor: 2 })).toMatchObject({ code: 'out-of-memory' });
  });

  it('reuses one input buffer across upscale tiles on webgpu and wasm workers', async () => {
    for (const build of ['webgpu', 'wasm'] as const) {
      const seenBuffers: ArrayBufferLike[] = [];
      const output = new Float32Array(3 * 512 * 512).fill(0.5);
      createSessionMock.mockReset();
      createSessionMock.mockResolvedValue({
        inputNames: ['image'],
        outputNames: ['upscaled'],
        inputMetadata: [{ isTensor: true, type: 'float32' }],
        run: vi.fn(async (feeds: Record<string, { data: Float32Array }>) => {
          seenBuffers.push(feeds['image']!.data.buffer);
          return { upscaled: { type: 'float32', data: output, dims: [1, 3, 512, 512], dispose: vi.fn() } };
        }),
        release: vi.fn().mockResolvedValue(undefined),
      });
      const worker = await bootWorker('picture-models-test-worker', build);
      const response = await worker.send({
        type: 'upscale',
        requestId: 1,
        backend: 'wasm',
        picture: new FakeBitmap(140, 128) as unknown as ImageBitmap,
        factor: 4,
      });
      expect(response.type).toBe('result');
      expect(seenBuffers).toHaveLength(2);
      expect(seenBuffers[1]).toBe(seenBuffers[0]);
    }
  });

  it("tells a job that broke from a runtime that couldn't be fetched", async () => {
    const answer = async (message: string, name = 'Error') => {
      createSessionMock.mockReset();
      createSessionMock.mockRejectedValue(new DOMException(message, name));
      return (await bootWorker()).send(removeFrom(1));
    };

    for (const broken of [
      'Non-zero status code returned while running Conv node',
      "Can't create a session. ERROR_CODE: 1, ERROR_MESSAGE: Failed to fetch type shape info for the index 0",
    ]) {
      expect(await answer(broken)).toMatchObject({ code: 'failed', isSpent: false });
      expect(triedOn()).toEqual(['webgpu', 'wasm']);
    }
    // What a lost graphics card can say: nobody cancelled the job.
    expect(await answer('The device was lost', 'AbortError')).toMatchObject({ code: 'failed', isSpent: false });
    expect(triedOn()).toEqual(['webgpu', 'wasm']);
    for (const offline of [
      'no available backend found. ERR: [wasm] TypeError: Failed to fetch dynamically imported module: /ort.mjs',
      'no available backend found. ERR: [wasm] TypeError: error loading dynamically imported module: /ort.mjs',
      'no available backend found. ERR: [wasm] TypeError: Importing a module script failed.',
      'Aborted(both async and sync fetching of the wasm failed)',
    ]) {
      expect(await answer(offline)).toMatchObject({ code: 'download-failed' });
      // Being offline says nothing about WebGPU.
      expect(triedOn()).toEqual(['webgpu']);
    }
  });

  it('gives WebGPU up only for a WASM that did better', async () => {
    const blank = new Float32Array(512 * 512);
    createSessionMock.mockResolvedValueOnce(makeBgSession(blank)).mockResolvedValueOnce(makeBgSession(blank));
    const worker = await bootWorker();

    // A picture with no subject: both find nothing, so the next one goes to WebGPU again.
    expect(await worker.send(removeFrom(1))).toMatchObject({ code: 'empty-mask' });
    expect(worker.messages.some(isFallback)).toBe(false);
    createSessionMock.mockResolvedValueOnce(makeBgSession(blank)).mockResolvedValueOnce(makeBgSession(SUBJECT));
    expect((await worker.send(removeFrom(2))).type).toBe('result');
    expect(worker.messages.filter(isFallback)).toHaveLength(1);
    expect((await worker.send(removeFrom(3))).type).toBe('result');
    expect(triedOn()).toEqual(['webgpu', 'wasm', 'webgpu', 'wasm']);
  });

  it('says it is spent when the runtime could not start, which the runtime remembers', async () => {
    const answer = async (message: string) => {
      createSessionMock.mockReset();
      createSessionMock.mockRejectedValue(new Error(message));
      return (await bootWorker()).send({ type: 'preload', requestId: 1, jobs: ['remove-background'], backend: 'wasm' });
    };

    expect(await answer('no available backend found. ERR: [wasm] TypeError: Failed to fetch')).toMatchObject({
      code: 'download-failed',
      isSpent: true,
    });
    expect(await answer('no available backend found. ERR: [wasm] RangeError: Out of memory')).toMatchObject({
      code: 'no-room-for-model',
      isSpent: true,
    });

    downloadJobFilesMock.mockRejectedValue(new Error('Failed to fetch'));
    // The model's own file: the runtime is well, and what is loaded for the other jobs stays.
    expect(await answer('unused')).toMatchObject({ code: 'download-failed', isSpent: false });
  });

  it('keeps the first reason when neither WebGPU nor WASM could start', async () => {
    createSessionMock
      .mockRejectedValueOnce(new Error('no available backend found. ERR: [webgpu] RangeError: Out of memory'))
      .mockRejectedValueOnce(
        new Error("no available backend found. ERR: [wasm] Error: previous call to 'initializeWebAssembly()' failed."),
      );
    const worker = await bootWorker();

    expect(await worker.send(removeFrom(1))).toMatchObject({ code: 'no-room-for-model', isSpent: true });
    expect(worker.messages.some(isFallback)).toBe(false);

    // When the runtime had started, WASM has the last word.
    createSessionMock
      .mockRejectedValueOnce(new Error("Can't create a session. ERROR_CODE: 1, ERROR_MESSAGE: unknown node"))
      .mockRejectedValueOnce(new Error('bad_alloc'));
    expect(await (await bootWorker()).send(removeFrom(1))).toMatchObject({ code: 'no-room-for-model', isSpent: false });
  });

  it('says so when the runtime could not start, also for a job that was cancelled meanwhile', async () => {
    let worker!: WorkerHarness;
    const cancelledWhile = async (message: string) => {
      createSessionMock.mockReset();
      worker = await bootWorker();
      createSessionMock.mockImplementationOnce(async () => {
        void worker.send({ type: 'cancel', requestId: 1 });
        throw new Error(message);
      });
      return worker.send(removeFrom(1));
    };

    expect(await cancelledWhile('no available backend found. ERR: [webgpu] RangeError: Out of memory')).toMatchObject({
      code: 'no-room-for-model',
      isSpent: true,
    });
    // Without WebGPU, WASM would still have started: the worker is well, and a cancelled job decides nothing for the next.
    for (const reason of ['WebGPU is not supported in current environment', 'Failed to get GPU adapter.']) {
      expect(await cancelledWhile(`no available backend found. ERR: [webgpu] Error: ${reason}`)).toMatchObject({
        code: 'cancelled',
        isSpent: false,
      });
      createSessionMock.mockResolvedValue(makeBgSession(SUBJECT));
      expect((await worker.send(removeFrom(2))).type).toBe('result');
      expect(triedOn()).toEqual(['webgpu', 'webgpu']);
    }
  });

  it('says so also when the second start was never tried, but not once WASM has started', async () => {
    const file = () => [new Uint8Array([0x08, 0x08, 0x12])]; // each read has a copy of its own
    let cancel!: () => void;
    const answer = async () => {
      const worker = await bootWorker();
      cancel = () => void worker.send({ type: 'cancel', requestId: 1 });
      return worker.send(removeFrom(1));
    };
    const failFirstStart = () => {
      createSessionMock.mockReset();
      const reason = 'no available backend found. ERR: [webgpu] RangeError: Out of memory';
      return createSessionMock.mockRejectedValueOnce(new Error(reason));
    };

    for (const whileReadAgain of [
      async () => { cancel(); return file(); },
      async () => { throw new Error('Failed to fetch'); },
    ]) {
      failFirstStart();
      downloadJobFilesMock.mockResolvedValueOnce(file()).mockImplementationOnce(whileReadAgain);
      expect(await answer()).toMatchObject({ code: 'no-room-for-model', isSpent: true });
      expect(triedOn()).toEqual(['webgpu']);
    }

    const session = makeBgSession(new Float32Array(512 * 512).fill(0.8));
    const run = session.run as () => Promise<unknown>;
    session.run = vi.fn(() => { cancel(); return run(); });
    failFirstStart().mockResolvedValueOnce(session);
    expect(await answer()).toMatchObject({ code: 'cancelled', isSpent: false });
    expect(triedOn()).toEqual(['webgpu', 'wasm']);
  });

  it('releases the SlimSAM session that succeeded when its partner fails to initialize', async () => {
    const encoderSession = makeBgSession(new Float32Array(1));
    const decoderSession = makeBgSession(new Float32Array(1));

    // Encoder succeeds, decoder fails
    createSessionMock
      .mockResolvedValueOnce(encoderSession)
      .mockRejectedValueOnce(new Error('decoder init failed'));

    let worker = await bootWorker();
    let response = await worker.send({
      type: 'preload',
      requestId: 1,
      jobs: ['select'],
      backend: 'wasm',
    });
    expect(response.type).toBe('error');
    expect(encoderSession.release).toHaveBeenCalledTimes(1);

    // Decoder succeeds, encoder fails
    createSessionMock.mockReset();
    createSessionMock
      .mockRejectedValueOnce(new Error('encoder init failed'))
      .mockResolvedValueOnce(decoderSession);

    worker = await bootWorker();
    response = await worker.send({
      type: 'preload',
      requestId: 2,
      jobs: ['select'],
      backend: 'wasm',
    });
    expect(response.type).toBe('error');
    expect(decoderSession.release).toHaveBeenCalledTimes(1);
  });

  it('restores earlier sessions released by a WebGPU fallback during a multi-job preload', async () => {
    const bgWebGpu = makeBgSession(new Float32Array(512 * 512).fill(0.8));
    const bgWasm = makeBgSession(new Float32Array(512 * 512).fill(0.8));
    const encoderWasm = makeBgSession(new Float32Array(1));
    const decoderWasm = makeBgSession(new Float32Array(1));

    const providersSeen: Array<string> = [];
    let callIndex = 0;
    createSessionMock.mockImplementation(async (_bytes: Uint8Array, options: { executionProviders: string[] }) => {
      const provider = options.executionProviders[0]!;
      providersSeen.push(provider);
      callIndex += 1;
      // Call 1: remove-background on webgpu succeeds
      if (callIndex === 1) return bgWebGpu;
      // Calls 2 & 3: select encoder/decoder on webgpu fail, triggering fallback to wasm
      if (callIndex === 2 || callIndex === 3) throw new Error('webgpu unsupported for select');
      // Calls 4 & 5: select encoder/decoder retry on wasm and succeed
      if (callIndex === 4) return encoderWasm;
      if (callIndex === 5) return decoderWasm;
      // Call 6: remove-background restored on wasm by preload
      if (callIndex === 6) return bgWasm;
      throw new Error(`unexpected create call ${callIndex}`);
    });

    const worker = await bootWorker();
    const preloadResponse = await worker.send({
      type: 'preload',
      requestId: 1,
      jobs: ['remove-background', 'select'],
      backend: 'webgpu',
    });

    expect(preloadResponse.type).toBe('result');
    expect(bgWebGpu.release).toHaveBeenCalledTimes(1);
    expect(providersSeen).toEqual(['webgpu', 'webgpu', 'webgpu', 'wasm', 'wasm', 'wasm']);

    // Subsequent remove-background reuses the restored WASM session without creating another one.
    const bgResponse = await worker.send({
      type: 'remove-background',
      requestId: 2,
      picture: new FakeBitmap(4, 4) as unknown as ImageBitmap,
      backend: 'webgpu',
    });
    expect(bgResponse.type).toBe('result');
    expect(createSessionMock).toHaveBeenCalledTimes(6);
    expect(bgWasm.run).toHaveBeenCalledTimes(1);
  });
});
