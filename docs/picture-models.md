# Picture models: the interface (agreed with hubnx Design, 2026-11-30)

The one package hubnx Photo and hubnx Design call for the jobs that run on a model in the browser. It lives in this repo at `packages/picture-models/` until it moves to its own repo; hubnx Design imports it. It changes only when both apps agree. It's built from the early tests of 2026-11-29 and 11-30 (the numbers in §*Gate 0* of `docs/release-1.md`).

## Decided

- **One function per job.** No app touches a model, onnxruntime-web or a backend directly.
- **It runs in its own Web Worker**, so a 5–20 s job never freezes the editor. Pictures go in and come out as `ImageBitmap`. **The caller keeps its bitmap**: the package copies it before moving the copy to the worker, so the editor's picture stays drawable and undoable.
- **One mask shape for every job**: one byte per pixel at the picture's own size, where 255 means the part the job is about. That's the subject for the background, the selection for a click, and the brushed area for removing an object. The background's mask has soft edges (0–255 through hair); a click's selection is 0 or 255. Design keeps the original picture plus the mask, so nothing is lost (asked 2026-11-21), and Photo's edge brush edits the same mask.
- **Each model downloads once, the first time a job needs it**, is cached by the browser, and its session is reused (Gate 0: re-creating a session costs 3–28 s). `preload` lets a page start the download early; `release` frees the sessions, since on a phone a 100 MB model beside an editor's own WASM is a lot of memory (Design frees it when its cut-out panel closes, and accepts the slower next start). On a phone the worker also ends by itself, 10 s after the last job, unless a selection is still open.
- **PNG bytes on request, made in the worker**: with `encode: 'png'`, each result also carries a `png` Blob (the mask as a PNG whose alpha is its values). Design stores pictures and masks as files, and encoding a 12-megapixel PNG on the editor's thread would freeze it for about a second.
- **WebGPU first, checked; WASM otherwise.** A broken result on WebGPU, or a mask with nothing over half opaque, is run again on WASM, whose answer counts; when WASM does better, that computer stays on WASM, remembered (Gate 0: this Mac's AMD GPU gives masks of 4 to 39 out of 255). The page needs cross-origin isolation (COOP `same-origin`, COEP `require-corp`, since Safari has no `credentialless`) for WASM threads, 2.5–3.5× faster. It still works without, just slower.
- **On a phone the background is found on the processor, and the picture is cut out after it.** ONNX Runtime's build for the graphics card takes up to 0.5 GB while a browser gets it ready, whichever of the two then does the work, and its build for the processor hardly any. So a device with a touch screen gets a worker of its own for this job, `worker-wasm.ts`; the other jobs keep `worker-webgpu.ts`, and only one of the two stands at a time. A `preload` of this job with others counts as this job. The model is sent a copy of 512 × 512, all it ever sees. Only once it is done is the whole picture copied and cut out, a few rows at a time, and for a picture over 4 megapixels the model's worker goes first.
- **Licences come from the package**: `modelLicences()` returns each model's name, licence and text for the `/licenses/` page.
- **Loud failures**: every error is a `PictureModelsError` with a `code` an app can show a message for, and an event name for the logs.

## The interface

```ts
export type Mask = { width: number; height: number; values: Uint8ClampedArray }; // 0–255; 255 = the part the job is about
export type Point = { x: number; y: number }; // in the picture's own pixels
export type Job = 'remove-background' | 'select' | 'remove-object' | 'upscale';
export type Progress = { job: Job; stage: 'downloading' | 'preparing' | 'running'; loadedBytes?: number; totalBytes?: number };
export type JobOptions = { onProgress?: (progress: Progress) => void; signal?: AbortSignal; encode?: 'png' };
// With encode: 'png', every ImageBitmap and Mask below also comes with its png: Blob.

export function removeBackground(picture: ImageBitmap, options?: JobOptions):
  Promise<{ cutout: ImageBitmap; mask: Mask }>;

// Encodes the picture once (the slow part, about 20 s on WASM); each click after that takes about 0.4 s.
export function prepareSelection(picture: ImageBitmap, options?: JobOptions): Promise<Selection>;
export interface Selection {
  select(points: { include: Point[]; exclude?: Point[] }): Promise<{ mask: Mask; confidence: number }>;
  close(): void; // frees the encoding
}

export function removeObject(picture: ImageBitmap, brushed: Mask, options?: JobOptions):
  Promise<{ filled: ImageBitmap }>;

export function upscale(picture: ImageBitmap, scale: { factor: 2 | 4 }, options?: JobOptions):
  Promise<{ upscaled: ImageBitmap }>;

export function preload(jobs: Job[], options?: JobOptions): Promise<void>;
export function release(jobs?: Job[]): Promise<void>; // all jobs when left out; the worker ends when none is left
export function modelLicences(): readonly { model: string; licence: string; text: string; source: string }[];

export class PictureModelsError extends Error {
  // 'download-failed': something couldn't be fetched, so going online helps. 'failed': the job itself broke.
  // 'out-of-memory': the picture was too much, so a smaller one helps. 'no-room-for-model': the model was, whatever the picture.
  // 'cancelled': the job's own signal was aborted, or its selection was closed; never an AbortError of the browser's.
  code: 'download-failed' | 'failed' | 'out-of-memory' | 'no-room-for-model' | 'picture-too-small' | 'empty-mask' | 'cancelled';
}
```

## Models behind it (release 1)

| Job | Model | Download | Gate 0, WASM |
|---|---|---|---|
| Remove the background | BiRefNet lite at 512 (MIT) | 98.5 MB | 5–9 s with threads |
| Select | SlimSAM-77 quantized (Apache-2.0) | 13.8 MB | encode 22 s once, then 0.35–0.5 s a click |
| Remove an object | MI-GAN pipeline v2 (MIT) | 28 MB | 3.6–4.3 s |
| Upscale | Real-ESRGAN general-x4v3 (BSD-3-Clause), served by us | 4.8 MB | 58 s for 16 tiles, one thread, at a load of 35 |

### The background model runs by steps of our own (2026-12-24)

Two phones with 4 GB could not run the model as published. An iPhone SE ends a page at 1,536 MB, and ONNX Runtime took 2,131 MB for one picture, because the model's deformable convolutions sample 49 points around each of 128 × 128 places in one go. `packages/picture-models/graphs/make.py` puts the same steps together so that a few rows are done at a time. The browser runs those, `graphs/birefnet-lite-512.bin` (62 KB, inside the worker's script), with the weights of the model's own file, which is downloaded as before.

