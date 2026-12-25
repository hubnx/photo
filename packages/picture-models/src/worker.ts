// What the module Web Workers of @hubnx/picture-models do: download models via the Cache API, reuse ONNX Runtime sessions,
// run WebGPU first with automatic fallback to WASM, and encode PNG Blobs off the main thread.

import type * as Ort from 'onnxruntime-web/webgpu';
import backgroundGraphUrl from '../graphs/birefnet-lite-512.bin?url&inline';
import type { Backend } from './backend';
import { downloadJobFiles } from './cache';
import {
  encodeSelectionPoints,
  float16BitsArrayToFloat32,
  float32ArrayToFloat16Bits,
  invertMaskToKeep,
  isBlankMask,
  isBrokenOutput,
  logitsToBinaryMask,
  outputToOpacityMask,
  resizeMask,
  thresholdMask,
} from './mask';
import { BUNDLED_WORKER_NAME, bundledModelPath, canBundle, modelSpecFor } from './models';
import type { WorkerRequest, WorkerResponse, WorkerResultPayload } from './protocol';
import { computeTiles, UPSCALE_MODEL_FACTOR, UPSCALE_TILE_SIDE } from './tiling';
import { isFetchFailure, isOutOfMemoryError, PictureModelsError, type Job, type Mask, type Point, type Progress } from './types';

const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;
const BIREFNET_SIDE = 512;
const CUT_OUT_ROWS = 256;
const SLIMSAM_ENCODER_SIDE = 1024;
/** SlimSAM's decoder returns 3 candidate masks of 256×256 logits: pred_masks [1, 1, 3, 256, 256]. */
const SLIMSAM_MASKS = 3;
const SLIMSAM_MASK_SIDE = 256;

type BackgroundSession = {
  job: 'remove-background';
  backend: Backend;
  session: Ort.InferenceSession;
  inputName: string;
  inputType: 'float16' | 'float32';
  outputName: string;
};

type SelectSession = {
  job: 'select';
  backend: Backend;
  encoder: Ort.InferenceSession;
  decoder: Ort.InferenceSession;
};

type RemoveObjectSession = {
  job: 'remove-object';
  backend: Backend;
  session: Ort.InferenceSession;
};

type UpscaleSession = {
  job: 'upscale';
  backend: Backend;
  session: Ort.InferenceSession;
};

type LoadedSession = BackgroundSession | SelectSession | RemoveObjectSession | UpscaleSession;

interface StoredEncoding {
  id: number;
  backend: Backend;
  outputs: Ort.InferenceSession.ReturnType;
  scale: number;
  width: number;
  height: number;
  scaledWidth: number;
  scaledHeight: number;
  encode?: 'png';
  bitmap: ImageBitmap;
}

/**
 * The mask tells no subject from its background: its lightest and darkest parts are less than half the scale apart. WebGPU
 * on a Mac's older graphics card gave opacities of 4 to 39 in Chromium and of 232 to 233 in Safari, never plain zeros.
 */
const isFlatMask = ({ values }: Mask): boolean => {
  let least = 255;
  let most = 0;
  for (let index = 0; index < values.length; index++) {
    const value = values[index]!;
    if (value < least) least = value;
    if (value > most) most = value;
    if (most - least >= 128) return false;
  }
  return true;
};

/** The level for a session, and for each of its runs: ONNX Runtime's warnings are about its own shortcuts, dozens for one model. */
const ERRORS_ONLY = 3;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The background model's steps as graphs/make.py arranges them, for they need a fifth of the memory the model's own do.
 * They read their weights from the model's own file, under the name `weights`.
 */
const unpackBackgroundGraph = async (): Promise<Uint8Array> => {
  const packed = Uint8Array.from(atob(backgroundGraphUrl.split(',')[1]!), (letter) => letter.charCodeAt(0));
  const unpacked = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(unpacked).arrayBuffer());
};

/**
 * ONNX Runtime's words when it couldn't start, its own file not arriving included. It never tries again by itself, so its
 * worker is spent. A computer without WebGPU is another matter: there WASM still starts.
 */
const couldNotStart = (message: string): boolean =>
  message.includes('no available backend found') && !/WebGPU is not supported|Failed to get GPU adapter/.test(message);

/**
 * Does every job in the worker that calls it. A runtime with `onlyProcessor` knows no graphics card, whatever a job asks for;
 * one with `opensOwnFiles` opens the app's bundled model files by path itself, without fetching them into the worker.
 */
