// Typed message protocol between the main-thread client and the picture-models Web Worker.

import type { Backend } from './backend';
import type { Job, Mask, PictureModelsErrorCode, Point, Progress } from './types';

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
  | { type: 'error'; requestId: number; code: PictureModelsErrorCode; message: string; isSpent: boolean };
