import { describe, expect, it, vi } from 'vitest';
import { downloadCachedFile, downloadJobFiles, MODEL_CACHE_NAME, type CacheLike } from './cache';
import { PictureModelsError } from './types';

function fakeCache(): CacheLike & { entries: Map<string, Uint8Array> } {
  const entries = new Map<string, Uint8Array>();
  return {
    entries,
    async match(url: string) {
      const bytes = entries.get(url);
      if (!bytes) return undefined;
      return new Response(new Uint8Array(bytes), { status: 200 });
    },
    async put(url: string, response: Response) {
      entries.set(url, new Uint8Array(await response.arrayBuffer()));
    },
  };
}

function streamingResponse(
  chunks: Uint8Array[],
  contentLength?: number,
  contentType = 'application/octet-stream',
): Response {
  let index = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const next = chunks[index++];
      if (next) controller.enqueue(next);
      else controller.close();
    },
  });
  const headers = new Headers({ 'content-type': contentType });
  if (contentLength !== undefined) headers.set('content-length', String(contentLength));
  return new Response(stream, { status: 200, headers });
}

describe('Cache API model downloads', () => {
  it('uses the picture-models-v1 cache name', () => {
    expect(MODEL_CACHE_NAME).toBe('picture-models-v1');
  });

  it('streams chunks with progress and stores the result in cache on a miss', async () => {
    const cache = fakeCache();
    const fetchImpl = vi.fn(async () =>
      streamingResponse([new Uint8Array([0x08, 0x08, 0x12]), new Uint8Array([0x04, 0x05])], 5),
    );
    const updates: Array<[number, number | undefined]> = [];

    const first = await downloadCachedFile('https://example.test/model.onnx', {
      cache,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      onProgress: (loaded, total) => updates.push([loaded, total]),
    });

    expect(first.fromCache).toBe(false);
    expect(Array.from(first.bytes)).toEqual([0x08, 0x08, 0x12, 0x04, 0x05]);
    expect(updates).toEqual([
      [0, 5],
      [3, 5],
      [5, 5],
    ]);
    expect(cache.entries.has('https://example.test/model.onnx')).toBe(true);

    // Second call hits cache with zero fetch calls.
    const second = await downloadCachedFile('https://example.test/model.onnx', {
      cache,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(second.fromCache).toBe(true);
    expect(Array.from(second.bytes)).toEqual([0x08, 0x08, 0x12, 0x04, 0x05]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('cancels before fetch and mid-stream without caching partial data', async () => {
    const cache = fakeCache();
    const alreadyAborted = new AbortController();
    alreadyAborted.abort();
    const fetchImpl = vi.fn();

    await expect(
      downloadCachedFile('https://example.test/a.onnx', {
        cache,
        signal: alreadyAborted.signal,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(fetchImpl).not.toHaveBeenCalled();

    const midStream = new AbortController();
    const streamFetch = vi.fn(async () =>
      streamingResponse([new Uint8Array([0x08, 0x07]), new Uint8Array([0x03, 0x04])], 4),
    );

    await expect(
      downloadCachedFile('https://example.test/b.onnx', {
        cache,
        signal: midStream.signal,
        fetchImpl: streamFetch as unknown as typeof fetch,
        onProgress: (loaded) => {
          if (loaded > 0) midStream.abort();
        },
      }),
    ).rejects.toMatchObject({ code: 'cancelled' });
    expect(cache.entries.has('https://example.test/b.onnx')).toBe(false);
  });

  it('takes only its own signal for a cancel: any other AbortError is a download that failed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const aborted = () => { throw new DOMException('Fetch is aborted', 'AbortError'); };
    const fetchOnce = (response: () => Response) => vi.fn(async () => response()) as unknown as typeof fetch;
    const download = (fetchImpl: typeof fetch, cache: CacheLike | null = null, signal?: AbortSignal) =>
      downloadCachedFile('https://example.test/c.onnx', { cache, fetchImpl, signal });

    for (const failing of [
      aborted,
      () => new Response(new ReadableStream({ pull: aborted })),
      () => Object.assign(new Response(null), { arrayBuffer: async () => aborted() }),
    ]) {
      await expect(download(fetchOnce(failing))).rejects.toMatchObject({ code: 'download-failed' });
    }

    // A cache that can't be read only means that the file is fetched again, unless the job was cancelled meanwhile.
    const model = () => streamingResponse([new Uint8Array([0x08, 0x08, 0x12])]);
    const unreadable = { match: async () => aborted(), put: async () => {} };
    expect((await download(fetchOnce(model), unreadable)).fromCache).toBe(false);
    const stop = new AbortController();
    const cancelling = { match: async () => { stop.abort(); return aborted(); }, put: async () => {} };
    const unused = fetchOnce(model);
    await expect(download(unused, cancelling, stop.signal)).rejects.toMatchObject({ code: 'cancelled' });
    expect(unused).not.toHaveBeenCalled();
  });

  it('throws PictureModelsError download-failed on HTTP errors', async () => {
    const cache = fakeCache();
    const fetchImpl = vi.fn(async () => new Response('not found', { status: 404 }));

    const error = await downloadCachedFile('https://example.test/missing.onnx', {
      cache,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    }).catch((err: unknown) => err);

    expect(error).toBeInstanceOf(PictureModelsError);
    expect((error as PictureModelsError).code).toBe('download-failed');
  });

  it('rejects HTML fallbacks, size mismatches, and non-ONNX payloads without caching them', async () => {
    const cache = fakeCache();

    // Vite SPA HTML fallback for a missing self-hosted model
    const htmlFetch = vi.fn(
      async () =>
        new Response('<!doctype html><html><body>Photo</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
    );
    await expect(
      downloadCachedFile('/models/real-esrgan-general-x4v3-v0.67.0/model.onnx', {
        cache,
        fetchImpl: htmlFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'download-failed' });
    expect(cache.entries.size).toBe(0);

    // Wrong byte size when expectedBytes is set
    const shortFetch = vi.fn(async () => streamingResponse([new Uint8Array([0x08, 0x08, 0x12])], 3));
    await expect(
      downloadCachedFile('https://example.test/wrong-size.onnx', {
        cache,
        expectedBytes: 5,
        fetchImpl: shortFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'download-failed' });
    await expect(
      downloadCachedFile('https://example.test/wrong-size.onnx', {
        cache,
        expectedBytes: 2,
        fetchImpl: vi.fn(async () => streamingResponse([new Uint8Array([0x08, 0x08]), new Uint8Array([0x12])])) as unknown as typeof fetch,
      }),
    ).rejects.toThrow('expected 2 bytes from https://example.test/wrong-size.onnx, got 3');
    // One that never ends is given up as soon as it is too long.
    const cancel = vi.fn();
    const endless = new ReadableStream({ pull: (controller) => controller.enqueue(new Uint8Array([0x08, 0x08])), cancel });
    await expect(
      downloadCachedFile('https://example.test/wrong-size.onnx', {
        cache,
        expectedBytes: 5,
        fetchImpl: vi.fn(async () => new Response(endless)) as unknown as typeof fetch,
      }),
    ).rejects.toThrow('expected 5 bytes from https://example.test/wrong-size.onnx, got 6 or more');
    expect(cancel).toHaveBeenCalledOnce();
    expect(cache.entries.has('https://example.test/wrong-size.onnx')).toBe(false);

    // Non-ONNX bytes served as application/octet-stream
    const bogusOnnxFetch = vi.fn(async () => streamingResponse([new Uint8Array([0x3c, 0x21, 0x44, 0x4f])], 4));
    await expect(
      downloadCachedFile('https://example.test/not-onnx.onnx', {
        cache,
        fetchImpl: bogusOnnxFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'download-failed' });
    expect(cache.entries.has('https://example.test/not-onnx.onnx')).toBe(false);

    // HTML disguised as a .data file with application/octet-stream
    const htmlDataFetch = vi.fn(
      async () =>
        new Response('  <!DOCTYPE html><html></html>', {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
    );
    await expect(
      downloadCachedFile('/models/real-esrgan-general-x4v3-v0.67.0/model.data', {
        cache,
        fetchImpl: htmlDataFetch as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ code: 'download-failed' });
    expect(cache.entries.size).toBe(0);

    // Valid binary .data file with matching expectedBytes is accepted and cached
    const validDataFetch = vi.fn(async () => streamingResponse([new Uint8Array([0x00, 0x00, 0x80, 0x3f])], 4));
    const dataResult = await downloadCachedFile('/models/real-esrgan-general-x4v3-v0.67.0/model.data', {
      cache,
      expectedBytes: 4,
      fetchImpl: validDataFetch as unknown as typeof fetch,
    });
    expect(Array.from(dataResult.bytes)).toEqual([0x00, 0x00, 0x80, 0x3f]);
    expect(cache.entries.has('/models/real-esrgan-general-x4v3-v0.67.0/model.data')).toBe(true);
  });

  it('reports monotonic combined progress across multi-file jobs', async () => {
    const cache = fakeCache();
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('encoder.onnx')) {
        return streamingResponse([new Uint8Array([0x08, 0x08, 0x12])], 3);
      }
      return streamingResponse([new Uint8Array([0x08, 0x09])], 2);
    });
    const updates: Array<[number, number | undefined]> = [];

    const files = await downloadJobFiles(
      [
        { url: 'https://example.test/encoder.onnx', expectedBytes: 3 },
        { url: 'https://example.test/decoder.onnx', expectedBytes: 2 },
      ],
      {
        cache,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        onProgress: (loaded, total) => updates.push([loaded, total]),
      },
    );

    expect(files.map((item) => Array.from(item))).toEqual([
      [0x08, 0x08, 0x12],
      [0x08, 0x09],
    ]);
    expect(updates).toEqual([
      [0, 5],
      [3, 5],
      [3, 5],
      [5, 5],
    ]);
  });

  it('emits a final 100% progress event when a trailing cached file is skipped', async () => {
    const cache = fakeCache();
    cache.entries.set('https://example.test/decoder.onnx', new Uint8Array([0x08, 0x09]));
    const fetchImpl = vi.fn(async () => streamingResponse([new Uint8Array([0x08, 0x08, 0x12])], 3));
    const updates: Array<[number, number | undefined]> = [];

    await downloadJobFiles(
      [
        { url: 'https://example.test/encoder.onnx', expectedBytes: 3 },
        { url: 'https://example.test/decoder.onnx', expectedBytes: 2 },
      ],
      {
        cache,
        fetchImpl: fetchImpl as unknown as typeof fetch,
        onProgress: (loaded, total) => updates.push([loaded, total]),
      },
    );

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(updates).toEqual([
      [0, 5],
      [3, 5],
      [3, 3],
    ]);
  });
});
