import {
  removeBackground,
  type Mask,
  type Progress,
} from '@hubnx/picture-models';
import { remember } from '../../core/lost';
import { phone } from '../../core/phone';
import type { Editor } from '../../core/types';
import { exportPicture } from '../../export/export';
import {
  formatProgress,
  isDownloadFailure,
  STEP_NAME,
  ZipError,
  type BatchPosition,
} from './messages';
import { hasModelDownloaded, markModelDownloaded, setCurrentMask } from './state';
import { createZipWriter, uniqueZipEntryName } from './zip';

export const BUSY_DELAY_MS = 300;

let nextRunId = 0;
const busyStateByEditor = new WeakMap<
  Editor,
  { latestRun: number; ownerRun: number | null; message: string | null }
>();
const committingEditors = new WeakSet<Editor>();

/** True while runRemoveBackground is committing its own cut-out to the editor. */
export function isCommittingRemoveBackground(editor: Editor): boolean {
  return committingEditors.has(editor);
}

function startBusyRun(
  editor: Editor,
  initialText: string,
  options: { signal?: AbortSignal; onBusy?: () => void; isActive?: () => boolean },
) {
  const runId = ++nextRunId;
  const state = busyStateByEditor.get(editor) ?? {
    latestRun: runId,
    ownerRun: null,
    message: null,
  };
  state.latestRun = runId;
  busyStateByEditor.set(editor, state);

  let text = initialText;
  let shown = false;
  let done = false;
  const canWrite = () =>
    !done && state.latestRun === runId && (options.isActive?.() ?? true);
  const writeBusy = () => {
    if (!canWrite()) return;
    state.ownerRun = runId;
    state.message = text;
    editor.setBusy(text);
  };

  const timer = setTimeout(() => {
    if (!canWrite()) return;
    shown = true;
    options.onBusy?.();
    writeBusy();
  }, BUSY_DELAY_MS);

  const finish = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    if (state.ownerRun === runId) {
      const owned = state.message;
      state.ownerRun = null;
      state.message = null;
      if (owned !== null && editor.busy() === owned) editor.setBusy(null);
    }
  };
  // Cancelled, the line goes at once: a decode or a PNG under way can't be stopped and may take seconds.
  options.signal?.addEventListener('abort', finish, { once: true });

  return {
    update(nextText: string) {
      text = nextText;
      if (shown) writeBusy();
    },
    finish,
  };
}

/** The model has arrived once it is prepared or run, whatever then becomes of the picture. */
function noteArrival(progress: Progress): void {
  if (progress.stage !== 'downloading') markModelDownloaded();
}

export interface SingleRunOptions {
  signal?: AbortSignal;
  onProgress?: (text: string, progress?: Progress) => void;
  /** Called from the 300 ms busy timer right before the run updates editor.setBusy. */
  onBusy?: () => void;
}

export interface SingleRunResult {
  mask: Mask;
  cutout: ImageBitmap;
}

/**
 * Runs background removal on the editor's current picture, keeps the returned mask for the edge brush
 * and commits the cut-out as "Remove background". Returns null if cancelled.
 */
export async function runRemoveBackground(
  editor: Editor,
  options: SingleRunOptions = {},
): Promise<SingleRunResult | null> {
  const picture = editor.picture();
  if (!picture) {
    throw new Error('remove_background.no_picture: open a picture first');
  }

  const { signal, onProgress } = options;
  if (signal?.aborted) {
    return null;
  }

  const sourceBitmap = picture.bitmap;
  const busy = startBusyRun(editor, 'Removing background…', {
    signal,
    onBusy: options.onBusy,
    isActive: () => editor.picture()?.bitmap === sourceBitmap,
  });
  try {
    onProgress?.('Removing background…');
    const result = await removeBackground(sourceBitmap, {
      signal,
      onProgress: (progress) => {
        noteArrival(progress);
        if (signal?.aborted || editor.picture()?.bitmap !== sourceBitmap) return;
        const text = formatProgress(progress);
        busy.update(text);
        onProgress?.(text, progress);
      },
    });

    // Guard against cancelling or opening a different picture while the model ran.
    if (signal?.aborted || editor.picture()?.bitmap !== sourceBitmap) {
      result.cutout.close();
      return null;
    }

    // Stored first, so listeners never hear "no mask" between one cut-out and the next.
    setCurrentMask(result.mask, editor, result.cutout);
    committingEditors.add(editor);
    try {
      editor.commit(STEP_NAME, result.cutout);
    } finally {
      committingEditors.delete(editor);
    }
    return result;
  } catch (error) {
    if (signal?.aborted || editor.picture()?.bitmap !== sourceBitmap) {
      return null;
    }
    console.error('remove_background.single_failed', error);
    throw error;
  } finally {
    busy.finish();
  }
}

