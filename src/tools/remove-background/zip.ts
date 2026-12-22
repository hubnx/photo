// Wraps fflate in one module so replacing the zip library touches only this file.
import { Zip, ZipPassThrough } from 'fflate';
import { downloadName } from '../../export/export';
import { ZipError } from './messages';

/** Both throw a ZipError, whatever went wrong: it is the zip's failure, not a picture's. */
export interface ZipWriter {
  add(name: string, bytes: Uint8Array): void;
  finish(): Blob;
}

/** Two names with one key unzip to one file: macOS and Windows ignore letter case, macOS also how an accent is stored. */
const fileKey = (name: string): string => name.normalize('NFC').toLowerCase();

/**
 * Names a batch cut-out PNG with downloadName and appends -2, -3, … when already used in the zip.
 */
export function uniqueZipEntryName(pictureName: string, used: Set<string>): string {
  const baseName = downloadName(pictureName, 'png', 'no-background');
  const stem = baseName.slice(0, -'.png'.length);
  let next = baseName;
  for (let counter = 2; used.has(fileKey(next)); counter++) {
    next = `${stem}-${counter}.png`;
  }
  used.add(fileKey(next));
  return next;
}

/** Streams PNG entries into one ZIP archive without re-compressing or buffering the archive twice. */
export function createZipWriter(): ZipWriter {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let streamError: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) {
      streamError = err;
      return;
    }
    if (chunk.byteLength > 0) chunks.push(chunk);
  });

  const attempt = <T>(work: () => T): T => {
    try {
      const done = work();
      if (streamError) throw streamError;
      return done;
    } catch (error) {
      throw new ZipError(error);
    }
  };

  return {
    add: (name, bytes) =>
      attempt(() => {
        // ZipPassThrough stores PNG bytes directly since PNGs are already DEFLATE-compressed.
        const entry = new ZipPassThrough(name);
        zip.add(entry);
        entry.push(bytes, true);
      }),
    finish: () =>
      attempt(() => {
        zip.end();
        return new Blob(chunks, { type: 'application/zip' });
      }),
  };
}