| ONNX Runtime 1.31.1 on one thread of a busy Mac | As published | By our steps |
|---|---|---|
| Ready after | 25–27 s | 9 s |
| Its memory when ready | 308 MB | 172 MB |
| Its memory after a picture | 2,131 MB | 457 MB |
| A picture takes | 21–29 s | 23–36 s |
| The masks of three pictures | | 0.001 of 255 apart on average, 1.1 at most |

**What counts on a phone is the whole page, not the runtime** (2026-12-25). With the steps above, a real iPhone SE 3 still ended the page at its 1,536 MB with every picture: the runtime's own memory was right, but the browser took far more around it. So the whole web process was measured, in Safari's engine on Linux with a phone's settings and four threads, its highest point over a cut-out from opening the picture on:

| The picture | WebGPU's runtime, all in one step | The processor's runtime, the picture after the model |
|---|---|---|
| 1 megapixel | 1,108 MB | 769 MB |
| 12 megapixels | 1,271 MB | 863 MB |

The cut-outs of both ways were the same to the byte.

The steps name each weight's place in the model's own file, so another revision of the model needs them made again, as the head of the script says. It prints the SHA-256 of the model's file and of what it made; the worker's test expects both.

## hubnx Design's answers (2026-11-30)

1. `ImageBitmap` in is right: Design keeps each picture's PNG or JPEG bytes and makes a bitmap from them. Out, it needs PNG bytes, hence `encode: 'png'`.
2. `exclude` points: no view; Design uses only `removeBackground` (its release 2). Kept for Photo's select.
3. Design's editor draws on the main thread and starts short-lived workers only to open, arrange and save a `.fig`, so this package's worker doesn't get in their way.
4. No new job, but `release`. Cropping around the subject for every platform's size, later, comes from `removeBackground`'s mask.

Both apps' pages send COEP `require-corp`: Design's check in Playwright's WebKit 27.2 found a `credentialless` page not isolated, and a `require-corp` one isolated in Chrome and WebKit alike.
