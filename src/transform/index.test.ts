import { expect, it } from 'vitest';
import {
  cornersToRectangle, homography, transformPoint, verticalsFromGuides, warp,
  type Guide, type Matrix3, type Pixels, type Quad,
} from './index';

const IDENTITY: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function expectMatrixClose(actual: Matrix3, expected: Matrix3) {
  for (let i = 0; i < 9; i++) expect(actual[i]).toBeCloseTo(expected[i]!, 10);
}

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set(fill(x, y), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

it('returns the identity matrix for equal corners', () => {
  const originQuad: Quad = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 80 }, { x: 0, y: 80 }];
  const offsetQuad: Quad = [{ x: 25, y: 40 }, { x: 160, y: 55 }, { x: 140, y: 210 }, { x: 10, y: 190 }];
  expectMatrixClose(homography(originQuad, originQuad), IDENTITY);
  expectMatrixClose(homography(offsetQuad, offsetQuad), IDENTITY);
});

it('solves a known square-to-trapezoid homography and maps all four corners exactly', () => {
  const square: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];
  // Top edge stays width 1 at y = 0; bottom edge widens to [−0.5, 1.5] at y = 1.
  const trapezoid: Quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1.5, y: 1 }, { x: -0.5, y: 1 }];
  const matrix = homography(square, trapezoid);
  expectMatrixClose(matrix, [1, -0.25, 0, 0, 0.5, 0, 0, -0.5, 1]);
  for (let i = 0; i < 4; i++) {
    const mapped = transformPoint(matrix, square[i]!);
    expect(mapped.x).toBeCloseTo(trapezoid[i]!.x, 10);
    expect(mapped.y).toBeCloseTo(trapezoid[i]!.y, 10);
  }
});

it('rejects collinear corners in homography', () => {
  const collinear: Quad = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 10 }];
  const square: Quad = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
  expect(() => homography(collinear, square)).toThrow();
  expect(() => homography(square, collinear)).toThrow();

  // Large coordinates where Gaussian elimination leaves ~1e-12 floating-point residual in a zero pivot.
  const largeCollinear: Quad = [{ x: 0, y: 0 }, { x: 850, y: 20 }, { x: 1700, y: 40 }, { x: 0, y: 2000 }];
  const rect: Quad = [{ x: 0, y: 0 }, { x: 1722, y: 0 }, { x: 1722, y: 1425 }, { x: 0, y: 1425 }];
  expect(() => homography(largeCollinear, rect)).toThrow();
  expect(() => homography(rect, largeCollinear)).toThrow();

  // Last three corners collinear: the shifted linear system has an exact rank-1 solution (a=b=d=e=0) whose roundoff must be rejected.
  const tailCollinear: Quad = [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 1980, y: 850 }, { x: 1960, y: 1700 }];
  expect(() => homography(tailCollinear, rect)).toThrow();
  expect(() => homography(rect, tailCollinear)).toThrow();
});

it('solves valid quads with a nearly collinear tail triple identically across cyclic reorderings', () => {
  const quad: Quad = [{ x: 0, y: 0 }, { x: 2001, y: 0 }, { x: 1000, y: 1000 }, { x: 0, y: 1999 }];
  const rect: Quad = [{ x: 0, y: 0 }, { x: 1722, y: 0 }, { x: 1722, y: 1425 }, { x: 0, y: 1425 }];
  const matrix = homography(quad, rect);
  for (let i = 0; i < 4; i++) {
    const mapped = transformPoint(matrix, quad[i]!);
    expect(mapped.x).toBeCloseTo(rect[i]!.x, 5);
    expect(mapped.y).toBeCloseTo(rect[i]!.y, 5);
  }
  const rotatedMatrix = homography(
    [quad[1], quad[2], quad[3], quad[0]],
    [rect[1], rect[2], rect[3], rect[0]],
  );
  expectMatrixClose(matrix, rotatedMatrix);
});

