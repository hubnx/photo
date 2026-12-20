// Public types and error class for @hubnx/picture-models (agreed with hubnx Design, docs/picture-models.md).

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
  | 'out-of-memory'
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
  if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'QuotaExceededError') {
    return true;
  }
  const message = error instanceof Error ? error.message : String(error);
  return /\b(?:bad_alloc|out of memory|oom|(?:cannot|could not|failed to) allocate|allocation failed|memory access out of bounds)\b/i.test(
    message,
  );
}

export function isAbortError(error: unknown): boolean {
  if (error instanceof PictureModelsError && error.code === 'cancelled') return true;
  if (error instanceof DOMException && error.name === 'AbortError') return true;
  return error instanceof Error && error.name === 'AbortError';
}