export interface BatchRunOptions {
  signal?: AbortSignal;
  onProgress?: (text: string, batch: BatchPosition, progress?: Progress) => void;
  /** Called from the 300 ms busy timer right before the batch updates editor.setBusy. */
  onBusy?: () => void;
  /** Override for decoding a File into an ImageBitmap (defaults to createImageBitmap). */
  decodeFile?: (file: File) => Promise<ImageBitmap>;
  /** Override for encoding a cut-out ImageBitmap to PNG bytes (defaults to exportPicture). */
  encodePng?: (bitmap: ImageBitmap) => Promise<Blob>;
}

export interface BatchRunResult {
  zipBlob: Blob;
  /** In the phone app the cut-outs that may not be saved yet, and an empty zip: it saves each one by itself. */
  pictures: File[];
  fileNames: string[];
  /** Names of the pictures that failed and are not in the zip. */
  leftOut: string[];
}

/**
 * Runs background removal across multiple files one after another and packs every PNG
 * as `<name>-no-background.png` into a single zip Blob. Returns null if empty or cancelled.
 */
export async function runBatchRemoveBackground(
  files: readonly File[],
  editor: Editor,
  options: BatchRunOptions = {},
): Promise<BatchRunResult | null> {
  if (files.length === 0) {
    return null;
  }

  const {
    signal,
    onProgress,
    decodeFile = (file: File) => createImageBitmap(file),
    encodePng = (bitmap: ImageBitmap) => exportPicture(bitmap, { format: 'png' }),
  } = options;

  if (signal?.aborted) {
    return null;
  }

  const total = files.length;
  const zipWriter = createZipWriter();
  const pictures: File[] = [];
  const fileNames: string[] = [];
  const leftOut: string[] = [];
  let failure: unknown;
  const usedNames = new Set<string>();
  const busy = startBusyRun(
    editor,
    `Picture 1 of ${total}: Removing background…`,
    { signal, onBusy: options.onBusy },
  );

  try {
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) {
        return null;
      }

      const file = files[i]!;
      const position: BatchPosition = { index: i + 1, total };
      const startText = `Picture ${position.index} of ${position.total}: Removing background…`;
      busy.update(startText);
      onProgress?.(startText, position);

      try {
        const sourceBitmap = await decodeFile(file);
        remember(sourceBitmap);
        try {
          if (signal?.aborted) {
            return null;
          }

          const result = await removeBackground(sourceBitmap, {
            signal,
            onProgress: (progress) => {
              noteArrival(progress);
              if (signal?.aborted) return;
              const text = formatProgress(progress, position);
              busy.update(text);
              onProgress?.(text, position, progress);
            },
          });

          try {
            if (signal?.aborted) {
              return null;
            }

            remember(result.cutout, sourceBitmap); // so that none is saved empty (exportPicture)
            const pngBlob = await encodePng(result.cutout);
            if (signal?.aborted) {
              return null;
            }

            const bytes = phone ? null : new Uint8Array(await pngBlob.arrayBuffer());
            const entryName = uniqueZipEntryName(file.name, usedNames);
            if (bytes) zipWriter.add(entryName, bytes);
            else pictures.push(new File([pngBlob], entryName, { type: 'image/png' }));
            fileNames.push(entryName);
          } finally {
            result.cutout.close();
          }
        } finally {
          sourceBitmap.close();
        }
      } catch (error) {
        // Only the person cancels: a browser's own AbortError is a picture that failed.
        if (signal?.aborted) {
          return null;
        }
        // The zip broke, or the model never arrived: every other picture would fail the same way.
        if (error instanceof ZipError || (!hasModelDownloaded() && isDownloadFailure(error))) throw error;
        console.error('remove_background.picture_failed', file.name, error);
        leftOut.push(file.name);
        // Going online fixes a failed download, so what is wrong with a later picture doesn't hide it.
        if (!isDownloadFailure(failure)) failure = error;
      }
    }

    if (signal?.aborted) {
      return null;
    }

    if (fileNames.length === 0) {
      throw failure;
    }

    return { zipBlob: zipWriter.finish(), pictures, fileNames, leftOut };
  } catch (error) {
    if (signal?.aborted) {
      return null;
    }
    console.error('remove_background.batch_failed', error);
    throw error;
  } finally {
    busy.finish();
  }
}
