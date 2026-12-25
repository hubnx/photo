import { describe, expect, it } from 'vitest';
import {
  encodeSelectionPoints,
  float16BitsArrayToFloat32,
  float32ArrayToFloat16Bits,
  invertMaskToKeep,
  isBlankMask,
  isBrokenOutput,
  logitsToBinaryMask,
  outputToOpacityMask,
  resizeMask,
  thresholdMask,
} from './mask';

describe('outputToOpacityMask', () => {
  it('scales probabilities in [0, 1] linearly to 0–255', () => {
    const opacity = outputToOpacityMask([0, 0.25, 0.5, 1]);
    expect(Array.from(opacity)).toEqual([0, 64, 128, 255]);
  });

  it('applies sigmoid to raw logits outside [0, 1]', () => {
    const opacity = outputToOpacityMask([-10, 0, 10]);
    expect(opacity[0]).toBe(0);
    expect(opacity[1]).toBe(128);
    expect(opacity[2]).toBe(255);
  });

  it('maps the all-negative logits an older AMD card gave on WebGPU (-4.2 to -1.7) strictly below 128', () => {
    const opacity = outputToOpacityMask([-4.2, -3.0, -1.7]);
    expect(isBlankMask(opacity, 127)).toBe(true);
    expect(isBlankMask(opacity, 0)).toBe(false);
  });

  it('handles empty inputs', () => {
    expect(outputToOpacityMask([]).length).toBe(0);
  });
});

describe('isBlankMask', () => {
  it('treats an all-zero mask and an empty mask as blank (no value over 0)', () => {
    expect(isBlankMask(new Uint8ClampedArray(0))).toBe(true);
    expect(isBlankMask(new Uint8ClampedArray([0, 0, 0, 0]))).toBe(true);
  });

  it('returns false when any pixel is above 0', () => {
    expect(isBlankMask(new Uint8ClampedArray([0, 0, 1, 0]))).toBe(false);
    expect(isBlankMask(new Uint8ClampedArray([255, 0, 0]))).toBe(false);
  });

  it('respects a custom threshold', () => {
    const soft = new Uint8ClampedArray([10, 50, 127]);
    expect(isBlankMask(soft, 0)).toBe(false);
    expect(isBlankMask(soft, 127)).toBe(true);
    expect(isBlankMask(new Uint8ClampedArray([10, 128]), 127)).toBe(false);
  });
});

describe('isBrokenOutput', () => {
  it('flags size mismatches and NaN values, while accepting valid soft outputs', () => {
    expect(isBrokenOutput([0.1, 0.2, 0.3], 4)).toBe(true);
    expect(isBrokenOutput([0.1, Number.NaN, 0.3], 3)).toBe(true);
    expect(isBrokenOutput([0.05, 0.2, 0.4], 3)).toBe(false);
  });
});

describe('thresholdMask and logitsToBinaryMask', () => {
  it('binarises mask values strictly above the threshold', () => {
    const result = thresholdMask(
      { width: 4, height: 1, values: new Uint8ClampedArray([0, 127, 128, 255]) },
      127,
    );
    expect(Array.from(result.values)).toEqual([0, 0, 255, 255]);
  });

  it('converts a sliced logit buffer at an offset into a 0/255 binary mask', () => {
    const logits = [-2, -1, 0, 1, -0.1, 0.2, 5, -3];
    const secondMask = logitsToBinaryMask(logits, 4, 2, 2, 0);
    expect(secondMask.width).toBe(2);
    expect(secondMask.height).toBe(2);
    expect(Array.from(secondMask.values)).toEqual([0, 255, 255, 0]);
  });

  it('inverts a brushed hole mask into MI-GAN keep mask (255 = keep, 0 = remove)', () => {
    const keep = invertMaskToKeep(new Uint8ClampedArray([0, 127, 128, 255]));
    expect(Array.from(keep)).toEqual([255, 255, 0, 0]);
  });
});