export function startJobs(
  ort: typeof Ort,
  ortWasmUrl?: string,
  options: boolean | { onlyProcessor?: boolean; opensOwnFiles?: boolean } = false,
): void {
  // It speaks and listens as the Worker its page holds does.
  const workerScope = self as unknown as Worker & { name: string; location: Location };
  // onnxruntime-web's bundled build spawns Emscripten pthread sub-workers using import.meta.url with
  // self.name === 'em-pthread'. Skip registering our RPC listener in those sub-workers so we never
  // interfere with Emscripten's own message handler.
  if (workerScope.name?.startsWith('em-pthread')) return;

  const onlyProcessor = typeof options === 'boolean' ? options : (options.onlyProcessor ?? false);
  const opensOwnFiles = typeof options === 'boolean' ? false : (options.opensOwnFiles ?? false);

  ort.env.logLevel = 'error';
  ort.env.wasm.proxy = false;
  if (ortWasmUrl) {
    ort.env.wasm.wasmPaths = {
      wasm: new URL(ortWasmUrl, workerScope.location.href).href,
    };
  }

  const sessions = new Map<Job, LoadedSession>();
  const encodings = new Map<number, StoredEncoding>();
  const activeControllers = new Map<number, AbortController>();
  let nextEncodingId = 1;
  let forcedWasm = onlyProcessor;
  let serialQueue: Promise<void> = Promise.resolve();

  const post = (message: WorkerResponse, transfer: Transferable[] = []): void => {
    workerScope.postMessage(message, transfer);
  };

  const emitProgress = (requestId: number, progress: Progress): void => {
    post({ type: 'progress', requestId, progress });
  };

  const checkAborted = (signal: AbortSignal): void => {
    if (signal.aborted) {
      throw new PictureModelsError('cancelled', 'picture-models.cancelled: job was cancelled');
    }
  };

  /** The page sends no empty picture. One that comes empty lost its pixels for want of memory, as 12 megapixels did on a phone. */
  const checkArrived = ({ width, height }: ImageBitmap): void => {
    if (width < 1 || height < 1) {
      throw new PictureModelsError('out-of-memory', 'picture-models.picture-lost: the picture came without its pixels');
    }
  };

  const resolveModelUrl = (url: string): string => new URL(url, workerScope.location.href).href;

  const disposeTensorMap = (tensors: Ort.InferenceSession.ReturnType): void => {
    for (const value of Object.values(tensors)) {
      if (value && typeof value.dispose === 'function') {
        try {
          value.dispose();
        } catch {
          // Ignore already-disposed tensors.
        }
      }
    }
  };

  const closeEncoding = (encodingId: number): void => {
    const entry = encodings.get(encodingId);
    if (!entry) return;
    encodings.delete(encodingId);
    disposeTensorMap(entry.outputs);
    entry.bitmap.close();
  };

  const releaseJobSession = async (job: Job): Promise<void> => {
    const loaded = sessions.get(job);
    if (loaded) {
      sessions.delete(job);
      try {
        if (loaded.job === 'select') {
          await Promise.all([loaded.encoder.release(), loaded.decoder.release()]);
        } else {
          await loaded.session.release();
        }
      } catch (error) {
        console.warn('picture-models.session-release-failed', { job, error });
      }
    }
    if (job === 'select') {
      for (const id of [...encodings.keys()]) {
        closeEncoding(id);
      }
    }
  };

  const releaseAllSessions = async (keepEncodings = false): Promise<void> => {
    const jobs = [...sessions.keys()];
    for (const job of jobs) {
      const loaded = sessions.get(job);
      if (!loaded) continue;
      sessions.delete(job);
      try {
        if (loaded.job === 'select') {
          await Promise.all([loaded.encoder.release(), loaded.decoder.release()]);
        } else {
          await loaded.session.release();
        }
      } catch (error) {
        console.warn('picture-models.session-release-failed', { job, error });
      }
    }
    if (!keepEncodings) {
      for (const id of [...encodings.keys()]) {
        closeEncoding(id);
      }
    }
  };

  const getContext2d = (canvas: OffscreenCanvas): OffscreenCanvasRenderingContext2D => {
    // In memory, not on the graphics card: there an Android phone lets go of a picture with the worker that made it, and the
    // page is left with an empty one.
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      throw new PictureModelsError('out-of-memory', 'picture-models.canvas-unavailable: could not create 2D context');
    }
    return context;
  };

  const imageDataToBitmap = async (
    imageData: ImageData,
    encode?: 'png',
  ): Promise<{ bitmap: ImageBitmap; png?: Blob }> => {
    const canvas = new OffscreenCanvas(imageData.width, imageData.height);
    const context = getContext2d(canvas);
    context.putImageData(imageData, 0, 0);
    const png = encode === 'png' ? await canvas.convertToBlob({ type: 'image/png' }) : undefined;
    const bitmap = canvas.transferToImageBitmap();
    return png ? { bitmap, png } : { bitmap };
  };

  const encodeMaskToPng = async (mask: Mask): Promise<Blob> => {
    const canvas = new OffscreenCanvas(mask.width, mask.height);
    const context = getContext2d(canvas);
    const imageData = new ImageData(mask.width, mask.height);
    const { data } = imageData;
    for (let index = 0; index < mask.values.length; index++) {
      data[index * 4 + 3] = mask.values[index] ?? 0;
    }
    context.putImageData(imageData, 0, 0);
    return canvas.convertToBlob({ type: 'image/png' });
  };

  const readTensorAsNumbers = (tensor: Ort.Tensor): ArrayLike<number> => {
    if (tensor.type === 'float16' && tensor.data instanceof Uint16Array) {
      return float16BitsArrayToFloat32(tensor.data);
    }
    return tensor.data as ArrayLike<number>;
  };

  /** For what takes as much memory with a small picture as with a large one: where there is too little for it, no smaller picture helps. */
  const sameForAnyPicture = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof PictureModelsError || !isOutOfMemoryError(error)) throw error;
      throw new PictureModelsError('no-room-for-model', `picture-models.no-room-for-model: ${messageOf(error)}`, { cause: error });
    }
  };

  const loadSessionForJob = <J extends Job>(...wanted: Parameters<typeof startSession<J>>): ReturnType<typeof startSession<J>> =>
    sameForAnyPicture(() => startSession(...wanted));

  const startSession = async <J extends Job>(
    job: J,
    backend: Backend,
    requestId: number,
    signal: AbortSignal,
  ): Promise<Extract<LoadedSession, { job: J }>> => {
    const existing = sessions.get(job);
    if (existing && existing.backend === backend) {
      return existing as Extract<LoadedSession, { job: J }>;
    }
    if (existing) {
      await releaseJobSession(job);
    }

    const spec = modelSpecFor(job);
    const preparing = () => emitProgress(requestId, { job, stage: 'preparing' });
    let files: Array<Uint8Array | string>;
    if (opensOwnFiles) {
      if (!canBundle(spec.files)) {
        throw new PictureModelsError('failed', `picture-models.${job}: this job's model is not bundled in the app`);
      }
      preparing();
      files = spec.files.map((file) => bundledModelPath(job, file));
    } else {
      const bundled = workerScope.name === BUNDLED_WORKER_NAME && canBundle(spec.files);
      if (bundled) preparing();
      files = await downloadJobFiles(
        spec.files.map(file => ({
          url: resolveModelUrl(bundled ? bundledModelPath(job, file) : file.url),
          expectedBytes: file.expectedBytes,
        })),
        {
          signal,
          cache: bundled ? null : undefined,
          onProgress: bundled ? undefined : (loadedBytes, totalBytes) => {
            emitProgress(requestId, { job, stage: 'downloading', loadedBytes, totalBytes });
          },
        },
      );
      checkAborted(signal);
      if (!bundled) preparing();
    }

    const sessionOptions: Ort.InferenceSession.SessionOptions = {
      executionProviders: [backend],
      graphOptimizationLevel: 'all',
      logSeverityLevel: ERRORS_ONLY,
    };
    const createSession = (model: string | Uint8Array, options: Ort.InferenceSession.SessionOptions) =>
      typeof model === 'string' ? ort.InferenceSession.create(model, options) : ort.InferenceSession.create(model, options);

    if (job === 'remove-background') {
      const weights = files[0]!;
      const session = await createSession(await unpackBackgroundGraph(), {
        ...sessionOptions,
        externalData: [{ path: 'weights', data: weights }],
      }).finally(() => {
        if (weights instanceof Uint8Array) {
          // The runtime has its own copy by now, and this one's 98 MB are a lot on a phone: they go at once, not at some later cleaning.
          (weights.buffer as ArrayBuffer & { transfer?: (size: number) => ArrayBuffer }).transfer?.(0);
        }
      });
      const inputName = session.inputNames[0];
      const outputName = session.outputNames.at(-1);
      if (!inputName || !outputName) {
        await session.release();
        throw new Error('picture-models.remove-background: model missing input or output tensor name');
      }
      const firstInputMeta = session.inputMetadata[0];
      const inputType: 'float16' | 'float32' =
        firstInputMeta && firstInputMeta.isTensor && firstInputMeta.type === 'float16' ? 'float16' : 'float32';
      const loaded: BackgroundSession = { job: 'remove-background', backend, session, inputName, inputType, outputName };
      sessions.set(job, loaded);
      return loaded as Extract<LoadedSession, { job: J }>;
    }

    if (job === 'select') {
      const encoderBytes = files[0]!;
      const decoderBytes = files[1]!;
      const [encoderResult, decoderResult] = await Promise.allSettled([
        createSession(encoderBytes, sessionOptions),
        createSession(decoderBytes, sessionOptions),
      ]);
      if (encoderResult.status === 'rejected' || decoderResult.status === 'rejected') {
        if (encoderResult.status === 'fulfilled') await encoderResult.value.release().catch(() => {});
        if (decoderResult.status === 'fulfilled') await decoderResult.value.release().catch(() => {});
        throw encoderResult.status === 'rejected'
          ? encoderResult.reason
          : (decoderResult as PromiseRejectedResult).reason;
      }
      const loaded: SelectSession = {
        job: 'select',
        backend,
        encoder: encoderResult.value,
        decoder: decoderResult.value,
      };
      sessions.set(job, loaded);
      return loaded as Extract<LoadedSession, { job: J }>;
    }

    if (job === 'remove-object') {
      const modelBytes = files[0]!;
      const session = await createSession(modelBytes, sessionOptions);
      const loaded: RemoveObjectSession = { job: 'remove-object', backend, session };
      sessions.set(job, loaded);
      return loaded as Extract<LoadedSession, { job: J }>;
    }

    const modelBytes = files[0]!;
    const externalDataBytes = files[1]!;
    const externalDataName = spec.files[1]?.externalDataName ?? 'model.data';
    const session = await createSession(modelBytes, {
      ...sessionOptions,
      externalData: [{ path: externalDataName, data: externalDataBytes }],
    });
    const loaded: UpscaleSession = { job: 'upscale', backend, session };
    sessions.set(job, loaded);
    return loaded as Extract<LoadedSession, { job: J }>;
  };

  const shouldFallbackToWasm = (error: unknown): boolean => {
    if (error instanceof PictureModelsError) {
      return error.code !== 'cancelled' && error.code !== 'download-failed' && error.code !== 'picture-too-small';
    }
    // Being offline says nothing about WebGPU, and the fallback is remembered: every later job would be slow.
    return !isFetchFailure(messageOf(error));
  };

  /** Runs a job on WebGPU, and again on WASM when that broke or gave a result that `looksWrong`. WASM's answer counts. */
  const runWithBackendFallback = async <T>(
    job: Job,
    requestedBackend: Backend,
    signal: AbortSignal,
    runner: (backend: Backend) => Promise<T>,
    looksWrong: (result: T) => boolean = () => false,
  ): Promise<T> => {
    if (forcedWasm || requestedBackend === 'wasm') return runner('wasm');

    let failure: unknown;
    try {
      const result = await runner('webgpu');
      if (!looksWrong(result)) return result;
      failure = new Error(`picture-models.${job}: WebGPU found nothing clear`);
    } catch (error) {
      if (!shouldFallbackToWasm(error)) throw error;
      failure = error;
    }
    const reason = messageOf(failure);
    // The page has to hear of a runtime that couldn't start, also when nobody waits for this job any more.
    if (signal.aborted && couldNotStart(reason)) throw failure;
    checkAborted(signal);

    console.warn('picture-models.webgpu-fallback', { job, reason });
    forcedWasm = true;
    await releaseAllSessions(true);
    let result: T;
    try {
      result = await runner('wasm');
    } catch (error) {
      // The runtime couldn't start, and no session since shows that WASM can: its start only repeats the first
      // failure, or the job ended before it.
      if (couldNotStart(reason) && sessions.size === 0) throw failure;
      throw error;
    }
    // WASM finds nothing clear either, so WebGPU wasn't wrong.
    if (looksWrong(result)) forcedWasm = false;
    // The page remembers this for good, so it waits until WASM has done what WebGPU couldn't, for a job still wanted.
    else if (!signal.aborted) post({ type: 'backend-fallback', backend: 'wasm', job, reason });
    return result;
  };

  const runRemoveBackground = async (
    requestId: number,
    picture: ImageBitmap,
    requestedBackend: Backend,
    encode: 'png' | undefined,
    signal: AbortSignal,
  ): Promise<{ payload: WorkerResultPayload; transfer: Transferable[] }> => {
    checkArrived(picture);
    const mask = await runWithBackendFallback('remove-background', requestedBackend, signal, async (backend) => {
      const loaded = await loadSessionForJob('remove-background', backend, requestId, signal);
      checkAborted(signal);
      emitProgress(requestId, { job: 'remove-background', stage: 'running' });

      const canvas = new OffscreenCanvas(BIREFNET_SIDE, BIREFNET_SIDE);
      const context = getContext2d(canvas);
      context.drawImage(picture, 0, 0, BIREFNET_SIDE, BIREFNET_SIDE);
      const { data } = context.getImageData(0, 0, BIREFNET_SIDE, BIREFNET_SIDE);

      const plane = BIREFNET_SIDE * BIREFNET_SIDE;
      const floatValues = new Float32Array(3 * plane);
      for (let pixel = 0; pixel < plane; pixel++) {
        for (let channel = 0; channel < 3; channel++) {
          const normalized = ((data[pixel * 4 + channel] ?? 0) / 255 - IMAGENET_MEAN[channel]!) / IMAGENET_STD[channel]!;
          floatValues[channel * plane + pixel] = normalized;
        }
      }

      const inputTensor =
        loaded.inputType === 'float16'
          ? new ort.Tensor('float16', float32ArrayToFloat16Bits(floatValues), [1, 3, BIREFNET_SIDE, BIREFNET_SIDE])
          : new ort.Tensor('float32', floatValues, [1, 3, BIREFNET_SIDE, BIREFNET_SIDE]);

      let results: Ort.InferenceSession.ReturnType | undefined;
      try {
        results = await sameForAnyPicture(() => loaded.session.run({ [loaded.inputName]: inputTensor }, { logSeverityLevel: ERRORS_ONLY }));
        checkAborted(signal);
        const output = results[loaded.outputName];
        if (!output) {
          throw new Error(`picture-models.remove-background: missing output "${loaded.outputName}"`);
        }
        const outputValues = readTensorAsNumbers(output);
        if (isBrokenOutput(outputValues, BIREFNET_SIDE * BIREFNET_SIDE)) {
          throw new Error('picture-models.remove-background: model output was broken (NaN or size mismatch)');
        }
        return { width: BIREFNET_SIDE, height: BIREFNET_SIDE, values: outputToOpacityMask(outputValues) };
      } finally {
        inputTensor.dispose();
        if (results) disposeTensorMap(results);
      }
    }, isFlatMask);

    checkAborted(signal);
    return cutOut(picture, mask, encode);
  };

  /** The picture, as see-through as the mask says. Closes the picture. */
  const cutOut = async (
    picture: ImageBitmap,
    found: Mask,
    encode: 'png' | undefined,
  ): Promise<{ payload: WorkerResultPayload; transfer: Transferable[] }> => {
    checkArrived(picture);
    const { width, height } = picture;
    const mask = resizeMask(found, width, height);
    // A flat mask that WASM stands by is a cut-out: smoke, or a subject that fills the picture. Looked at in the picture's own size,
    // for a speck that the model found can be lost on the way to a small one.
    if (isBlankMask(mask.values)) {
      throw new PictureModelsError('empty-mask', 'picture-models.remove-background: no subject found in picture');
    }
    const canvas = new OffscreenCanvas(width, height);
    const context = getContext2d(canvas);
    context.drawImage(picture, 0, 0);
    picture.close();
    // A few rows at a time: a second copy of a large photo is a lot for a phone.
    for (let top = 0; top < height; top += CUT_OUT_ROWS) {
      const rows = context.getImageData(0, top, width, Math.min(CUT_OUT_ROWS, height - top));
      const pixels = rows.data;
      const from = top * width;
      for (let index = 0; index < pixels.length / 4; index++) {
        const sourceAlpha = pixels[index * 4 + 3]!;
        const maskValue = mask.values[from + index]!;
        pixels[index * 4 + 3] = sourceAlpha === 255 ? maskValue : Math.round((sourceAlpha * maskValue) / 255);
      }
      context.putImageData(rows, 0, top);
    }

    const finalMask: Mask = encode === 'png' ? { ...mask, png: await encodeMaskToPng(mask) } : mask;
    const png = encode === 'png' ? await canvas.convertToBlob({ type: 'image/png' }) : undefined;
    // Last, since nobody would close it if a step after it failed.
    const cutout = canvas.transferToImageBitmap();
    return {
      payload: png
        ? { kind: 'remove-background', cutout, mask: finalMask, png }
        : { kind: 'remove-background', cutout, mask: finalMask },
      transfer: [cutout, finalMask.values.buffer],
    };
  };

  const encodePictureForSelection = async (
    requestId: number,
    picture: ImageBitmap,
    backend: Backend,
    signal: AbortSignal,
  ): Promise<Omit<StoredEncoding, 'id' | 'encode' | 'bitmap'>> => {
    const loaded = await loadSessionForJob('select', backend, requestId, signal);
    checkAborted(signal);
    emitProgress(requestId, { job: 'select', stage: 'running' });

    const { width, height } = picture;
    const scale = SLIMSAM_ENCODER_SIDE / Math.max(width, height);
    const scaledWidth = Math.max(1, Math.round(width * scale));
    const scaledHeight = Math.max(1, Math.round(height * scale));

    const canvas = new OffscreenCanvas(scaledWidth, scaledHeight);
    const context = getContext2d(canvas);
    context.drawImage(picture, 0, 0, scaledWidth, scaledHeight);
    const { data } = context.getImageData(0, 0, scaledWidth, scaledHeight);

    const plane = SLIMSAM_ENCODER_SIDE * SLIMSAM_ENCODER_SIDE;
    const values = new Float32Array(3 * plane);
    for (let row = 0; row < scaledHeight; row++) {
      for (let column = 0; column < scaledWidth; column++) {
        const source = (row * scaledWidth + column) * 4;
        const target = row * SLIMSAM_ENCODER_SIDE + column;
        for (let channel = 0; channel < 3; channel++) {
          values[channel * plane + target] =
            ((data[source + channel] ?? 0) / 255 - IMAGENET_MEAN[channel]!) / IMAGENET_STD[channel]!;
        }
      }
    }

    const inputName = loaded.encoder.inputNames[0];
    if (!inputName) {
      throw new Error('picture-models.select: vision encoder missing input name');
    }
    const inputTensor = new ort.Tensor('float32', values, [1, 3, SLIMSAM_ENCODER_SIDE, SLIMSAM_ENCODER_SIDE]);
    try {
      const outputs = await loaded.encoder.run({ [inputName]: inputTensor }, { logSeverityLevel: ERRORS_ONLY });
      return { backend, outputs, scale, width, height, scaledWidth, scaledHeight };
    } finally {
      inputTensor.dispose();
    }
  };

  const runPrepareSelection = async (
    requestId: number,
    picture: ImageBitmap,
    requestedBackend: Backend,
    encode: 'png' | undefined,
    signal: AbortSignal,
  ): Promise<{ payload: WorkerResultPayload; transfer: Transferable[] }> => {
    checkArrived(picture);
    const encoded = await runWithBackendFallback('select', requestedBackend, signal, (backend) =>
      encodePictureForSelection(requestId, picture, backend, signal),
    );

    if (signal.aborted) {
      disposeTensorMap(encoded.outputs);
      throw new PictureModelsError('cancelled', 'picture-models.cancelled: job was cancelled');
    }

    const encodingId = nextEncodingId++;
    encodings.set(encodingId, {
      id: encodingId,
      ...encoded,
      encode,
      bitmap: picture,
    });
    return { payload: { kind: 'prepare-selection', encodingId }, transfer: [] };
  };

  const runSelectPoints = async (
    requestId: number,
    encodingId: number,
    include: readonly Point[],
    exclude: readonly Point[] | undefined,
    requestedBackend: Backend,
    signal: AbortSignal,
  ): Promise<{ payload: WorkerResultPayload; transfer: Transferable[] }> => {
    const entry = encodings.get(encodingId);
    if (!entry) {
      throw new PictureModelsError('cancelled', 'picture-models.select: selection has already been closed');
    }

    const encodedPoints = encodeSelectionPoints({ include, exclude }, entry.scale);
    if (encodedPoints.count === 0) {
      throw new PictureModelsError('empty-mask', 'picture-models.select: at least one point is required');
    }

    const effectiveRequestBackend: Backend =
      forcedWasm || requestedBackend === 'wasm' ? 'wasm' : entry.backend;

    const decoded = await runWithBackendFallback('select', effectiveRequestBackend, signal, async (backend) => {
      // If we fell back from WebGPU to WASM after prepareSelection already encoded on WebGPU, re-encode once on WASM.
      if (entry.backend !== backend) {
        const reencoded = await encodePictureForSelection(requestId, entry.bitmap, backend, signal);
        disposeTensorMap(entry.outputs);
        entry.backend = reencoded.backend;
        entry.outputs = reencoded.outputs;
        entry.scale = reencoded.scale;
        entry.scaledWidth = reencoded.scaledWidth;
        entry.scaledHeight = reencoded.scaledHeight;
      }

      const loaded = await loadSessionForJob('select', backend, requestId, signal);
      checkAborted(signal);
      emitProgress(requestId, { job: 'select', stage: 'running' });

      const pointsTensor = new ort.Tensor('float32', encodedPoints.coords, [1, 1, encodedPoints.count, 2]);
      const labelsTensor = new ort.Tensor('int64', encodedPoints.labels, [1, 1, encodedPoints.count]);
      const feeds: Record<string, Ort.OnnxValue> = {};
      for (const name of loaded.decoder.inputNames) {
        if (name === 'input_points') feeds[name] = pointsTensor;
        else if (name === 'input_labels') feeds[name] = labelsTensor;
        else if (entry.outputs[name]) feeds[name] = entry.outputs[name]!;
        else throw new Error(`picture-models.select: unknown decoder input "${name}"`);
      }

      let results: Ort.InferenceSession.ReturnType | undefined;
      try {
        results = await loaded.decoder.run(feeds, { logSeverityLevel: ERRORS_ONLY });
        checkAborted(signal);

        const scoresTensor = results['iou_scores'];
        const masksTensor = results['pred_masks'];
        if (!scoresTensor || !masksTensor) {
          throw new Error('picture-models.select: decoder did not return iou_scores and pred_masks');
        }

        const scores = readTensorAsNumbers(scoresTensor);
        const maskSide = SLIMSAM_MASK_SIDE;
        if (masksTensor.dims[3] !== maskSide || isBrokenOutput(scores, SLIMSAM_MASKS)) {
          throw new Error(`picture-models.select: broken decoder output (${masksTensor.dims.join('×')})`);
        }
        const rawMaskValues = readTensorAsNumbers(masksTensor);
        if (isBrokenOutput(rawMaskValues, SLIMSAM_MASKS * maskSide * maskSide)) {
          throw new Error('picture-models.select: pred_masks output was broken (NaN or size mismatch)');
        }

        let bestIndex = 0;
        for (let index = 1; index < scores.length; index++) {
          if ((scores[index] ?? -Infinity) > (scores[bestIndex] ?? -Infinity)) bestIndex = index;
        }

        const rawMask = logitsToBinaryMask(
          rawMaskValues,
          bestIndex * maskSide * maskSide,
          maskSide,
          maskSide,
          0,
        );
        const visibleWidth = (maskSide * entry.scaledWidth) / SLIMSAM_ENCODER_SIDE;
        const visibleHeight = (maskSide * entry.scaledHeight) / SLIMSAM_ENCODER_SIDE;
        const resized = resizeMask(rawMask, entry.width, entry.height, {
          width: visibleWidth,
          height: visibleHeight,
        });
        return { mask: thresholdMask(resized, 127), confidence: Number(scores[bestIndex] ?? 0) };
      } finally {
        pointsTensor.dispose();
        labelsTensor.dispose();
        if (results) disposeTensorMap(results);
      }
    }, ({ mask }) => isFlatMask(mask));
    if (isBlankMask(decoded.mask.values)) {
      throw new PictureModelsError('empty-mask', 'picture-models.select: no object matched those clicks');
    }

    const png = entry.encode === 'png' ? await encodeMaskToPng(decoded.mask) : undefined;
    const finalMask: Mask = png ? { ...decoded.mask, png } : decoded.mask;
    return {
      payload: png
        ? { kind: 'select', mask: finalMask, confidence: decoded.confidence, png }
        : { kind: 'select', mask: finalMask, confidence: decoded.confidence },
      transfer: [finalMask.values.buffer],
    };
  };

  const runRemoveObject = async (
    requestId: number,
    picture: ImageBitmap,
    brushed: { width: number; height: number; values: Uint8ClampedArray },
    requestedBackend: Backend,
    encode: 'png' | undefined,
    signal: AbortSignal,
  ): Promise<{ payload: WorkerResultPayload; transfer: Transferable[] }> => {
    checkArrived(picture);
    if (brushed.width < 1 || brushed.height < 1 || brushed.values.length !== brushed.width * brushed.height) {
      throw new PictureModelsError('empty-mask', 'picture-models.remove-object: brushed mask is invalid');
    }

    const { width, height } = picture;
    const sizedBrushed =
      brushed.width === width && brushed.height === height ? brushed : resizeMask(brushed, width, height);
    if (isBlankMask(sizedBrushed.values, 127)) {
      throw new PictureModelsError('empty-mask', 'picture-models.remove-object: brushed mask is empty');
    }

    const filledImageData = await runWithBackendFallback('remove-object', requestedBackend, signal, async (backend) => {
      const loaded = await loadSessionForJob('remove-object', backend, requestId, signal);
      checkAborted(signal);
      emitProgress(requestId, { job: 'remove-object', stage: 'running' });

      const canvas = new OffscreenCanvas(width, height);
      const context = getContext2d(canvas);
      context.drawImage(picture, 0, 0);
      const pixels = context.getImageData(0, 0, width, height);

      const plane = width * height;
      const image = new Uint8Array(3 * plane);
      for (let pixel = 0; pixel < plane; pixel++) {
        for (let channel = 0; channel < 3; channel++) {
          image[channel * plane + pixel] = pixels.data[pixel * 4 + channel] ?? 0;
        }
      }
      const keep = invertMaskToKeep(sizedBrushed.values, 127);

      const imageInputName = loaded.session.inputNames[0];
      const maskInputName = loaded.session.inputNames[1];
      const outputName = loaded.session.outputNames[0];
      if (!imageInputName || !maskInputName || !outputName) {
        throw new Error('picture-models.remove-object: model missing expected input or output names');
      }

      const imageTensor = new ort.Tensor('uint8', image, [1, 3, height, width]);
      const keepTensor = new ort.Tensor('uint8', keep, [1, 1, height, width]);
      let results: Ort.InferenceSession.ReturnType | undefined;
      try {
        results = await loaded.session.run({ [imageInputName]: imageTensor, [maskInputName]: keepTensor }, { logSeverityLevel: ERRORS_ONLY });
        checkAborted(signal);
        const output = results[outputName];
        if (!output) {
          throw new Error(`picture-models.remove-object: missing output "${outputName}"`);
        }
        const outputValues = readTensorAsNumbers(output);
        if (isBrokenOutput(outputValues, 3 * plane)) {
          throw new Error('picture-models.remove-object: model output was broken (NaN or size mismatch)');
        }
        const filled = new ImageData(width, height);
        for (let pixel = 0; pixel < plane; pixel++) {
          for (let channel = 0; channel < 3; channel++) {
            filled.data[pixel * 4 + channel] = outputValues[channel * plane + pixel] ?? 0;
          }
          filled.data[pixel * 4 + 3] = keep[pixel] === 0 ? 255 : (pixels.data[pixel * 4 + 3] ?? 255);
        }
        return filled;
      } finally {
        imageTensor.dispose();
        keepTensor.dispose();
        if (results) disposeTensorMap(results);
      }
    });

    const { bitmap: filled, png } = await imageDataToBitmap(filledImageData, encode);
    return {
      payload: png ? { kind: 'remove-object', filled, png } : { kind: 'remove-object', filled },
      transfer: [filled],
    };
  };

  const runUpscale = async (
    requestId: number,
    picture: ImageBitmap,
    factor: 2 | 4,
    requestedBackend: Backend,
    encode: 'png' | undefined,
    signal: AbortSignal,
  ): Promise<{ payload: WorkerResultPayload; transfer: Transferable[] }> => {
    checkArrived(picture);
    const { width, height } = picture;
    if (width < UPSCALE_TILE_SIDE || height < UPSCALE_TILE_SIDE) {
      throw new PictureModelsError(
        'picture-too-small',
        `picture-models.upscale: picture must be at least ${UPSCALE_TILE_SIDE}×${UPSCALE_TILE_SIDE} pixels`,
      );
    }

    const tiles = computeTiles(width, height);
    const fullWidth = width * UPSCALE_MODEL_FACTOR;
    const fullHeight = height * UPSCALE_MODEL_FACTOR;

    const sourceCanvas = new OffscreenCanvas(width, height);
    const sourceContext = getContext2d(sourceCanvas);
    sourceContext.drawImage(picture, 0, 0);
    const sourcePixels = sourceContext.getImageData(0, 0, width, height).data;

    let hasTransparency = false;
    for (let index = 3; index < sourcePixels.length; index += 4) {
      if ((sourcePixels[index] ?? 255) < 255) {
        hasTransparency = true;
        break;
      }
    }

    const upscaled4x = await runWithBackendFallback('upscale', requestedBackend, signal, async (backend) => {
      const loaded = await loadSessionForJob('upscale', backend, requestId, signal);
      checkAborted(signal);
      emitProgress(requestId, { job: 'upscale', stage: 'running' });

      const inputName = loaded.session.inputNames[0];
      const outputName = loaded.session.outputNames[0];
      if (!inputName || !outputName) {
        throw new Error('picture-models.upscale: model missing input or output name');
      }

      const result = new ImageData(fullWidth, fullHeight);
      const inputPlane = UPSCALE_TILE_SIDE * UPSCALE_TILE_SIDE;
      const outputSide = UPSCALE_TILE_SIDE * UPSCALE_MODEL_FACTOR;
      const outputPlane = outputSide * outputSide;
      // The phone runtime transfers each tile's buffer to the page, detaching it; other workers reuse one buffer.
      const sharedInputBuffer = opensOwnFiles ? null : new Float32Array(3 * inputPlane);

      for (const tile of tiles) {
        checkAborted(signal);
        const inputBuffer = sharedInputBuffer ?? new Float32Array(3 * inputPlane);
        for (let row = 0; row < UPSCALE_TILE_SIDE; row++) {
          for (let column = 0; column < UPSCALE_TILE_SIDE; column++) {
            const from = ((tile.sourceY + row) * width + tile.sourceX + column) * 4;
            const target = row * UPSCALE_TILE_SIDE + column;
            for (let channel = 0; channel < 3; channel++) {
              inputBuffer[channel * inputPlane + target] = (sourcePixels[from + channel] ?? 0) / 255;
            }
          }
        }

        const inputTensor = new ort.Tensor('float32', inputBuffer, [1, 3, UPSCALE_TILE_SIDE, UPSCALE_TILE_SIDE]);
        let outputs: Ort.InferenceSession.ReturnType | undefined;
        try {
          outputs = await loaded.session.run({ [inputName]: inputTensor }, { logSeverityLevel: ERRORS_ONLY });
          const outputTensor = outputs[outputName];
          if (!outputTensor) {
            throw new Error(`picture-models.upscale: missing output "${outputName}"`);
          }
          const upscaledTile = readTensorAsNumbers(outputTensor);
          if (isBrokenOutput(upscaledTile, 3 * outputPlane)) {
            throw new Error('picture-models.upscale: tile output was broken (NaN or size mismatch)');
          }
          const startRow = tile.keepTop * UPSCALE_MODEL_FACTOR;
          const endRow = tile.keepBottom * UPSCALE_MODEL_FACTOR;
          const startCol = tile.keepLeft * UPSCALE_MODEL_FACTOR;
          const endCol = tile.keepRight * UPSCALE_MODEL_FACTOR;

          for (let row = startRow; row < endRow; row++) {
            const destRow = (tile.sourceY * UPSCALE_MODEL_FACTOR + row) * fullWidth;
            const tileRow = row * outputSide;
            for (let column = startCol; column < endCol; column++) {
              const to = (destRow + tile.sourceX * UPSCALE_MODEL_FACTOR + column) * 4;
              const from = tileRow + column;
              for (let channel = 0; channel < 3; channel++) {
                result.data[to + channel] = Math.round(255 * (upscaledTile[channel * outputPlane + from] ?? 0));
              }
              result.data[to + 3] = 255;
            }
          }
        } finally {
          inputTensor.dispose();
          if (outputs) disposeTensorMap(outputs);
        }
      }

      return result;
    });

    if (hasTransparency) {
      const sourceAlpha = new Uint8ClampedArray(width * height);
      for (let index = 0; index < sourceAlpha.length; index++) {
        sourceAlpha[index] = sourcePixels[index * 4 + 3] ?? 255;
      }
      const scaledAlpha = resizeMask({ width, height, values: sourceAlpha }, fullWidth, fullHeight);
      for (let index = 0; index < scaledAlpha.values.length; index++) {
        upscaled4x.data[index * 4 + 3] = scaledAlpha.values[index] ?? 255;
      }
    }

    if (factor === 4) {
      const { bitmap: upscaled, png } = await imageDataToBitmap(upscaled4x, encode);
      return {
        payload: png ? { kind: 'upscale', upscaled, png } : { kind: 'upscale', upscaled },
        transfer: [upscaled],
      };
    }

    const fullCanvas = new OffscreenCanvas(fullWidth, fullHeight);
    getContext2d(fullCanvas).putImageData(upscaled4x, 0, 0);

    const targetWidth = width * 2;
    const targetHeight = height * 2;
    const halfCanvas = new OffscreenCanvas(targetWidth, targetHeight);
    const halfContext = getContext2d(halfCanvas);
    halfContext.imageSmoothingEnabled = true;
    halfContext.imageSmoothingQuality = 'high';
    halfContext.drawImage(fullCanvas, 0, 0, targetWidth, targetHeight);
    const png = encode === 'png' ? await halfCanvas.convertToBlob({ type: 'image/png' }) : undefined;
    const upscaled = halfCanvas.transferToImageBitmap();
    return {
      payload: png ? { kind: 'upscale', upscaled, png } : { kind: 'upscale', upscaled },
      transfer: [upscaled],
    };
  };

  const runPreload = async (
    requestId: number,
    jobs: readonly Job[],
    requestedBackend: Backend,
    signal: AbortSignal,
  ): Promise<{ payload: WorkerResultPayload; transfer: Transferable[] }> => {
    const uniqueJobs = [...new Set(jobs)];
    for (const job of uniqueJobs) {
      checkAborted(signal);
      await runWithBackendFallback(job, requestedBackend, signal, async (backend) => {
        await loadSessionForJob(job, backend, requestId, signal);
      });
    }
    // Restore any requested job whose WebGPU session was released when a later job fell back to WASM.
    if (forcedWasm) {
      for (const job of uniqueJobs) {
        if (sessions.has(job)) continue;
        checkAborted(signal);
        await loadSessionForJob(job, 'wasm', requestId, signal);
      }
    }
    return { payload: { kind: 'preload' }, transfer: [] };
  };

  const runRelease = async (jobs?: readonly Job[]): Promise<{ payload: WorkerResultPayload; transfer: Transferable[] }> => {
    if (!jobs) {
      await releaseAllSessions(false);
    } else {
      for (const job of jobs) {
        await releaseJobSession(job);
      }
    }
    return {
      payload: { kind: 'release', remainingCount: sessions.size + encodings.size },
      transfer: [],
    };
  };

  const toWireError = (error: unknown): { code: PictureModelsError['code']; message: string } => {
    if (error instanceof PictureModelsError) {
      return { code: error.code, message: error.message };
    }
    const detail = messageOf(error);
    if (isOutOfMemoryError(error)) {
      return { code: 'out-of-memory', message: `picture-models.out-of-memory: ${detail}` };
    }
    return {
      code: isFetchFailure(detail) ? 'download-failed' : 'failed',
      message: `picture-models.inference-failed: ${detail}`,
    };
  };

  const handleQueuedRequest = async (
    request: Exclude<WorkerRequest, { type: 'cancel' | 'close-selection' | 'phone-model-reply' }>,
  ): Promise<void> => {
    const controller = activeControllers.get(request.requestId);
    if (!controller) return;
    const { signal } = controller;

    let outcome: { payload: WorkerResultPayload; transfer: Transferable[] } | undefined;
    try {
      switch (request.type) {
        case 'remove-background':
          try {
            checkAborted(signal);
            outcome = await runRemoveBackground(
              request.requestId,
              request.picture,
              request.backend,
              request.encode,
              signal,
            );
          } finally {
            request.picture.close();
          }
          break;
        case 'cut-out':
          try {
            checkAborted(signal);
            outcome = await cutOut(request.picture, request.mask, request.encode);
          } finally {
            request.picture.close();
          }
          break;
        case 'prepare-selection':
          try {
            checkAborted(signal);
            outcome = await runPrepareSelection(
              request.requestId,
              request.picture,
              request.backend,
              request.encode,
              signal,
            );
          } catch (error) {
            request.picture.close();
            throw error;
          }
          break;
        case 'select':
          checkAborted(signal);
          outcome = await runSelectPoints(
            request.requestId,
            request.encodingId,
            request.include,
            request.exclude,
            request.backend,
            signal,
          );
          break;
        case 'remove-object':
          try {
            checkAborted(signal);
            outcome = await runRemoveObject(
              request.requestId,
              request.picture,
              request.brushed,
              request.backend,
              request.encode,
              signal,
            );
          } finally {
            request.picture.close();
          }
          break;
        case 'upscale':
          try {
            checkAborted(signal);
            outcome = await runUpscale(
              request.requestId,
              request.picture,
              request.factor,
              request.backend,
              request.encode,
              signal,
            );
          } finally {
            request.picture.close();
          }
          break;
        case 'preload':
          checkAborted(signal);
          outcome = await runPreload(request.requestId, request.jobs, request.backend, signal);
          break;
        case 'release':
          outcome = await runRelease(request.jobs);
          break;
      }

      post({ type: 'result', requestId: request.requestId, payload: outcome.payload }, outcome.transfer);
    } catch (error) {
      // A result that couldn't be sent is still here, and nobody else would close its picture.
      for (const item of outcome?.transfer ?? []) if ('close' in item && item.close instanceof Function) item.close();
      const wire = toWireError(error);
      post({ type: 'error', requestId: request.requestId, ...wire, isSpent: couldNotStart(wire.message) });
    } finally {
      activeControllers.delete(request.requestId);
    }
  };

  workerScope.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
    const request = event.data;

    if (request.type === 'phone-model-reply') return;

    if (request.type === 'cancel') {
      activeControllers.get(request.requestId)?.abort();
      return;
    }

    if (request.type === 'close-selection') {
      serialQueue = serialQueue.then(() => {
        closeEncoding(request.encodingId);
      });
      return;
    }

    const controller = new AbortController();
    activeControllers.set(request.requestId, controller);
    serialQueue = serialQueue.then(() => handleQueuedRequest(request));
  });
}
