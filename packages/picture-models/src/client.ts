// Main-thread client for the picture-models Web Worker.
// Transfers cloned ImageBitmaps so callers keep ownership of their own bitmaps, remembers WebGPU→WASM fallback
// in localStorage, forwards progress and AbortSignal cancellation, and terminates the worker when no job remains.

import { readPreferredBackend, rememberWasmFallback, type Backend } from './backend';
import { BUNDLED_WORKER_NAME } from './models';
import {
  collectTransferBuffers,
  type ModelFiles,
  type OpenModel,
  type PhoneModelCall,
  type PhoneModelResult,
  type PhoneModels,
  type WorkerRequest,
  type WorkerResponse,
  type WorkerResultPayload,
} from './protocol';
import { UPSCALE_TILE_SIDE } from './tiling';
import {
  isOutOfMemoryError,
  PictureModelsError,
  type Job,
  type JobOptions,
  type Mask,
  type Point,
  type Progress,
  type Selection,
} from './types';

interface PendingRequest {
  resolve: (payload: WorkerResultPayload) => void;
  reject: (error: PictureModelsError) => void;
  onProgress?: (progress: Progress) => void;
  cleanupAbort?: () => void;
}

interface PhoneWorkerState {
  closed: boolean;
  nextModelId: number;
  models: Map<number, OpenModel>;
}

let worker: Worker | null = null;
let onlyProcessor = false; // which of the two workers it is
let nextRequestId = 1;
const pending = new Map<number, PendingRequest>();
const openSelections = new Set<Selection>(); // what they click on lives in the worker
let bundled = false;
let phoneModelsLoader: (() => Promise<PhoneModels>) | null = null;
let phoneModelsPromise: Promise<PhoneModels> | null = null;
let phoneWorkerState: PhoneWorkerState | null = null;
let lastPhoneOpen: Promise<unknown> = Promise.resolve();

/** How long the worker stays after its last job on a phone, whose system ends a page that takes too much memory. */
const STAYS_ON_PHONE_MS = 10_000;
/** Pixels of a picture whose copies may be too much for a phone beside the model. */
const LARGE = 4_000_000;
let leaving: ReturnType<typeof setTimeout> | undefined;

/** Call before the first job, including preload. The worker name survives release and restart. */
export function useBundledModels(): void {
  bundled = true;
}

export function modelsAreBundled(): boolean {
  return bundled;
}

/** Call once before the first job so every job runs in worker-phone.ts through the phone's own model runtime. */
export function useModelsOf(models: () => Promise<PhoneModels>): void {
  phoneModelsLoader = models;
  phoneModelsPromise = null;
}

function loadPhoneModels(): Promise<PhoneModels> {
  if (!phoneModelsLoader) {
    return Promise.reject(new Error('picture-models.phone-model: no phone models registered'));
  }
  if (!phoneModelsPromise) {
    phoneModelsPromise = phoneModelsLoader().catch((error) => {
      phoneModelsPromise = null;
      throw error;
    });
  }
  return phoneModelsPromise;
}

function closePhoneWorker(state: PhoneWorkerState | null): void {
  if (!state || state.closed) return;
  state.closed = true;
  const open = [...state.models.values()];
  state.models.clear();
  for (const model of open) {
    void model.close().catch((error) => console.warn('picture-models.phone-model-close-failed', { error }));
  }
}

/**
 * One model at a time, whichever worker asks: one still opening for a worker that has ended is closed before the next is opened, so
 * that the phone never holds both. Nothing when the asking worker has ended.
 */
function openPhoneModel(state: PhoneWorkerState, files: ModelFiles): Promise<{ modelId: number; model: OpenModel } | null> {
  const before = lastPhoneOpen;
  const opening = (async () => {
    const door = await loadPhoneModels();
    await before;
    if (state.closed) return null;
    const model = await door.open(files);
    if (state.closed) {
      await model.close().catch((error) => console.warn('picture-models.phone-model-close-failed', { error }));
      return null;
    }
    const modelId = state.nextModelId++;
    state.models.set(modelId, model);
    return { modelId, model };
  })();
  lastPhoneOpen = opening.catch(() => undefined);
  return opening;
}

