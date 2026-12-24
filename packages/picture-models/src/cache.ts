// Model file downloads through the Cache API ('picture-models-v1') with streaming progress and AbortSignal cancelling.

import { isOutOfMemoryError, PictureModelsError } from './types';

export const MODEL_CACHE_NAME = 'picture-models-v1';

export interface CacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
}

export interface DownloadOptions {
  signal?: AbortSignal;
  onProgress?: (loadedBytes: number, totalBytes: number | undefined) => void;
  expectedBytes?: number;
  cache?: CacheLike | null;
  fetchImpl?: typeof fetch;
}

export interface DownloadResult {
  bytes: Uint8Array;
  fromCache: boolean;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new PictureModelsError('cancelled', 'picture-models.download-cancelled: model download was cancelled');
  }
}

async function openModelCache(): Promise<CacheLike | null> {
  try {
    if (typeof globalThis.caches === 'undefined') return null;
    return await globalThis.caches.open(MODEL_CACHE_NAME);
  } catch {
    return null;
  }
}

function parseContentLength(response: Response, fallback?: number): number | undefined {
  const header = response.headers.get('content-length');
  if (header) {
    const parsed = Number.parseInt(header, 10);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return fallback && fallback > 0 ? fallback : undefined;
}

function isHtmlContentType(response: Response): boolean {
  return /\btext\/html\b/i.test(response.headers.get('content-type') ?? '');
}

function looksLikeOnnx(bytes: Uint8Array): boolean {
  // ONNX ModelProto starts with field 1 (ir_version, protobuf varint tag 0x08) and a positive varint IR version.
  return bytes.byteLength >= 2 && bytes[0] === 0x08 && (bytes[1] ?? 0) >= 1 && (bytes[1] ?? 0) < 0x80;
}

function looksLikeHtml(bytes: Uint8Array): boolean {
  const sample = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart().toLowerCase();
  return sample.startsWith('<!doctype html') || sample.startsWith('<html');
}

function validateModelBytes(url: string, bytes: Uint8Array, expectedBytes?: number): string | null {
  if (bytes.byteLength === 0) return `empty response from ${url}`;
  if (expectedBytes !== undefined && bytes.byteLength !== expectedBytes) {
    return `expected ${expectedBytes} bytes from ${url}, got ${bytes.byteLength}`;
  }
  const pathname = (url.split(/[?#]/, 1)[0] ?? url).toLowerCase();
  if (pathname.endsWith('.data')) {
    if (looksLikeHtml(bytes)) return `HTML payload returned for data file ${url}`;
    return null;
  }
  if (!looksLikeOnnx(bytes)) return `response from ${url} is not a valid ONNX model`;
  return null;
}

/** Downloads a model file through the Cache API, reporting streaming byte progress and cancelling on AbortSignal. */
export async function downloadCachedFile(url: string, options: DownloadOptions = {}): Promise<DownloadResult> {
  const { signal, onProgress, expectedBytes } = options;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  throwIfAborted(signal);

  const cache = options.cache === undefined ? await openModelCache() : options.cache;
  if (cache) {
    try {
      const cached = await cache.match(url);
      if (cached && cached.ok && !isHtmlContentType(cached)) {
        const buffer = await cached.arrayBuffer();
        throwIfAborted(signal);
        const cachedBytes = new Uint8Array(buffer);
        if (validateModelBytes(url, cachedBytes, expectedBytes) === null) {
          return { bytes: cachedBytes, fromCache: true };
        }
      }
    } catch (error) {
      throwIfAborted(signal);
      console.warn('picture-models.cache-read-failed', { url, error });
    }
  }

  let response: Response;
  try {
    response = await fetchImpl(url, { signal });
  } catch (error) {
    if (signal?.aborted) {
      throw new PictureModelsError('cancelled', 'picture-models.download-cancelled: model download was cancelled', {
        cause: error,
      });
    }
    throw new PictureModelsError(
      'download-failed',
      `picture-models.download-failed: could not fetch ${url}`,
      { cause: error },
    );
  }

  if (!response.ok) {
    throw new PictureModelsError(
      'download-failed',
      `picture-models.download-failed: HTTP ${response.status} fetching ${url}`,
    );
  }

  if (isHtmlContentType(response)) {
    throw new PictureModelsError(
      'download-failed',
      `picture-models.download-failed: unexpected HTML Content-Type fetching ${url}`,
    );
  }

  const totalBytes = parseContentLength(response, expectedBytes);
  onProgress?.(0, totalBytes);

  let bytes: Uint8Array<ArrayBuffer>;
  if (response.body) {
    const reader = response.body.getReader();
    const onAbort = () => {
      void reader.cancel().catch(() => {});
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      // One piece of the file's size from the start: chunks and then a copy of them would take a model's 98 MB twice.
      let arrived = new Uint8Array(expectedBytes ?? 0);
      let loadedBytes = 0;
      for (;;) {
        throwIfAborted(signal);
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          const end = loadedBytes + value.byteLength;
          if (end > arrived.byteLength) {
            if (expectedBytes !== undefined) {
              throw new PictureModelsError(
                'download-failed',
                `picture-models.download-failed: expected ${expectedBytes} bytes from ${url}, got ${end} or more`,
              );
            }
            const larger = new Uint8Array(Math.max(end, 2 * arrived.byteLength));
            larger.set(arrived);
            arrived = larger;
          }
          arrived.set(value, loadedBytes);
          loadedBytes = end;
          onProgress?.(loadedBytes, totalBytes);
        }
      }
      throwIfAborted(signal);
      bytes = arrived.subarray(0, loadedBytes);
    } catch (error) {
      onAbort(); // what is left of the file has no use
      if (signal?.aborted) {
        throw new PictureModelsError('cancelled', 'picture-models.download-cancelled: model download was cancelled', {
          cause: error,
        });
      }
      if (error instanceof PictureModelsError || isOutOfMemoryError(error)) throw error;
      throw new PictureModelsError(
        'download-failed',
        `picture-models.download-failed: stream interrupted while reading ${url}`,
        { cause: error },
      );
    } finally {
      signal?.removeEventListener('abort', onAbort);
      reader.releaseLock();
    }
  } else {
    try {
      const buffer = await response.arrayBuffer();
      throwIfAborted(signal);
      bytes = new Uint8Array(buffer);
      onProgress?.(bytes.byteLength, totalBytes ?? bytes.byteLength);
    } catch (error) {
      if (signal?.aborted) {
        throw new PictureModelsError('cancelled', 'picture-models.download-cancelled: model download was cancelled', {
          cause: error,
        });
      }
      throw new PictureModelsError(
        'download-failed',
        `picture-models.download-failed: failed reading body for ${url}`,
        { cause: error },
      );
    }
  }

  const validationError = validateModelBytes(url, bytes, expectedBytes);
  if (validationError !== null) {
    throw new PictureModelsError('download-failed', `picture-models.download-failed: ${validationError}`);
  }

  if (cache) {
    try {
      await cache.put(
        url,
        new Response(bytes, {
          status: 200,
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(bytes.byteLength),
          },
        }),
      );
    } catch (error) {
      // Cache quota or storage errors should not fail an already-downloaded model.
      console.warn('picture-models.cache-write-failed', { url, error });
    }
  }

  return { bytes, fromCache: false };
}

export interface MultiFileDownloadItem {
  readonly url: string;
  readonly expectedBytes?: number;
}

/**
 * Downloads all files for a job sequentially through the Cache API, reporting combined monotonic progress
 * across files that actually needed a network fetch.
 */
export async function downloadJobFiles(
  files: readonly MultiFileDownloadItem[],
  options: Omit<DownloadOptions, 'expectedBytes'> = {},
): Promise<Uint8Array[]> {
  const { signal, onProgress, cache, fetchImpl } = options;
  const resolvedCache = cache === undefined ? await openModelCache() : cache;

  // Compute combined total bytes across files so progress is smooth across multi-file jobs (SlimSAM, Real-ESRGAN).
  const fileTotals = files.map((file) => file.expectedBytes ?? 0);
  let completedBytes = 0;
  let skippedCachedAfterDownload = false;
  const results: Uint8Array[] = [];

  for (let index = 0; index < files.length; index++) {
    const file = files[index]!;
    const result = await downloadCachedFile(file.url, {
      signal,
      expectedBytes: file.expectedBytes,
      cache: resolvedCache,
      fetchImpl,
      onProgress: (loadedBytes, fileTotal) => {
        if (fileTotal !== undefined) fileTotals[index] = fileTotal;
        const combinedTotal = fileTotals.reduce((sum, size) => sum + size, 0);
        onProgress?.(completedBytes + loadedBytes, combinedTotal > 0 ? combinedTotal : undefined);
      },
    });
    results.push(result.bytes);
    if (!result.fromCache) {
      fileTotals[index] = result.bytes.byteLength;
      completedBytes += result.bytes.byteLength;
      skippedCachedAfterDownload = false;
    } else {
      fileTotals[index] = 0;
      if (completedBytes > 0) skippedCachedAfterDownload = true;
    }
  }

  if (skippedCachedAfterDownload) {
    onProgress?.(completedBytes, completedBytes);
  }

  return results;
}
