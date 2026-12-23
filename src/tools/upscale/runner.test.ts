import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobOptions } from '@hubnx/picture-models';
import { createEditor } from '../../core/editor';

vi.mock('@hubnx/picture-models', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@hubnx/picture-models')>();
  return {
    ...actual,
    upscale: vi.fn(),
  };
});

import { PictureModelsError, upscale } from '@hubnx/picture-models';
import { createUpscaleSession } from './runner';

const mockedUpscale = vi.mocked(upscale);

interface FakeBitmap extends ImageBitmap {
  id: number;
  closed: boolean;
}

function makeBitmap(id: number, width: number, height: number): FakeBitmap {
  const fake = {
    id,
    width,
    height,
    closed: false,
    close() {
      fake.closed = true;
    },
  };
  return fake as unknown as FakeBitmap;
}

describe('upscale session runner', () => {
  beforeEach(() => {
    mockedUpscale.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs upscale 2×, reports progress through editor.setBusy, and commits "Upscale 2×"', async () => {
    const editor = createEditor();
    const original = makeBitmap(1, 2000, 1500);
    const resultBitmap = makeBitmap(2, 4000, 3000);
    editor.open({ bitmap: original, name: 'lake.jpg' });

    const events: Array<{ bitmap: ImageBitmap | null; busy: string | null }> = [];
    editor.onChange(() => events.push({ bitmap: editor.picture()?.bitmap ?? null, busy: editor.busy() }));

    mockedUpscale.mockImplementation(async (_picture, scale, options?: JobOptions) => {
      expect(scale).toEqual({ factor: 2 });
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      options?.onProgress?.({
        job: 'upscale',
        stage: 'downloading',
        loadedBytes: 2_500_000,
        totalBytes: 5_000_000,
      });
      options?.onProgress?.({ job: 'upscale', stage: 'preparing' });
      options?.onProgress?.({ job: 'upscale', stage: 'running' });
      return { upscaled: resultBitmap };
    });

    const session = createUpscaleSession(editor);
    const outcome = await session.run(2);

    const busyHistory = events.map((event) => event.busy);
    expect(outcome).toEqual({ status: 'committed', bitmap: resultBitmap });
    expect(editor.undoName()).toBe('Upscale 2×');
    expect(editor.picture()?.bitmap).toBe(resultBitmap);
    expect(editor.busy()).toBeNull();
    expect(session.state().hasDownloaded).toBe(true);
    expect(session.state().completedBitmap).toBe(resultBitmap);
    expect(busyHistory).toContain('Upscaling 2×…');
    expect(busyHistory).toContain('Downloading the model, 2.5 MB of 5 MB');
    expect(busyHistory).toContain('Preparing upscaler…');
    // Commit happens before clearing the busy line, so busy is still set when the new bitmap arrives.
    expect(events.at(-2)).toEqual({ bitmap: resultBitmap, busy: 'Upscaling 2×…' });
    expect(events.at(-1)).toEqual({ bitmap: resultBitmap, busy: null });

    // Undoing returns to the original picture and clears completedBitmap so Upscale can be primary again.
    editor.undo();
    expect(editor.picture()?.bitmap).toBe(original);
    expect(session.state().completedBitmap).toBeNull();

    session.dispose();
  });

  it('commits "Upscale 4×" when 4× is chosen', async () => {
    const editor = createEditor();
    const original = makeBitmap(1, 1000, 750);
    const resultBitmap = makeBitmap(2, 4000, 3000);
    editor.open({ bitmap: original, name: 'portrait.png' });

    mockedUpscale.mockImplementation(async (_picture, scale) => {
      expect(scale).toEqual({ factor: 4 });
      return { upscaled: resultBitmap };
    });

    const session = createUpscaleSession(editor);
    const outcome = await session.run(4);

    expect(outcome).toEqual({ status: 'committed', bitmap: resultBitmap });
    expect(editor.undoName()).toBe('Upscale 4×');
    expect(editor.picture()?.bitmap).toBe(resultBitmap);
    session.dispose();
  });

  it('cancels an in-flight upscale via AbortSignal, clears busy, and does not commit or error', async () => {
    const editor = createEditor();
    const original = makeBitmap(1, 1000, 1000);
    editor.open({ bitmap: original, name: 'street.jpg' });

    let capturedSignal: AbortSignal | undefined;
    mockedUpscale.mockImplementation(
      (_picture, _scale, options?: JobOptions) =>
        new Promise((_resolve, reject) => {
          capturedSignal = options?.signal;
          options?.signal?.addEventListener('abort', () => {
            reject(new PictureModelsError('cancelled', 'cancelled by user'));
          });
        }),
    );

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = createUpscaleSession(editor);
    const runPromise = session.run(2);

    expect(session.state().running).toBe(true);
    expect(editor.busy()).toBe('Upscaling 2×…');

    session.cancel();

    const outcome = await runPromise;
    expect(capturedSignal?.aborted).toBe(true);
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(session.state().running).toBe(false);
    expect(session.state().error).toBeNull();
    expect(editor.busy()).toBeNull();
    expect(editor.undoName()).toBeNull();
    expect(editor.picture()?.bitmap).toBe(original);
    expect(errorSpy).not.toHaveBeenCalled();

    session.dispose();
  });

  it('closes a late-resolving bitmap if cancelled before the promise settles', async () => {
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap(1, 500, 500), name: 'a.png' });

    const lateBitmap = makeBitmap(2, 1000, 1000);
    let resolveUpscale!: (value: { upscaled: ImageBitmap }) => void;
    mockedUpscale.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpscale = resolve;
        }),
    );

    const session = createUpscaleSession(editor);
    const runPromise = session.run(2);
    session.cancel();
    resolveUpscale({ upscaled: lateBitmap });

    const outcome = await runPromise;
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(lateBitmap.closed).toBe(true);
    expect(editor.undoName()).toBeNull();
    session.dispose();
  });

  it('cancels and discards the result if a different picture is opened mid-run', async () => {
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap(1, 500, 500), name: 'first.png' });

    const lateBitmap = makeBitmap(3, 1000, 1000);
    let capturedSignal: AbortSignal | undefined;
    let resolveUpscale!: (value: { upscaled: ImageBitmap }) => void;
    mockedUpscale.mockImplementation(
      (_picture, _scale, options?: JobOptions) =>
        new Promise((resolve) => {
          capturedSignal = options?.signal;
          resolveUpscale = resolve;
        }),
    );

    const session = createUpscaleSession(editor);
    const runPromise = session.run(2);

    const replacement = makeBitmap(2, 800, 600);
    editor.open({ bitmap: replacement, name: 'second.png' });

    expect(capturedSignal?.aborted).toBe(true);
    resolveUpscale({ upscaled: lateBitmap });

    const outcome = await runPromise;
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(lateBitmap.closed).toBe(true);
    expect(editor.picture()?.bitmap).toBe(replacement);
    expect(editor.undoName()).toBeNull();
    session.dispose();
  });

  it('surfaces errors cleanly, logs loudly, clears busy, and preserves the picture', async () => {
    const editor = createEditor();
    const original = makeBitmap(1, 3000, 2000);
    editor.open({ bitmap: original, name: 'big.jpg' });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = createUpscaleSession(editor);

    // 1. Download failure
    mockedUpscale.mockRejectedValueOnce(new PictureModelsError('download-failed', 'offline'));
    const downloadFail = await session.run(2);
    expect(downloadFail.status).toBe('error');
    expect(session.state().error).toEqual({
      message: 'Upscaling needs one download first (5 MB). Connect to the internet and try again.',
      offer2x: false,
    });
    expect(session.state().hasDownloaded).toBe(false);
    expect(editor.busy()).toBeNull();
    expect(editor.picture()?.bitmap).toBe(original);
    expect(editor.undoName()).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      'tool.upscale_failed',
      expect.objectContaining({ factor: 2, code: 'download-failed' }),
    );

    // 2. Out of memory at 4× offers 2× instead
    mockedUpscale.mockRejectedValueOnce(new PictureModelsError('out-of-memory', 'oom'));
    const oomFail = await session.run(4);
    expect(oomFail.status).toBe('error');
    expect(session.state().error?.offer2x).toBe(true);
    expect(session.state().error?.message).toMatch(/memory/i);
    expect(editor.busy()).toBeNull();

    // 3. Unexpected error
    mockedUpscale.mockRejectedValueOnce(new Error('worker crashed'));
    const crashFail = await session.run(2);
    expect(crashFail.status).toBe('error');
    expect(session.state().error).toEqual({
      message: "Upscaling didn't work: worker crashed",
      offer2x: false,
    });
    expect(editor.busy()).toBeNull();
    expect(editor.picture()?.bitmap).toBe(original);

    session.dispose();
  });

  it('skips commit, closes the bitmap, and clears busy if the picture changed right before commit', async () => {
    const original = makeBitmap(1, 500, 500);
    const swapped = makeBitmap(2, 600, 600);
    const upscaled = makeBitmap(3, 1000, 1000);
    let currentPicture = { bitmap: original as ImageBitmap, name: 'first.png' };
    let busy: string | null = null;
    const commit = vi.fn();
    const editor = {
      picture: () => currentPicture,
      open: vi.fn(),
      commit,
      isUnsaved: () => false,
      markSaved: vi.fn(),
      undo: vi.fn(),
      redo: vi.fn(),
      undoName: () => null,
      redoName: () => null,
      setBusy: (message: string | null) => { busy = message; },
      busy: () => busy,
      backdrop: () => ({ kind: 'checks' as const }),
      setBackdrop: vi.fn(),
      onChange: () => () => {},
    };

    mockedUpscale.mockImplementationOnce(async () => {
      // Simulate the picture changing right before commit without an onChange firing.
      currentPicture = { bitmap: swapped, name: 'second.png' };
      return { upscaled };
    });

    const session = createUpscaleSession(editor);
    const outcome = await session.run(2);
    expect(outcome).toEqual({ status: 'cancelled' });
    expect(commit).not.toHaveBeenCalled();
    expect(upscaled.closed).toBe(true);
    expect(busy).toBeNull();
    expect(session.state().running).toBe(false);
    session.dispose();
  });

  it('aborts an in-flight run and clears busy when disposed', async () => {
    const editor = createEditor();
    editor.open({ bitmap: makeBitmap(1, 500, 500), name: 'a.png' });

    let capturedSignal: AbortSignal | undefined;
    mockedUpscale.mockImplementation(
      (_picture, _scale, options?: JobOptions) =>
        new Promise((_resolve, reject) => {
          capturedSignal = options?.signal;
          options?.signal?.addEventListener('abort', () => {
            reject(new PictureModelsError('cancelled', 'panel closed'));
          });
        }),
    );

    const session = createUpscaleSession(editor);
    const runPromise = session.run(2);
    session.dispose();

    expect(capturedSignal?.aborted).toBe(true);
    expect(editor.busy()).toBeNull();
    expect(await runPromise).toEqual({ status: 'cancelled' });
  });
});