function phoneError(error: unknown): Extract<PhoneModelResult, { ok: false }> {
  return error instanceof Error
    ? { ok: false, name: error.name, message: error.message }
    : { ok: false, name: 'Error', message: String(error) };
}

async function handlePhoneCall(
  target: Worker,
  state: PhoneWorkerState,
  callId: number,
  call: PhoneModelCall,
): Promise<void> {
  const endFailedWorker = (error: unknown): void => {
    if (target !== worker) return;
    const detail = error instanceof Error ? error.message : String(error);
    console.error('picture-models.phone-model-reply-failed', { detail });
    const code = isOutOfMemoryError(error) ? 'out-of-memory' : 'failed';
    terminateWorker();
    rejectAllPending(
      new PictureModelsError(code, `picture-models.phone-model-reply-failed: ${detail}`, { cause: error }),
    );
  };

  const reply = (result: PhoneModelResult, transfer: Transferable[] = []): void => {
    if (state.closed) return;
    try {
      target.postMessage({ type: 'phone-model-reply', callId, result } satisfies WorkerRequest, transfer);
    } catch (error) {
      console.warn('picture-models.phone-model-reply-failed', { error });
      if (!result.ok && transfer.length === 0) {
        endFailedWorker(error);
        return;
      }
      try {
        target.postMessage({ type: 'phone-model-reply', callId, result: phoneError(error) } satisfies WorkerRequest);
      } catch (fallbackError) {
        endFailedWorker(fallbackError);
      }
    }
  };

  try {
    if (call.kind === 'open') {
      const opened = await openPhoneModel(state, call.files);
      if (!opened) return;
      const { modelId, model } = opened;
      reply({ ok: true, kind: 'open', modelId, inputs: model.inputs, outputs: model.outputs });
      return;
    }

    if (call.kind === 'run') {
      const model = state.models.get(call.modelId);
      if (!model) {
        reply({ ok: false, name: 'Error', message: 'picture-models.phone-model: model is closed' });
        return;
      }
      const outputs = await model.run(call.inputs);
      if (state.closed) return;
      reply({ ok: true, kind: 'run', outputs }, collectTransferBuffers(outputs));
      return;
    }

    const model = state.models.get(call.modelId);
    state.models.delete(call.modelId);
    if (model) await model.close();
    reply({ ok: true, kind: 'close' });
  } catch (error) {
    reply(phoneError(error));
  }
}

/** A touch screen stands for a device whose system ends a page that takes too much memory. An app whose phone runs the models is on one, with a mouse too. */
const isPhone = (): boolean => phoneModelsLoader !== null || isIPhoneOrIPad() || (globalThis.matchMedia?.('(pointer: coarse)').matches ?? false);

/** In any browser, for all of them run on Apple's engine there. A Mac has no touch points. */
const isIPhoneOrIPad = (): boolean => /^Apple/.test(globalThis.navigator?.vendor ?? '') && globalThis.navigator.maxTouchPoints > 1;

/**
 * On a phone the background's model runs on the processor: with the graphics card's runtime the page took more than an iPhone with 4 GB allows.
 * On an iPhone or iPad every model does. A real iPhone SE 3 ended the page within seconds of one small upscale on the graphics card, whether
 * its worker was ended or not, and did all of them on the processor, that one in 15 s instead of 5 (2026-12-27).
 */
const backendFor = (job: Job): Backend => (isIPhoneOrIPad() || (job === 'remove-background' && isPhone()) ? 'wasm' : readPreferredBackend());

/** Nobody waits for the worker, and nothing in it is still needed. */
const isIdle = (): boolean => pending.size === 0 && openSelections.size === 0;

function terminateWorker(): void {
  if (!worker) return;
  worker.terminate();
  worker = null;
  closePhoneWorker(phoneWorkerState);
  phoneWorkerState = null;
  openSelections.clear();
  clearTimeout(leaving);
}

