import { phone } from './phone';

/** Where the phone app's pictures went, for it to say: Android shows nothing of it, and on an iPhone the person chose the place. */
export const SAVED_WHERE = phone === 'android' ? ' to Downloads' : '';

/** Saves a file: a browser downloads it, the phone app asks the phone. False when it may not be saved: they closed the phone's sheet. */
export async function saveFile(blob: Blob, name: string): Promise<boolean> {
  if (phone) return savePictures([new File([blob], name, { type: blob.type })]);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  try {
    document.body.append(link);
    link.click();
    return true;
  } finally {
    link.remove();
    // Keep the blob URL alive briefly so the browser finishes starting the download.
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}

/**
 * Saves pictures in the phone app, each by itself: a zip, which a browser gets of several, is awkward on a phone. One known to be
 * saved leaves the list at once, so whatever happens then, the list holds those that may not be. True once none is left.
 */
export async function savePictures(pictures: File[], signal?: AbortSignal): Promise<boolean> {
  const { save, share } = await import('@hubnx/phone');
  if (phone === 'android' || pictures.length < 2) {
    while (pictures.length && !signal?.aborted && await save(pictures[0]!)) pictures.shift();
    if (pictures.length < 2 || signal?.aborted) return !pictures.length;
  }
  // One sheet for them all: an iPhone's, or an Android's before 10, over the one that save() opened there for the first.
  // Neither says what became of them.
  await share({ files: pictures });
  return false;
}
