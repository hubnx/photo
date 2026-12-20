import { expect, it } from 'vitest';
import { applyLut, CubeError, identityLut, parseCube } from './index';

function pixels(...bytes: number[]) {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

function catchCubeError(text: string): CubeError {
  try {
    parseCube(text);
  } catch (error) {
    expect(error).toBeInstanceOf(CubeError);
    return error as CubeError;
  }
  throw new Error('Expected parseCube to throw CubeError');
}

// 2x2x2 LUT that swaps red and blue (red varies fastest, then green, then blue).
const swapRedBlueCube = [
  '# Swap red and blue channels',
  'TITLE "Swap #1"',
  '',
  'DOMAIN_MIN 0.0 0.0 0.0',
  'DOMAIN_MAX 1.0 1.0 1.0',
  'LUT_3D_SIZE 2',
  '0 0 0', '0 0 1', '0 1 0', '0 1 1',
  '1 0 0', '1 0 1', '1 1 0', '1 1 1',
].join('\n');

it('parses a 2x2x2 .cube file with header fields, comments, BOM and CRLF', () => {
  const lut = parseCube('\uFEFF' + swapRedBlueCube.replace(/\n/g, '\r\n'));
  expect(lut.title).toBe('Swap #1');
  expect(lut.size).toBe(2);
  expect(lut.domainMin).toEqual([0, 0, 0]);
  expect(lut.domainMax).toEqual([1, 1, 1]);
  expect(lut.table).toBeInstanceOf(Float32Array);
  expect(Array.from(lut.table)).toEqual([
    0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1,
    1, 0, 0, 1, 0, 1, 1, 1, 0, 1, 1, 1,
  ]);
});

it('defaults domain to [0, 1] and omits title when absent', () => {
  const lut = parseCube('LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(8));
  expect('title' in lut).toBe(false);
  expect(lut.domainMin).toEqual([0, 0, 0]);
  expect(lut.domainMax).toEqual([1, 1, 1]);
});

it('reports CubeError with line numbers for 1D LUTs, wrong counts and bad numbers', () => {
  const oneD = catchCubeError('# header\nLUT_1D_SIZE 32\n0 0 0');
  expect(oneD.line).toBe(2);
  expect(oneD.message).toMatch(/1D/i);

  expect(catchCubeError('LUT_3D_SIZE 2\n0 0 0\n0 nope 1\n').line).toBe(3);
  expect(catchCubeError('LUT_3D_SIZE 2\n0 0 0\n0 1\n').line).toBe(3);
  expect(catchCubeError('LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(9)).line).toBe(10);

  const tooFew = catchCubeError('LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(7));
  expect(tooFew.line).toBe(9);
  expect(tooFew.message).toMatch(/8/);

  expect(catchCubeError('LUT_3D_SIZE 2\nDOMAIN_MIN 1 0 0\nDOMAIN_MAX 1 1 1\n' + '0 0 0\n'.repeat(8)).line).toBe(3);
  expect(catchCubeError('LUT_3D_SIZE 1\n0 0 0').line).toBe(1);
});

it('returns matching bytes (within 1) without mutating input for identity LUTs', () => {
  const ramp = pixels(...Array.from({ length: 256 }, (_, i) => [i, 255 - i, (i * 3) & 255, i]).flat());
  const snapshot = ramp.data.slice();

  for (const size of [2, 17, 33]) {
    const result = applyLut(ramp, identityLut(size));
    expect(result.data).not.toBe(ramp.data);
    expect(ramp.data).toEqual(snapshot);
    for (let i = 0; i < ramp.data.length; i += 4) {
      expect(Math.abs(result.data[i]! - ramp.data[i]!)).toBeLessThanOrEqual(1);
      expect(Math.abs(result.data[i + 1]! - ramp.data[i + 1]!)).toBeLessThanOrEqual(1);
      expect(Math.abs(result.data[i + 2]! - ramp.data[i + 2]!)).toBeLessThanOrEqual(1);
      expect(result.data[i + 3]).toBe(ramp.data[i + 3]);
    }
  }
});

it('swaps red and blue, interpolates trilinearly, respects strength and keeps alpha', () => {
  const swap = parseCube(swapRedBlueCube);
  const source = pixels(255, 0, 0, 17, 200, 120, 40, 200, 0, 50, 255, 0);
  const original = source.data.slice();

  expect(applyLut(source, swap)).toEqual(pixels(0, 0, 255, 17, 40, 120, 200, 200, 255, 50, 0, 0));
  expect(source.data).toEqual(original);

  const zero = applyLut(source, swap, 0);
  expect(zero.data).not.toBe(source.data);
  expect(zero.data).toEqual(original);
  expect(applyLut(pixels(200, 100, 40, 99), swap, 0.5)).toEqual(pixels(120, 100, 120, 99));

  // Only the (1, 1, 1) corner is white: at mid-gray (0.5, 0.5, 0.5), trilinear weight is 0.5^3 = 0.125 (~32).
  const corner = parseCube('LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(7) + '1 1 1\n');
  expect(applyLut(pixels(128, 128, 128, 55), corner)).toEqual(pixels(32, 32, 32, 55));
});

it('maps and clamps inputs according to DOMAIN_MIN and DOMAIN_MAX', () => {
  const lut = parseCube([
    'LUT_3D_SIZE 2',
    'DOMAIN_MIN 0.2 0.2 0.2',
    'DOMAIN_MAX 0.8 0.8 0.8',
    '0 0 0', '1 0 0', '0 1 0', '1 1 0',
    '0 0 1', '1 0 1', '0 1 1', '1 1 1',
  ].join('\n'));

  // 0 and 51 (0.2) clamp to 0; 128 (~0.5) maps to mid-cube; 204 (0.8) and 255 clamp to 255.
  expect(applyLut(pixels(0, 51, 204, 42, 255, 128, 128, 7), lut))
    .toEqual(pixels(0, 0, 255, 42, 255, 128, 128, 7));
});

it('refuses entries that are not plain decimals or overflow a 32-bit float', () => {
  for (const bad of ['0x1 0 0', '1e39 0 0']) {
    expect(() => parseCube(`LUT_3D_SIZE 2\n${bad}\n`)).toThrow(CubeError);
  }
});