describe('resizeMask', () => {
  it('preserves a constant mask when upscaling and downscaling', () => {
    const source = { width: 4, height: 3, values: new Uint8ClampedArray(12).fill(180) };
    const bigger = resizeMask(source, 11, 7);
    const smaller = resizeMask(source, 2, 2);

    expect(bigger.width).toBe(11);
    expect(bigger.height).toBe(7);
    expect(bigger.values.every((value) => value === 180)).toBe(true);

    expect(smaller.width).toBe(2);
    expect(smaller.height).toBe(2);
    expect(smaller.values.every((value) => value === 180)).toBe(true);
  });

  it('returns an independent copy when dimensions match and no crop is given', () => {
    const source = { width: 2, height: 2, values: new Uint8ClampedArray([10, 20, 30, 40]) };
    const copy = resizeMask(source, 2, 2);
    expect(Array.from(copy.values)).toEqual([10, 20, 30, 40]);
    copy.values[0] = 99;
    expect(source.values[0]).toBe(10);
  });

  it('keeps a left/right split centered without half-pixel drift when resizing', () => {
    // 2×2 mask: left half 0, right half 255
    const source = { width: 2, height: 2, values: new Uint8ClampedArray([0, 255, 0, 255]) };
    const resized = resizeMask(source, 6, 4);
    for (let row = 0; row < 4; row++) {
      expect(resized.values[row * 6 + 0]).toBe(0);
      expect(resized.values[row * 6 + 5]).toBe(255);
      // Symmetric around the center
      expect((resized.values[row * 6 + 2] ?? 0) + (resized.values[row * 6 + 3] ?? 0)).toBe(255);
    }
  });

  it('crops only the visible unpadded top-left region (SlimSAM padded square)', () => {
    // 4×4 padded square where only top-left 4×2 is the picture (all 255), and bottom 4×2 is padding (all 0).
    const values = new Uint8ClampedArray(16);
    values.fill(255, 0, 8);
    values.fill(0, 8, 16);
    const resized = resizeMask({ width: 4, height: 4, values }, 8, 4, { width: 4, height: 2 });

    expect(resized.width).toBe(8);
    expect(resized.height).toBe(4);
    // Top rows are pure 255; bottom row stays well above 127 when thresholded after crop.
    const binary = thresholdMask(resized, 127);
    expect(binary.values.every((value) => value === 255)).toBe(true);
  });

  it('throws RangeError for invalid dimensions', () => {
    const valid = { width: 2, height: 2, values: new Uint8ClampedArray(4) };
    expect(() => resizeMask(valid, 0, 2)).toThrow(RangeError);
    expect(() => resizeMask({ width: 2, height: 2, values: new Uint8ClampedArray(3) }, 4, 4)).toThrow(RangeError);
  });
});

describe('encodeSelectionPoints', () => {
  it('scales include (1n) and exclude (0n) points into encoder coordinates', () => {
    const encoded = encodeSelectionPoints(
      {
        include: [{ x: 100, y: 200 }, { x: 50, y: 25 }],
        exclude: [{ x: 10, y: 40 }],
      },
      2,
    );

    expect(encoded.count).toBe(3);
    expect(Array.from(encoded.coords)).toEqual([200, 400, 100, 50, 20, 80]);
    expect(Array.from(encoded.labels)).toEqual([1n, 1n, 0n]);
  });
});

describe('float16 IEEE-754 conversion', () => {
  it('round-trips normal, zero, negative, and special values accurately', () => {
    const input = new Float32Array([0, -0, 1, -2.5, 0.485, 65504, Infinity, -Infinity, NaN]);
    const half = float32ArrayToFloat16Bits(input);
    const output = float16BitsArrayToFloat32(half);

    expect(output[0]).toBe(0);
    expect(output[2]).toBe(1);
    expect(output[3]).toBe(-2.5);
    expect(output[4]).toBeCloseTo(0.485, 3);
    expect(output[5]).toBe(65504);
    expect(output[6]).toBe(Infinity);
    expect(output[7]).toBe(-Infinity);
    expect(Number.isNaN(output[8])).toBe(true);
  });
});