it('returns identical pixels on identity and scaled identity warps, weights bilinear RGB by alpha, and makes out-of-bounds transparent', () => {
  const source = makeImage(4, 3, (x, y) => [x * 60, y * 80, (x + y) * 30, x === 0 && y === 0 ? 0 : 255]);
  const snapshot = source.data.slice();

  const same = warp(source, IDENTITY, { width: 4, height: 3 });
  expect(same.data).not.toBe(source.data);
  expect(same.data).toEqual(snapshot);
  expect(source.data).toEqual(snapshot);

  const scaledIdentity: Matrix3 = [1e-5, 0, 0, 0, 1e-5, 0, 0, 0, 1e-5];
  expect(warp(source, scaledIdentity, { width: 4, height: 3 }).data).toEqual(snapshot);
  expect(() => warp(source, [1, 0, 0, 0, 1, 0, 0, 0, 0], { width: 4, height: 3 })).toThrow('Perspective matrix is singular');

  // Shift right by 1.5 px: column 0 is outside (transparent), column 2 blends source columns 0 and 1 equally.
  const shifted = warp(source, [1, 0, 1.5, 0, 1, 0, 0, 0, 1], { width: 4, height: 3 });
  expect(Array.from(shifted.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
  const row1Col2 = (1 * 4 + 2) * 4;
  expect(Array.from(shifted.data.slice(row1Col2, row1Col2 + 4))).toEqual([30, 80, 45, 255]);

  // Halfway between opaque red and transparent blue must keep red without blue fringe; zero alpha yields 0,0,0,0.
  const edge = makeImage(2, 1, (x) => (x === 0 ? [255, 0, 0, 255] : [0, 0, 255, 0]));
  const halfShifted = warp(edge, [1, 0, 0.5, 0, 1, 0, 0, 0, 1], { width: 2, height: 1 });
  expect(Array.from(halfShifted.data.slice(4, 8))).toEqual([255, 0, 0, 128]);
  const unshiftedEdge = warp(edge, IDENTITY, { width: 2, height: 1 });
  expect(Array.from(unshiftedEdge.data.slice(4, 8))).toEqual([0, 0, 0, 0]);
});

it('keeps half-open boundary pixels consistent across half-pixel translations and homogeneous matrix scales', () => {
  const opaque = makeImage(2, 1, (x) => [x === 0 ? 200 : 100, 50, 25, 255]);
  const shift: Matrix3 = [1, 0, 53.5, 0, 1, 0, 0, 0, 1];
  const scales = [1, 1e-5, 0.3];
  for (const s of scales) {
    const scaled: Matrix3 = [
      shift[0] * s, shift[1] * s, shift[2] * s,
      shift[3] * s, shift[4] * s, shift[5] * s,
      shift[6] * s, shift[7] * s, shift[8] * s,
    ];
    const warped = warp(opaque, scaled, { width: 57, height: 1 });
    expect(warped.data[52 * 4 + 3]).toBe(0);
    expect(warped.data[53 * 4 + 3]).toBe(255);
    expect(warped.data[54 * 4 + 3]).toBe(255);
    expect(warped.data[55 * 4 + 3]).toBe(0);
  }
});

it('warps a valid large translation crop without rejecting it as singular', () => {
  const wide = makeImage(11_004, 2, (x, y) => (x >= 11_000 ? [(x - 11_000) * 60, y * 120, 90, 255] : [0, 0, 0, 255]));
  const crop = warp(wide, [1, 0, -11_000, 0, 1, 0, 0, 0, 1], { width: 4, height: 2 });
  expect(Array.from(crop.data.slice(0, 4))).toEqual([0, 0, 90, 255]);
  expect(Array.from(crop.data.slice(12, 16))).toEqual([180, 0, 90, 255]);
  const row1Col2 = (1 * 4 + 2) * 4;
  expect(Array.from(crop.data.slice(row1Col2, row1Col2 + 4))).toEqual([120, 120, 90, 255]);
  expect(() => warp(wide, [1, 0, -11_000, 0, 1, 0, -1 / 11_000, 0, 1], { width: 4, height: 2 })).toThrow('Perspective matrix is singular');
});

it('scales transformPoint denominator tolerance with the matrix while rejecting points on the vanishing line', () => {
  const tinyIdentity: Matrix3 = [1e-13, 0, 0, 0, 1e-13, 0, 0, 0, 1e-13];
  const mapped = transformPoint(tinyIdentity, { x: 42, y: -17 });
  expect(mapped.x).toBeCloseTo(42, 10);
  expect(mapped.y).toBeCloseTo(-17, 10);
  expect(() => transformPoint([1, 0, 0, 0, 1, 0, 1, 0, -10], { x: 10, y: 5 })).toThrow('Point maps to infinity');
  expect(() => transformPoint([1e-13, 0, 0, 0, 1e-13, 0, 1e-13, 0, -1e-12], { x: 10, y: 5 })).toThrow('Point maps to infinity');
});

it('computes output rectangle size from a rotated rectangle and straightens a warped gradient', () => {
  // 100×60 rectangle rotated by atan2(3, 4): exact integer coordinates via 3-4-5 triangle.
  const rotated: Quad = [{ x: 50, y: 50 }, { x: 130, y: 110 }, { x: 94, y: 158 }, { x: 14, y: 98 }];
  expect(cornersToRectangle(rotated)).toEqual({ width: 100, height: 60 });

  const trapezoid: Quad = [{ x: 20, y: 0 }, { x: 100, y: 0 }, { x: 120, y: 150 }, { x: 0, y: 150 }];
  expect(cornersToRectangle(trapezoid)).toEqual({ width: 100, height: 151 });

  // End-to-end: straighten a trapezoid out of a linear gradient; inverse map dst -> src is
  // x = ((2/3)*u - v/4 + 4) / (1 - v/32), y = ((7/16)*v + 2) / (1 - v/32).
  const gradient = makeImage(20, 20, (x, y) => [x * 12, y * 12, (x + y) * 6, 255]);
  const corners: Quad = [{ x: 4, y: 2 }, { x: 12, y: 2 }, { x: 16, y: 18 }, { x: 0, y: 18 }];
  const outSize = cornersToRectangle(corners);
  expect(outSize).toEqual({ width: 12, height: 16 });
  const dstQuad: Quad = [
    { x: 0, y: 0 }, { x: outSize.width, y: 0 },
    { x: outSize.width, y: outSize.height }, { x: 0, y: outSize.height },
  ];
  const straight = warp(gradient, homography(corners, dstQuad), outSize);
  const pixelAt = (x: number, y: number) => {
    const offset = (y * outSize.width + x) * 4;
    return Array.from(straight.data.slice(offset, offset + 4));
  };
  const expected: readonly [number, number, [number, number, number, number]][] = [
    [0, 0, [45, 21, 33, 255]],
    [11, 0, [135, 21, 78, 255]],
    [5, 7, [85, 77, 81, 255]],
    [2, 11, [46, 126, 86, 255]],
    [9, 13, [138, 158, 148, 255]],
    [11, 15, [175, 198, 187, 255]],
  ];
  for (const [x, y, rgba] of expected) {
    expect(pixelAt(x, y)).toEqual(rgba);
  }
});

it('makes converging, asymmetric and parallel leaning guides vertical while keeping centre and height', () => {
  const size = { width: 400, height: 300 };
  const cases: readonly [Guide, Guide][] = [
    [[{ x: 120, y: 50 }, { x: 80, y: 250 }], [{ x: 280, y: 50 }, { x: 320, y: 250 }]],
    [[{ x: 100, y: 40 }, { x: 100, y: 260 }], [{ x: 260, y: 50 }, { x: 340, y: 250 }]],
    [[{ x: 120, y: 50 }, { x: 80, y: 250 }], [{ x: 320, y: 50 }, { x: 280, y: 250 }]],
  ];
  for (const [guideA, guideB] of cases) {
    const matrix = verticalsFromGuides(guideA, guideB, size);
    expect(transformPoint(matrix, guideA[0]).x).toBeCloseTo(transformPoint(matrix, guideA[1]).x, 8);
    expect(transformPoint(matrix, guideB[0]).x).toBeCloseTo(transformPoint(matrix, guideB[1]).x, 8);
    const centre = transformPoint(matrix, { x: size.width / 2, y: size.height / 2 });
    expect(centre.x).toBeCloseTo(size.width / 2, 8);
    expect(centre.y).toBeCloseTo(size.height / 2, 8);
    const top = transformPoint(matrix, { x: size.width / 2, y: 0 });
    const bottom = transformPoint(matrix, { x: size.width / 2, y: size.height });
    expect(bottom.y - top.y).toBeCloseTo(size.height, 8);
  }
  expectMatrixClose(
    verticalsFromGuides([{ x: 100, y: 20 }, { x: 100, y: 280 }], [{ x: 300, y: 20 }, { x: 300, y: 280 }], size),
    IDENTITY,
  );
  // Crossing inside the picture height or on its top/bottom edges has no finite straightening for the full frame.
  expect(() => verticalsFromGuides(
    [{ x: 100, y: 0 }, { x: 300, y: 300 }],
    [{ x: 300, y: 0 }, { x: 100, y: 300 }],
    size,
  )).toThrow();
  expect(() => verticalsFromGuides(
    [{ x: 200, y: 0 }, { x: 0, y: 300 }],
    [{ x: 200, y: 0 }, { x: 400, y: 300 }],
    size,
  )).toThrow();
  expect(() => verticalsFromGuides(
    [{ x: 0, y: 0 }, { x: 200, y: 300 }],
    [{ x: 400, y: 0 }, { x: 200, y: 300 }],
    size,
  )).toThrow();
});
