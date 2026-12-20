import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

vi.mock('onnxruntime-web/webgpu', () => ({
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
}));

vi.mock('onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url', () => ({
  default: '/ort-wasm.wasm',
}));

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
  closed = false;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  close(): void {
    this.closed = true;
  }
}

class FakeOffscreenCanvas {
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  getContext(): Record<string, unknown> {
    return {
      drawImage: () => {},
      getImageData: (_x: number, _y: number, width: number, height: number) => new FakeImageData(width, height),
      putImageData: () => {},
    };
  }
  transferToImageBitmap(): ImageBitmap {
    return new FakeBitmap(this.width, this.height) as unknown as ImageBitmap;
  }
}

const originalSelf = globalThis.self;
const originalOffscreenCanvas = globalThis.OffscreenCanvas;
const originalImageData = globalThis.ImageData;

interface WorkerHarness {
  send(request: WorkerRequest): Promise<WorkerResponse>;
  messages: WorkerResponse[];
}

async function bootWorker(): Promise<WorkerHarness> {
  vi.resetModules();

  const messages: WorkerResponse[] = [];
  const waiters = new Map<number, (response: WorkerResponse) => void>();
  let messageListener: ((event: MessageEvent<WorkerRequest>) => void) | undefined;

  const fakeSelf = {
    name: 'picture-models-test-worker',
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

  await import('./worker');

  return {
    messages,
    send(request: WorkerRequest): Promise<WorkerResponse> {
      return new Promise((resolve) => {
        if ('requestId' in request) {
          waiters.set(request.requestId, resolve);
        }
        messageListener?.({ data: request } as MessageEvent<WorkerRequest>);
      });
    },
  };
}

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

  it('accepts a soft WebGPU mask whose values are all 1-127 without falling back to WASM', async () => {
    const softProbabilities = new Float32Array(512 * 512).fill(0.2); // 0.2 * 255 = 51 (in 1..127)
    createSessionMock.mockResolvedValueOnce(makeBgSession(softProbabilities));

    const worker = await bootWorker();
    const response = await worker.send({
      type: 'remove-background',
      requestId: 1,
      picture: new FakeBitmap(4, 4) as unknown as ImageBitmap,
      backend: 'webgpu',
    });

    expect(response.type).toBe('result');
    expect(worker.messages.some((message) => message.type === 'backend-fallback')).toBe(false);
    expect(createSessionMock).toHaveBeenCalledTimes(1);
    if (response.type === 'result' && response.payload.kind === 'remove-background') {
      expect(response.payload.mask.values.every((value) => value === 51)).toBe(true);
    }
  });

  it('falls back to WASM on WebGPU blank mask (all zeros), NaN output, or size mismatch', async () => {
    const validWasm = new Float32Array(512 * 512).fill(0.8);

    // 1. All-zero blank mask on WebGPU
    createSessionMock
      .mockResolvedValueOnce(makeBgSession(new Float32Array(512 * 512)))
      .mockResolvedValueOnce(makeBgSession(validWasm));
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
      .mockResolvedValueOnce(makeBgSession(validWasm));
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
      .mockResolvedValueOnce(makeBgSession(validWasm));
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
