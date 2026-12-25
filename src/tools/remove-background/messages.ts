import { modelsAreBundled, PictureModelsError, type Progress } from '@hubnx/picture-models';
import { MORE_ROOM, phone, pictureWord } from '../../core/phone';
import { SAVED_WHERE } from '../../core/save-file';

/** History step name committed when removing the background. */
export const STEP_NAME = 'Remove background';

/** Approximate one-time model download size shown before the first run. */
export const DOWNLOAD_SIZE_MB = 98;

/** Notice shown before the model has been downloaded once (docs/ui.md §8). */
export const FIRST_RUN_NOTICE = `Downloads ${DOWNLOAD_SIZE_MB} MB once, then works offline.`;

/** Zip filename used when downloading a batch of cut-outs. */
export const BATCH_ZIP_NAME = 'no-background.zip';

/** "19 of 20 pictures", and a sentence naming any that failed. */
function batchWords(done: number, leftOut: readonly string[]): [pictures: string, missing: string] {
  if (leftOut.length === 0) return [`${done} ${done === 1 ? 'picture' : 'pictures'}`, ''];
  const names =
    leftOut.length === 1 ? leftOut[0] : `${leftOut.slice(0, -1).join(', ')} and ${leftOut.at(-1)}`;
  const attempt = leftOut.length === 1 ? 'Try it' : 'Try each';
  return [`${done} of ${done + leftOut.length} pictures`, ` Left out ${names}. ${attempt} on its own to see why.`];
}

/** The line shown after a batch download, naming any pictures that are not in the zip. */
export function formatBatchStatus(done: number, leftOut: readonly string[]): string {
  const [pictures, missing] = batchWords(done, leftOut);
  return `Downloaded ${pictures} in ${BATCH_ZIP_NAME}.${missing}`;
}

/** The same in the phone app, which saves each picture by itself and can't always tell whether the person kept them. */
export function formatPhoneBatchStatus(done: number, leftOut: readonly string[], saved: boolean): string {
  const [pictures, missing] = batchWords(done, leftOut);
  return `${saved ? `Saved ${pictures}${SAVED_WHERE}` : `${pictures} done`}.${missing}`;
}

export interface BatchPosition {
  /** 1-based index of the picture currently being processed. */
  index: number;
  total: number;
}

export interface ErrorDescription {
  cause: string;
  fix: string;
  message: string;
}

/** Formats a byte count in decimal megabytes ("40 MB", "4.5 MB"). */
export function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const megabytes = bytes / 1_000_000;
  if (megabytes < 10) {
    return `${Math.round(megabytes * 10) / 10} MB`;
  }
  return `${Math.round(megabytes)} MB`;
}

/** Formats a model progress update for editor.setBusy(...) and the panel status line. */
export function formatProgress(progress: Progress, batch?: BatchPosition): string {
  let detail: string;
  if (progress.stage === 'downloading') {
    const loaded = progress.loadedBytes;
    const total = progress.totalBytes;
    if (typeof loaded === 'number' && typeof total === 'number' && total > 0) {
      detail = `Downloading the model, ${formatMegabytes(loaded)} of ${formatMegabytes(total)}`;
    } else if (typeof loaded === 'number' && loaded > 0) {
      detail = `Downloading the model, ${formatMegabytes(loaded)}`;
    } else {
      detail = 'Downloading the model…';
    }
  } else if (progress.stage === 'preparing') {
    detail = 'Preparing the model…';
  } else {
    detail = 'Removing background…';
  }

  if (batch && batch.total > 0) {
    return `Picture ${batch.index} of ${batch.total}: ${detail}`;
  }
  return detail;
}

/** The cut-outs are done, but their zip couldn't be made or downloaded, or the phone wouldn't save them. */
export class ZipError extends Error {
  constructor(cause: unknown) {
    super('remove_background.zip_failed', { cause });
    this.name = 'ZipError';
  }
}

export function isDownloadFailure(error: unknown): boolean {
  return error instanceof PictureModelsError && error.code === 'download-failed' && !modelsAreBundled();
}

/**
 * Maps a PictureModelsError (or unexpected failure) into its plain-language cause and fix (docs/ui.md §8).
 * `pictures` is how many the run was for: when none of several worked, one picture's error can't speak for all.
 */
export function describeError(error: unknown, pictures = 1): ErrorDescription {
  if (error instanceof ZipError) {
    return phone
      ? pair(`${pictures} ${pictures === 1 ? 'cut-out' : 'cut-outs'} couldn't be saved.`, 'Make room on this phone, then try again.')
      : pair("The cut-outs couldn't be saved as a zip file.", 'Choose fewer pictures and try again.');
  }

  // A missing download stops them all alike, and so does a model that finds no room: only they have the fix.
  const stopsAll = isDownloadFailure(error) || (error instanceof PictureModelsError && error.code === 'no-room-for-model');
  if (pictures > 1 && !stopsAll) {
    return pair(`None of the ${pictures} pictures worked.`, 'Try one on its own to see why.');
  }

  if (error instanceof PictureModelsError) {
    switch (error.code) {
      case 'download-failed':
        if (!isDownloadFailure(error)) break;
        return pair(
          `Removing a background needs one download first (${DOWNLOAD_SIZE_MB} MB).`,
          'Connect to the internet and try again.',
        );
      case 'out-of-memory':
        return pair(
          `This picture is too large for this ${pictureWord('browser')}'s memory.`,
          'Make it smaller, then try again.',
        );
      case 'no-room-for-model':
        return pair(`This ${pictureWord('browser')} has too little memory left to remove the background.`, MORE_ROOM);
      case 'picture-too-small':
        return pair(
          'This picture is too small to find a subject.',
          'Open a larger picture and try again.',
        );
      case 'empty-mask':
        return pair(
          'No subject was found in this picture.',
          'Try a picture with a clearer subject and background.',
        );
    }
  }

  return pair(
    'Could not remove the background.',
    'Try again, or open a different picture.',
  );
}

function pair(cause: string, fix: string): ErrorDescription {
  return { cause, fix, message: `${cause} ${fix}` };
}
