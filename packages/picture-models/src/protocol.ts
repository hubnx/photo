// Typed message protocol between the main-thread client and the picture-models Web Worker.

import type { Backend } from './backend';
import type { Job, Mask, PictureModelsErrorCode, Point, Progress } from './types';

export type ModelNumbers = { type: 'float32' | 'float16'; dims: number[]; bytes: Uint8Array };
/** A string is a place among the app's pages, opened by the phone itself. */
export type ModelFiles = { steps: string | Uint8Array; weights?: Record<string, string> };
export type OpenModel = {
  /** In the model's own order. */
  inputs: { name: string; type: string }[];
  outputs: string[];
  run(inputs: Record<string, ModelNumbers>): Promise<Record<string, ModelNumbers>>;
  close(): Promise<void>;
};
export type PhoneModels = { open(files: ModelFiles): Promise<OpenModel> };

export type PhoneModelCall =
  | { kind: 'open'; files: ModelFiles }
  | { kind: 'run'; modelId: number; inputs: Record<string, ModelNumbers> }
  | { kind: 'close'; modelId: number };

export type PhoneModelResult =
  | { ok: true; kind: 'open'; modelId: number; inputs: OpenModel['inputs']; outputs: string[] }
  | { ok: true; kind: 'run'; outputs: Record<string, ModelNumbers> }
  | { ok: true; kind: 'close' }
  | { ok: false; name?: string; message: string };

/** Unique ArrayBuffers backing a tensor map, so postMessage moves them without copying or double-transferring. */
export function collectTransferBuffers(tensors: Record<string, ModelNumbers>): Transferable[] {
  const buffers = new Set<ArrayBuffer>();
  for (const { bytes } of Object.values(tensors)) {
    if (bytes.buffer instanceof ArrayBuffer) buffers.add(bytes.buffer);
  }
  return [...buffers];
}

export type WorkerRequest =
  | {
      type: 'remove-background';
      requestId: number;
      picture: ImageBitmap;
      backend: Backend;
      encode?: 'png';
    }
  | {
      /** The second half of 'remove-background', which answers it: the mask, of any size, is there already. */
      type: 'cut-out';
      requestId: number;
      picture: ImageBitmap;
      mask: Mask;
      encode?: 'png';
    }
  | {
      type: 'prepare-selection';
      requestId: number;
      picture: ImageBitmap;
      backend: Backend;
      encode?: 'png';
    }
  | {
      type: 'select';
      requestId: number;
      encodingId: number;
      include: Point[];
      exclude?: Point[];
      backend: Backend;
    }
  | {
      type: 'close-selection';
      encodingId: number;
    }
  | {
      type: 'remove-object';
      requestId: number;
      picture: ImageBitmap;
      brushed: { width: number; height: number; values: Uint8ClampedArray };
      backend: Backend;
      encode?: 'png';
    }
  | {
      type: 'upscale';
      requestId: number;
      picture: ImageBitmap;
      factor: 2 | 4;
      backend: Backend;
      encode?: 'png';
    }
  | {
      type: 'preload';
      requestId: number;
      jobs: Job[];
      backend: Backend;
    }
  | {
      type: 'release';
      requestId: number;
      jobs?: Job[];
    }
  | {
      type: 'cancel';
      requestId: number;
    }
  | {
      type: 'phone-model-reply';
      callId: number;
      result: PhoneModelResult;
    };

export type WorkerResultPayload =
  | { kind: 'remove-background'; cutout: ImageBitmap; mask: Mask; png?: Blob }
  | { kind: 'prepare-selection'; encodingId: number }
  | { kind: 'select'; mask: Mask; confidence: number; png?: Blob }
  | { kind: 'remove-object'; filled: ImageBitmap; png?: Blob }
  | { kind: 'upscale'; upscaled: ImageBitmap; png?: Blob }
  | { kind: 'preload' }
  | { kind: 'release'; remainingCount: number };

export type WorkerResponse =
  | { type: 'progress'; requestId: number; progress: Progress }
  | { type: 'backend-fallback'; backend: 'wasm'; job: Job; reason: string }
  | { type: 'result'; requestId: number; payload: WorkerResultPayload }
  /** isSpent: no job can run in this worker any more, so the next one needs a new worker. */
  | { type: 'error'; requestId: number; code: PictureModelsErrorCode; message: string; isSpent: boolean }
  | { type: 'phone-model'; callId: number; call: PhoneModelCall };
