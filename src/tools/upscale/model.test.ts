import { describe, expect, it } from 'vitest';
import { PictureModelsError } from '@hubnx/picture-models';
import {
  DOWNLOAD_SIZE_TEXT,
  MEMORY_WARNING_PIXELS,
  formatMegabytes,
  formatUpscaleError,
  formatUpscaleProgress,
  formatUpscaleSize,
  isOverMemoryLimit,
  memoryWarning,
  upscaleDimensions,
  upscaleStepName,
} from './model';

describe('upscale size text and dimensions', () => {
  it('formats output dimensions with the multiplication sign and no thousand separators', () => {
    expect(formatUpscaleSize(2000, 1500, 2)).toBe('4000 × 3000 px');
    expect(formatUpscaleSize(1000, 750, 4)).toBe('4000 × 3000 px');
    expect(formatUpscaleSize(1920, 1080, 2)).toBe('3840 × 2160 px');
    expect(formatUpscaleSize(1920, 1080, 4)).toBe('7680 × 4320 px');
  });

  it('computes output pixel counts accurately', () => {
    expect(upscaleDimensions(2000, 1500, 2)).toEqual({
      width: 4000,
      height: 3000,
      pixels: 12_000_000,
    });
  });

  it('uses the expected pre-first-run download line', () => {
    expect(DOWNLOAD_SIZE_TEXT).toBe('Downloads 5 MB once');
  });
});

describe('upscale 64 megapixel memory warning threshold', () => {
  it('does not warn at or below exactly 64,000,000 output pixels', () => {
    expect(MEMORY_WARNING_PIXELS).toBe(64_000_000);
    // 2000 × 2000 at 4× = 8000 × 8000 = 64,000,000 px (exact boundary)
    expect(isOverMemoryLimit(2000, 2000, 4)).toBe(false);
    expect(memoryWarning(2000, 2000, 4)).toBeNull();
    // 4000 × 4000 at 2× = 8000 × 8000 = 64,000,000 px (exact boundary)
    expect(isOverMemoryLimit(4000, 4000, 2)).toBe(false);
    expect(memoryWarning(4000, 4000, 2)).toBeNull();
    // 2000 × 1500 at 4× = 8000 × 6000 = 48,000,000 px
    expect(memoryWarning(2000, 1500, 4)).toBeNull();
  });

  it('warns above 64 megapixels at 4× and offers 2× instead', () => {
    // 2001 × 2000 at 4× = 8004 × 8000 = 64,032,000 px
    expect(isOverMemoryLimit(2001, 2000, 4)).toBe(true);
    const warning = memoryWarning(2001, 2000, 4);
    expect(warning).not.toBeNull();
    expect(warning?.offer2x).toBe(true);
    expect(warning?.message).toMatch(/memory/i);
    expect(warning?.message).toContain('64.1 MP');
    expect(warning?.message).toContain('2×');
  });

  it('warns above 64 megapixels at 2× without offering 2× again', () => {
    // 4001 × 4000 at 2× = 8002 × 8000 = 64,016,000 px
    expect(isOverMemoryLimit(4001, 4000, 2)).toBe(true);
    const warning = memoryWarning(4001, 4000, 2);
    expect(warning).not.toBeNull();
    expect(warning?.offer2x).toBe(false);
    expect(warning?.message).toMatch(/memory/i);
    expect(warning?.message).not.toContain('2×');
  });
});

describe('upscale step names', () => {
  it('names history steps "Upscale 2×" and "Upscale 4×"', () => {
    expect(upscaleStepName(2)).toBe('Upscale 2×');
    expect(upscaleStepName(4)).toBe('Upscale 4×');
  });
});

