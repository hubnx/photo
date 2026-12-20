// The picture-models package: one function per job, run in a Web Worker, WebGPU first and checked, WASM otherwise.
// The interface is agreed with hubnx Design (docs/picture-models.md) and changes only when both apps agree.
// Built in part 6 (docs/release-1.md); until then each job rejects with code 'not-built'.

export type Mask = { width: number; height: number; values: Uint8ClampedArray }; // 0–255; 255 = the part the job is about
export type Point = { x: number; y: number }; // in the picture's own pixels
export type Job = 'remove-background' | 'select' | 'remove-object' | 'upscale';
export type Progress = { job: Job; stage: 'downloading' | 'preparing' | 'running'; loadedBytes?: number; totalBytes?: number };
export type JobOptions = { onProgress?: (progress: Progress) => void; signal?: AbortSignal; encode?: 'png' };
// With encode: 'png', every ImageBitmap and Mask below also comes with its png: Blob.

export function removeBackground(picture: ImageBitmap, options?: JobOptions):
  Promise<{ cutout: ImageBitmap; mask: Mask }> {
  return notBuilt(picture, options);
}

// Encodes the picture once (the slow part, about 20 s on WASM); each click after that takes about 0.4 s.
export function prepareSelection(picture: ImageBitmap, options?: JobOptions): Promise<Selection> {
  return notBuilt(picture, options);
}
export interface Selection {
  select(points: { include: Point[]; exclude?: Point[] }): Promise<{ mask: Mask; confidence: number }>;
  close(): void; // frees the encoding
}

export function removeObject(picture: ImageBitmap, brushed: Mask, options?: JobOptions):
  Promise<{ filled: ImageBitmap }> {
  return notBuilt(picture, brushed, options);
}

export function upscale(picture: ImageBitmap, scale: { factor: 2 | 4 }, options?: JobOptions):
  Promise<{ upscaled: ImageBitmap }> {
  return notBuilt(picture, scale, options);
}

export function preload(jobs: Job[], options?: JobOptions): Promise<void> {
  return notBuilt(jobs, options);
}
// All jobs when left out; the worker ends when none is left.
export function release(jobs?: Job[]): Promise<void> {
  return notBuilt(jobs);
}
export function modelLicences(): readonly { model: string; licence: string; text: string; source: string }[] {
  return [];
}

export type PictureModelsErrorCode =
  | 'download-failed' | 'out-of-memory' | 'picture-too-small' | 'empty-mask' | 'cancelled' | 'not-built';

export class PictureModelsError extends Error {
  constructor(readonly code: PictureModelsErrorCode, message: string) {
    super(message);
    this.name = 'PictureModelsError';
  }
}

function notBuilt<T>(...args: unknown[]): Promise<T> {
  void args;
  return Promise.reject(new PictureModelsError('not-built', 'picture-models: this job is built in part 6'));
}
