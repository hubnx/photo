# Picture models: the interface

`packages/picture-models/` runs the jobs that need an AI model, in the browser. The editor calls these functions and nothing below them.

## How it works

- **One function per job.** No app touches a model, onnxruntime-web or a backend directly.
- **It runs in its own Web Worker**, so a 5–20 s job never freezes the editor. Pictures go in and come out as `ImageBitmap`. **The caller keeps its bitmap**: the package copies it before moving the copy to the worker, so the editor's picture stays drawable and undoable.
- **One mask shape for every job**: one byte per pixel at the picture's own size, where 255 means the part the job is about. That's the subject for the background, the selection for a click, and the brushed area for removing an object. The background's mask has soft edges (0–255 through hair); a click's selection is 0 or 255. The original picture and the mask together lose nothing, so an edge can still be mended.
- **Each model downloads once, the first time a job needs it**, is cached by the browser, and its session is reused (making one again costs 3 to 28 s). `preload` lets a page start the download early; `release` frees the sessions, since on a phone a 100 MB model beside an editor's own WASM is a lot of memory. On a phone the worker also ends by itself, 10 s after the last job, unless a selection is still open.
- **PNG bytes on request, made in the worker**: with `encode: 'png'`, each result also carries a `png` Blob (the mask as a PNG whose alpha is its values). An editor that keeps pictures as files needs them, and encoding a 12-megapixel PNG on its own thread would freeze it for about a second.
- **WebGPU first, checked; WASM otherwise.** A broken result on WebGPU, or a mask with nothing over half opaque, is run again on WASM, whose answer counts; when WASM does better, that computer stays on WASM, remembered (one older AMD card gave masks of 4 to 39 out of 255). The page needs cross-origin isolation (COOP `same-origin`, COEP `require-corp`, since Safari has no `credentialless`) for WASM threads, 2.5–3.5× faster. It still works without, just slower.
- **On a phone the background is found on the processor, and the picture is cut out after it.** ONNX Runtime's build for the graphics card takes up to 0.5 GB while a browser gets it ready, whichever of the two then does the work, and its build for the processor hardly any. So a device with a touch screen gets a worker of its own for this job, `worker-wasm.ts`; the other jobs keep `worker-webgpu.ts`, and only one of the two stands at a time. **An iPhone or iPad does every job in `worker-wasm.ts`**: a real iPhone SE 3 ended the page within seconds of one small upscale on its graphics card, with the worker ended or the card let go too, and did them all on the processor (450 × 300 to four times its size in 15 s instead of 5, 1 megapixel to twice its size in 2 minutes; 2026-12-27). A `preload` of this job with others counts as this job. The model is sent a copy of 512 × 512, all it ever sees. Only once it is done is the whole picture copied and cut out, a few rows at a time, and for a picture over 4 megapixels the model's worker goes first.
- **In the Android app the phone runs the models itself, not its web view**, which on a phone with 4 GB gives a page too little memory for any of them. The app calls `useModelsOf` before the first job, with the way to the phone's own ONNX Runtime (`models` of `@hubnx/phone`). Every job then runs in `worker-phone.ts`, which loads no WebAssembly: it has the page open and run the app's own model files there. Between the worker and the page the numbers move by transfer; between the page and the phone they are copied, as text. A job whose model isn't in the app fails with an error of its own. When the worker ends, every model it opened is closed, and one still opening is closed before the next is opened.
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
// For a phone app, before the first job: the models are inside the app; and the phone itself runs them.
export function useBundledModels(): void;
export function useModelsOf(models: () => Promise<PhoneModels>): void;

export function modelLicences(): readonly { model: string; licence: string; text: string; source: string }[];

export class PictureModelsError extends Error {
  // 'download-failed': something couldn't be fetched, so going online helps. 'failed': the job itself broke.
  // 'out-of-memory': the picture was too much, so a smaller one helps. 'no-room-for-model': the model was, whatever the picture.
  // 'cancelled': the job's own signal was aborted, or its selection was closed; never an AbortError of the browser's.
  code: 'download-failed' | 'failed' | 'out-of-memory' | 'no-room-for-model' | 'picture-too-small' | 'empty-mask' | 'cancelled';
}
```

## The models

| Job | Model | Download | Time on WASM, on a desktop computer |
|---|---|---|---|
| Remove the background | BiRefNet lite at 512 (MIT) | 98.5 MB | 5–9 s with threads |
| Select | SlimSAM-77 quantized (Apache-2.0) | 13.8 MB | encode 22 s once, then 0.35–0.5 s a click |
| Remove an object | MI-GAN pipeline v2 (MIT) | 28 MB | 3.6–4.3 s |
| Upscale | Real-ESRGAN general-x4v3 (BSD-3-Clause), served by us | 5 MB | 58 s for 16 tiles, on one thread of a busy computer |

### The background model runs by steps of our own

Two phones with 4 GB could not run the model as published. An iPhone SE ends a page at 1,536 MB, and ONNX Runtime took 2,131 MB for one picture, because the model's deformable convolutions sample 49 points around each of 128 × 128 places in one go. `packages/picture-models/graphs/make.py` puts the same steps together so that a few rows are done at a time. The browser runs those, `graphs/birefnet-lite-512.bin` (62 KB, inside the worker's script), with the weights of the model's own file, which is downloaded as before.

| ONNX Runtime 1.31.1 on one thread of a busy computer | As published | By our steps |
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