/** Called when a job or a selection has ended. */
function leaveSoonOnPhone(): void {
  clearTimeout(leaving);
  if (!isPhone()) return;
  leaving = setTimeout(() => {
    if (isIdle()) terminateWorker();
  }, STAYS_ON_PHONE_MS);
}

function rejectAllPending(error: PictureModelsError): void {
  for (const [id, entry] of pending) {
    pending.delete(id);
    entry.cleanupAbort?.();
    entry.reject(error);
  }
}

function closeBitmaps(items: readonly unknown[]): void {
  if (typeof ImageBitmap === 'undefined') return;
  for (const item of items) {
    if (item instanceof ImageBitmap) item.close();
  }
}

/** Frees what a job brought that was cancelled just as it finished: nobody is waiting for its result. */
function discardResult(from: Worker, payload: WorkerResultPayload): void {
  closeBitmaps(Object.values(payload));
  if (payload.kind === 'prepare-selection') {
    from.postMessage({ type: 'close-selection', encodingId: payload.encodingId } satisfies WorkerRequest);
  }
}

/**
 * On a phone what runs on the processor gets the worker for it, and so does a cut-out, which needs no model but may find one asked for
 * beside it. That worker and the graphics card's never stand side by side.
 */
function ensureWorker(backend?: Backend): Worker {
  const wantsProcessor = backend !== 'webgpu' && isPhone();
  if (!phoneModelsLoader && backend && wantsProcessor !== onlyProcessor && isIdle()) terminateWorker();
  if (worker) return worker;

  let created: Worker;
  try {
    const name = bundled ? BUNDLED_WORKER_NAME : undefined;
    created = phoneModelsLoader
      ? new Worker(new URL('./worker-phone.ts', import.meta.url), { type: 'module', name })
      : wantsProcessor
        ? new Worker(new URL('./worker-wasm.ts', import.meta.url), { type: 'module', name })
        : new Worker(new URL('./worker-webgpu.ts', import.meta.url), { type: 'module', name });
    onlyProcessor = phoneModelsLoader ? true : wantsProcessor;
  } catch (error) {
    throw new PictureModelsError(
      isOutOfMemoryError(error) ? 'out-of-memory' : 'failed',
      `picture-models.worker-start-failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const phoneState: PhoneWorkerState | null = phoneModelsLoader
    ? { closed: false, nextModelId: 1, models: new Map() }
    : null;
  phoneWorkerState = phoneState;

  created.addEventListener('message', (event: MessageEvent<WorkerResponse>) => {
    if (created !== worker) return;
    const message = event.data;

    if (message.type === 'phone-model') {
      if (phoneState) void handlePhoneCall(created, phoneState, message.callId, message.call);
      return;
    }

    if (message.type === 'backend-fallback') {
      rememberWasmFallback();
      return;
    }

    if (message.type === 'error' && message.isSpent) {
      terminateWorker();
      rejectAllPending(new PictureModelsError(message.code, message.message));
      return;
    }

    const entry = pending.get(message.requestId);
    if (!entry) {
      if (message.type === 'result') discardResult(created, message.payload);
      return;
    }

    if (message.type === 'progress') {
      entry.onProgress?.(message.progress);
      return;
    }

    pending.delete(message.requestId);
    entry.cleanupAbort?.();
    leaveSoonOnPhone();

    if (message.type === 'error') {
      entry.reject(new PictureModelsError(message.code, message.message));
      return;
    }

    entry.resolve(message.payload);
  });

  created.addEventListener('error', (event: ErrorEvent) => {
    if (created !== worker) return;
    const detail = event.message || 'worker crashed unexpectedly';
    console.error('picture-models.worker-error', { detail });
    // A worker whose script didn't load says nothing; one that crashed says why.
    const code = isOutOfMemoryError(detail) ? 'out-of-memory' : event.message ? 'failed' : 'download-failed';
    terminateWorker();
    rejectAllPending(new PictureModelsError(code, `picture-models.worker-error: ${detail}`, { cause: event }));
  });

  created.addEventListener('messageerror', () => {
    if (created !== worker) return;
    console.error('picture-models.worker-message-error');
    terminateWorker();
    rejectAllPending(
      new PictureModelsError('out-of-memory', 'picture-models.worker-message-error: failed to decode worker message'),
    );
  });

  worker = created;
  return created;
}

function checkSignalNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new PictureModelsError('cancelled', 'picture-models.cancelled: job was cancelled');
  }
}

async function cloneBitmapForTransfer(picture: ImageBitmap, signal?: AbortSignal): Promise<ImageBitmap> {
  checkSignalNotAborted(signal);
  let copy: ImageBitmap;
  try {
    copy = await createImageBitmap(picture);
  } catch (error) {
    if (signal?.aborted) {
      throw new PictureModelsError('cancelled', 'picture-models.cancelled: job was cancelled', { cause: error });
    }
    throw new PictureModelsError(
      'out-of-memory',
      `picture-models.bitmap-clone-failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (signal?.aborted) {
    copy.close();
    throw new PictureModelsError('cancelled', 'picture-models.cancelled: job was cancelled');
  }
  return copy;
}

function sendRequest(
  buildRequest: (requestId: number) => { request: WorkerRequest; transfer?: Transferable[] },
  options?: Pick<JobOptions, 'onProgress' | 'signal'>,
): Promise<WorkerResultPayload> {
  const requestId = nextRequestId++;
  const { request, transfer = [] } = buildRequest(requestId);
  let activeWorker: Worker;
  try {
    checkSignalNotAborted(options?.signal);
    activeWorker = ensureWorker('backend' in request ? request.backend : undefined);
  } catch (error) {
    closeBitmaps(transfer);
    throw error;
  }

  return new Promise<WorkerResultPayload>((resolve, reject) => {
    const entry: PendingRequest = {
      resolve,
      reject,
      onProgress: options?.onProgress,
    };

    if (options?.signal) {
      const onAbort = () => {
        if (!pending.has(requestId)) return;
        pending.delete(requestId);
        activeWorker.postMessage({ type: 'cancel', requestId } satisfies WorkerRequest);
        leaveSoonOnPhone();
        reject(new PictureModelsError('cancelled', 'picture-models.cancelled: job was cancelled'));
      };
      options.signal.addEventListener('abort', onAbort, { once: true });
      entry.cleanupAbort = () => options.signal?.removeEventListener('abort', onAbort);
    }

    pending.set(requestId, entry);
    try {
      activeWorker.postMessage(request, transfer);
    } catch (error) {
      pending.delete(requestId);
      entry.cleanupAbort?.();
      closeBitmaps(transfer);
      reject(
        new PictureModelsError(
          isOutOfMemoryError(error) ? 'out-of-memory' : 'failed',
          `picture-models.post-failed: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        ),
      );
    }
  });
}

/** The size at which the background's model looks at a picture. */
const MODEL_SIDE = 512;

/** What the background's model sees of a picture, whatever the picture's size. */
function shrinkForModel(picture: ImageBitmap): ImageBitmap {
  const canvas = new OffscreenCanvas(MODEL_SIDE, MODEL_SIDE);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new PictureModelsError('out-of-memory', 'picture-models.canvas-unavailable: could not create 2D context');
  context.drawImage(picture, 0, 0, MODEL_SIDE, MODEL_SIDE);
  return canvas.transferToImageBitmap();
}

/**
 * On a phone the model gets a small copy, and the whole picture is copied only once the model is done. For a large one, such as a
 * camera's, the model's worker goes first: an iPhone with 4 GB ends a page that takes 1.5, and the model has taken 0.6 of them.
 */
async function removeBackgroundInSteps(
  picture: ImageBitmap,
  options?: JobOptions,
): Promise<{ cutout: ImageBitmap; mask: Mask; png?: Blob }> {
  const small = shrinkForModel(picture);
  const found = await sendRequest(
    (requestId) => ({
      request: { type: 'remove-background', requestId, picture: small, backend: backendFor('remove-background') },
      transfer: [small],
    }),
    options,
  );
  if (found.kind !== 'remove-background') {
    throw new PictureModelsError('failed', 'picture-models.protocol: unexpected remove-background response');
  }
  found.cutout.close();
  if (picture.width * picture.height > LARGE && isIdle()) terminateWorker();
  const { mask } = found;
  const bitmapCopy = await cloneBitmapForTransfer(picture, options?.signal);
  const payload = await sendRequest(
    (requestId) => ({
      request: { type: 'cut-out', requestId, picture: bitmapCopy, mask, encode: options?.encode },
      transfer: [bitmapCopy, mask.values.buffer],
    }),
    options,
  );
  if (payload.kind !== 'remove-background') {
    throw new PictureModelsError('failed', 'picture-models.protocol: unexpected cut-out response');
  }
  return payload.png
    ? { cutout: payload.cutout, mask: payload.mask, png: payload.png }
    : { cutout: payload.cutout, mask: payload.mask };
}

export async function removeBackground(
  picture: ImageBitmap,
  options?: JobOptions,
): Promise<{ cutout: ImageBitmap; mask: Mask; png?: Blob }> {
  checkSignalNotAborted(options?.signal);
  if (picture.width < 1 || picture.height < 1) {
    throw new PictureModelsError('picture-too-small', 'picture-models.remove-background: picture is empty');
  }

  if (isPhone()) return removeBackgroundInSteps(picture, options);

  const bitmapCopy = await cloneBitmapForTransfer(picture, options?.signal);
  const backend = backendFor('remove-background');
  const payload = await sendRequest(
    (requestId) => ({
      request: {
        type: 'remove-background',
        requestId,
        picture: bitmapCopy,
        backend,
        encode: options?.encode,
      },
      transfer: [bitmapCopy],
    }),
    options,
  );

  if (payload.kind !== 'remove-background') {
    throw new PictureModelsError('failed', 'picture-models.protocol: unexpected remove-background response');
  }
  return payload.png
    ? { cutout: payload.cutout, mask: payload.mask, png: payload.png }
    : { cutout: payload.cutout, mask: payload.mask };
}

export async function prepareSelection(picture: ImageBitmap, options?: JobOptions): Promise<Selection> {
  checkSignalNotAborted(options?.signal);
  if (picture.width < 1 || picture.height < 1) {
    throw new PictureModelsError('picture-too-small', 'picture-models.select: picture is empty');
  }

  const bitmapCopy = await cloneBitmapForTransfer(picture, options?.signal);
  const backend = backendFor('select');
  const payload = await sendRequest(
    (requestId) => ({
      request: {
        type: 'prepare-selection',
        requestId,
        picture: bitmapCopy,
        backend,
        encode: options?.encode,
      },
      transfer: [bitmapCopy],
    }),
    options,
  );

  if (payload.kind !== 'prepare-selection') {
    throw new PictureModelsError('failed', 'picture-models.protocol: unexpected prepare-selection response');
  }

  const { encodingId } = payload;
  const selection: Selection = {
    async select(points: { include: Point[]; exclude?: Point[] }): Promise<{ mask: Mask; confidence: number; png?: Blob }> {
      if (!openSelections.has(selection)) {
        throw new PictureModelsError('cancelled', 'picture-models.select: selection has already been closed');
      }
      if (points.include.length === 0 && (points.exclude?.length ?? 0) === 0) {
        throw new PictureModelsError('empty-mask', 'picture-models.select: at least one point is required');
      }

      const selectBackend = backendFor('select');
      const result = await sendRequest((requestId) => ({
        request: {
          type: 'select',
          requestId,
          encodingId,
          include: points.include.map((point) => ({ x: point.x, y: point.y })),
          exclude: points.exclude?.map((point) => ({ x: point.x, y: point.y })),
          backend: selectBackend,
        },
      }));

      if (result.kind !== 'select') {
        throw new PictureModelsError('failed', 'picture-models.protocol: unexpected select response');
      }
      return result.png
        ? { mask: result.mask, confidence: result.confidence, png: result.png }
        : { mask: result.mask, confidence: result.confidence };
    },
    close(): void {
      if (!openSelections.delete(selection)) return;
      worker?.postMessage({ type: 'close-selection', encodingId } satisfies WorkerRequest);
      leaveSoonOnPhone();
    },
  };
  openSelections.add(selection);
  return selection;
}

export async function removeObject(
  picture: ImageBitmap,
  brushed: Mask,
  options?: JobOptions,
): Promise<{ filled: ImageBitmap; png?: Blob }> {
  checkSignalNotAborted(options?.signal);
  if (picture.width < 1 || picture.height < 1) {
    throw new PictureModelsError('picture-too-small', 'picture-models.remove-object: picture is empty');
  }
  if (brushed.width < 1 || brushed.height < 1 || brushed.values.length !== brushed.width * brushed.height) {
    throw new PictureModelsError('empty-mask', 'picture-models.remove-object: brushed mask is invalid');
  }

  const bitmapCopy = await cloneBitmapForTransfer(picture, options?.signal);
  let maskCopy: Uint8ClampedArray;
  try {
    maskCopy = new Uint8ClampedArray(brushed.values);
  } catch (error) {
    bitmapCopy.close();
    throw new PictureModelsError(
      'out-of-memory',
      `picture-models.mask-copy-failed: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  const backend = backendFor('remove-object');
  const payload = await sendRequest(
    (requestId) => ({
      request: {
        type: 'remove-object',
        requestId,
        picture: bitmapCopy,
        brushed: { width: brushed.width, height: brushed.height, values: maskCopy },
        backend,
        encode: options?.encode,
      },
      transfer: [bitmapCopy, maskCopy.buffer],
    }),
    options,
  );

  if (payload.kind !== 'remove-object') {
    throw new PictureModelsError('failed', 'picture-models.protocol: unexpected remove-object response');
  }
  return payload.png ? { filled: payload.filled, png: payload.png } : { filled: payload.filled };
}

export async function upscale(
  picture: ImageBitmap,
  scale: { factor: 2 | 4 },
  options?: JobOptions,
): Promise<{ upscaled: ImageBitmap; png?: Blob }> {
  checkSignalNotAborted(options?.signal);
  if (picture.width < UPSCALE_TILE_SIDE || picture.height < UPSCALE_TILE_SIDE) {
    throw new PictureModelsError(
      'picture-too-small',
      `picture-models.upscale: picture must be at least ${UPSCALE_TILE_SIDE}×${UPSCALE_TILE_SIDE} pixels`,
    );
  }

  const bitmapCopy = await cloneBitmapForTransfer(picture, options?.signal);
  const backend = backendFor('upscale');
  const payload = await sendRequest(
    (requestId) => ({
      request: {
        type: 'upscale',
        requestId,
        picture: bitmapCopy,
        factor: scale.factor,
        backend,
        encode: options?.encode,
      },
      transfer: [bitmapCopy],
    }),
    options,
  );

  if (payload.kind !== 'upscale') {
    throw new PictureModelsError('failed', 'picture-models.protocol: unexpected upscale response');
  }
  return payload.png ? { upscaled: payload.upscaled, png: payload.png } : { upscaled: payload.upscaled };
}

export async function preload(jobs: Job[], options?: JobOptions): Promise<void> {
  checkSignalNotAborted(options?.signal);
  if (jobs.length === 0) return;

  const backend = jobs.some(job => backendFor(job) === 'wasm') ? 'wasm' : readPreferredBackend();
  const payload = await sendRequest(
    (requestId) => ({
      request: {
        type: 'preload',
        requestId,
        jobs: [...jobs],
        backend,
      },
    }),
    options,
  );

  if (payload.kind !== 'preload') {
    throw new PictureModelsError('failed', 'picture-models.protocol: unexpected preload response');
  }
}

export async function release(jobs?: Job[]): Promise<void> {
  if (!worker) return;

  const payload = await sendRequest((requestId) => ({
    request: {
      type: 'release',
      requestId,
      jobs: jobs ? [...jobs] : undefined,
    },
  }));

  if (payload.kind !== 'release') {
    throw new PictureModelsError('failed', 'picture-models.protocol: unexpected release response');
  }

  if (!jobs || jobs.includes('select')) openSelections.clear(); // the worker closed them with their model
  if (payload.remainingCount === 0 && pending.size === 0) {
    terminateWorker();
  }
}