describe('upscale progress formatting', () => {
  it('formats megabytes cleanly across small and large counts', () => {
    expect(formatMegabytes(0)).toBe('0 MB');
    expect(formatMegabytes(-100)).toBe('0 MB');
    expect(formatMegabytes(1_500_000)).toBe('1.5 MB');
    expect(formatMegabytes(4_800_000)).toBe('4.8 MB');
    expect(formatMegabytes(5_000_000)).toBe('5 MB');
    expect(formatMegabytes(40_400_000)).toBe('40 MB');
  });

  it('formats downloading, preparing, and running stages', () => {
    expect(
      formatUpscaleProgress(
        { job: 'upscale', stage: 'downloading', loadedBytes: 2_000_000, totalBytes: 5_000_000 },
        2,
      ),
    ).toEqual({
      message: 'Downloading the model, 2 MB of 5 MB',
      ratio: 0.4,
    });

    expect(formatUpscaleProgress({ job: 'upscale', stage: 'preparing' }, 4)).toEqual({
      message: 'Preparing upscaler…',
      ratio: null,
    });

    expect(formatUpscaleProgress({ job: 'upscale', stage: 'running' }, 4)).toEqual({
      message: 'Upscaling 4×…',
      ratio: null,
    });

    expect(
      formatUpscaleProgress(
        { job: 'upscale', stage: 'running', loadedBytes: 8, totalBytes: 16 },
        2,
      ),
    ).toEqual({
      message: 'Upscaling 2× (50%)…',
      ratio: 0.5,
    });
  });
});

describe('upscale error formatting', () => {
  it('treats cancelled errors and AbortError as non-errors', () => {
    expect(formatUpscaleError(new PictureModelsError('cancelled', 'aborted'), 2)).toBeNull();
    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';
    expect(formatUpscaleError(abortError, 4)).toBeNull();
  });

  it('explains download-failed with the 5 MB download and fix', () => {
    const error = formatUpscaleError(new PictureModelsError('download-failed', 'network down'), 2);
    expect(error).toEqual({
      message: 'Upscaling needs one download first (5 MB). Connect to the internet and try again.',
      offer2x: false,
    });
  });

  it('explains out-of-memory and offers 2× only when 4× was chosen', () => {
    const at4x = formatUpscaleError(new PictureModelsError('out-of-memory', 'oom'), 4);
    expect(at4x?.offer2x).toBe(true);
    expect(at4x?.message).toMatch(/memory/i);
    expect(at4x?.message).toContain('2×');

    const at2x = formatUpscaleError(new PictureModelsError('out-of-memory', 'oom'), 2);
    expect(at2x?.offer2x).toBe(false);
    expect(at2x?.message).toMatch(/memory/i);
    expect(at2x?.message).not.toContain('2×');

    // It is the model that finds no room, so neither 2× nor a smaller picture would help.
    expect(formatUpscaleError(new PictureModelsError('no-room-for-model', 'oom'), 4)).toEqual({
      message: 'This browser has too little memory left to upscale. Close other tabs and try again, or use a device with more memory.',
      offer2x: false,
    });
  });

  it('explains picture-too-small and uses the general message for other errors', () => {
    const tooSmall = formatUpscaleError(new PictureModelsError('picture-too-small', 'under 128px'), 2);
    expect(tooSmall?.message).toMatch(/too small/i);
    expect(tooSmall?.offer2x).toBe(false);

    // The download went through and the job broke: no internet advice, and none of the runtime's own words.
    expect(formatUpscaleError(new PictureModelsError('failed', 'picture-models.inference-failed: Conv'), 2)).toEqual({
      message: "Upscaling didn't work. Try again, or open a different picture.",
      offer2x: false,
    });

    expect(formatUpscaleError(new PictureModelsError('empty-mask', 'no pixels'), 2)).toEqual({
      message: "Upscaling didn't work: no pixels",
      offer2x: false,
    });

    expect(formatUpscaleError(new Error('unexpected failure'), 2)).toEqual({
      message: "Upscaling didn't work: unexpected failure",
      offer2x: false,
    });

    expect(formatUpscaleError(new Error(''), 2)).toEqual({
      message: "Upscaling didn't work. Try again.",
      offer2x: false,
    });
  });
});
