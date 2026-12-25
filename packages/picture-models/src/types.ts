// Public types and error class for @hubnx/picture-models (docs/picture-models.md).

/** One byte per pixel at the picture's own size; 255 = the part the job is about. */
export type Mask = {
  width: number;
  height: number;
  values: Uint8ClampedArray;
  png?: Blob;
};

/** A point in the picture's own pixel coordinates. */
export type Point = { x: number; y: number };

export type Job = 'remove-background' | 'select' | 'remove-object' | 'upscale';

export type Progress = {
  job: Job;
  stage: 'downloading' | 'preparing' | 'running';
  loadedBytes?: number;
  totalBytes?: number;
};

export type JobOptions = {
  onProgress?: (progress: Progress) => void;
  signal?: AbortSignal;
  encode?: 'png';
};

export interface Selection {
  select(points: { include: Point[]; exclude?: Point[] }): Promise<{ mask: Mask; confidence: number; png?: Blob }>;
  close(): void;
}

export type ModelLicence = {
  model: string;
  licence: string;
  text: string;
  source: string;
};

export type PictureModelsErrorCode =
  | 'download-failed'
  | 'failed'
  | 'out-of-memory'
  | 'no-room-for-model'
  | 'picture-too-small'
  | 'empty-mask'
  | 'cancelled';

export class PictureModelsError extends Error {
  constructor(
    readonly code: PictureModelsErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'PictureModelsError';
  }
}

export function isOutOfMemoryError(error: unknown): boolean {
  if (error instanceof RangeError) return true;
  if (error instanceof Error && (error.name === 'QuotaExceededError' || error.name === 'OutOfMemoryError')) {
    return true;
  }
  if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'QuotaExceededError') {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /\b(?:bad_alloc|out of memory|outofmemory(?:error)?|oom|(?:cannot|could not|failed to) allocate|allocation failed|memory access out of bounds)\b/i.test(
    message,
  );
}

/** True when a message says something couldn't be fetched, in Chrome's, Firefox's, Safari's or the runtime's words. */
export function isFetchFailure(message: string): boolean {
  // Once it runs, the runtime's errors carry a code, and "Failed to fetch type shape info" is one of them.
  if (message.includes('ERROR_CODE:')) return false;
  return /failed to fetch|networkerror|load failed|module script failed|loading dynamically imported module|wasm binary file|fetching of the wasm/i.test(
    message,
  );
}
