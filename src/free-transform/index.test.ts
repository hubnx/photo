import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { dragMatrix, resample, type Matrix } from './index';

const box = { x: 0, y: 0, width: 10, height: 4 };
const identity: Matrix = [1, 0, 0, 1, 0, 0];

it('uses displacement since press, even when the press misses the east midpoint', () => {
  const drag = { kind: 'scale', handle: 'e', from: { x: 9, y: 1 }, to: { x: 14, y: 8 } } as const;
  expect(dragMatrix(box, drag)).toEqual([1.5, 0, 0, 1, 0, 0]);
  expect(dragMatrix(box, { ...drag, shift: true })).toEqual([1.5, 0, 0, 1.5, 0, -1]);
  expect(dragMatrix(box, { ...drag, alt: true })).toEqual([2, 0, 0, 1, -5, 0]);
});

it('projects the northwest corner onto its original diagonal about the center with Shift and Alt', () => {
  const matrix = dragMatrix({ ...box, x: 3, y: 5 }, {
    kind: 'scale', handle: 'nw', from: { x: 3, y: 5 }, to: { x: -4, y: 8 }, shift: true, alt: true,
  });
  expect(matrix).toEqual([2, 0, 0, 2, -8, -7]);
});

it('flips one axis past the opposite corner and both axes with a negative projection', () => {
  const drag = { kind: 'scale', handle: 'sw', from: { x: 0, y: 4 }, to: { x: 20, y: 8 } } as const;
  expect(dragMatrix(box, drag)).toEqual([-1, 0, 0, 2, 20, 0]);
  expect(dragMatrix(box, { ...drag, shift: true, to: { x: 20, y: -4 } }))
    .toEqual([-1, 0, 0, -1, 20, 0]);
});

it('skews horizontally with the north side fixed, ignoring Shift and vertical motion', () => {
  expect(dragMatrix(box, {
    kind: 'skew', handle: 's', from: { x: 5, y: 4 }, to: { x: 7, y: 8 }, shift: true,
  })).toEqual([1, 0, 0.5, 1, 0, 0]);
});

it('skews the west side vertically about the east side or the parallel centerline', () => {
  const drag = { kind: 'skew', handle: 'w', from: { x: 0, y: 2 }, to: { x: 3, y: 7 } } as const;
  expect(dragMatrix(box, drag)).toEqual([1, -0.5, 0, 1, 0, 5]);
  expect(dragMatrix(box, { ...drag, alt: true })).toEqual([1, -1, 0, 1, 0, 5]);
});

it('rotates clockwise in picture coordinates and returns identity at the center', () => {
  const from = { x: 10, y: 2 };
  const [, , c, d, e, f] = dragMatrix(box, { kind: 'rotate', from, to: { x: 5, y: 7 } });
  expect(2 * c + e).toBeCloseTo(5, 10);
  expect(2 * d + f).toBeCloseTo(-3, 10);
  expect(dragMatrix(box, { kind: 'rotate', from, to: { x: 5, y: 2 } })).toEqual(identity);
});

beforeAll(() => {
  vi.stubGlobal('ImageData', class {
    data: Uint8ClampedArray;
    constructor(readonly width: number, readonly height: number) {
      this.data = new Uint8ClampedArray(width * height * 4);
    }
  });
});
afterAll(() => vi.unstubAllGlobals());

function image(width: number, ...bytes: number[]) {
  const source = new ImageData(width, bytes.length / (4 * width));
  source.data.set(bytes);
  return source;
}

const red = [255, 0, 0, 255], green = [0, 255, 0, 255], clear = [0, 0, 0, 0];

it('allows a collapsed drag but rejects resampling it', () => {
  const matrix = dragMatrix(box, { kind: 'scale', handle: 'n', from: { x: 5, y: 0 }, to: { x: 5, y: 4 } });
  expect(matrix).toEqual([1, 0, 0, 0, 0, 4]);
  const source = image(1, ...red);
  expect(() => resample(source, matrix, source)).toThrow(RangeError);
});

it('copies opaque pixels independently at identity', () => {
  const source = image(2, ...red, ...green);
  const output = resample(source, identity, source);
  expect(output.data).not.toBe(source.data);
  expect(output).toEqual(source);
});

it('pads an integer translation inside the requested size and preserves the source', () => {
  const source = image(2, ...red, ...green);
  const output = resample(source, [1, 0, 0, 1, 1, 1], { width: 3, height: 2 });
  expect(output).toEqual(image(3, ...clear, ...clear, ...clear, ...clear, ...red, ...green));
  expect(source).toEqual(image(2, ...red, ...green));
});

it('maps output pixel centers through the inverse quarter turn', () => {
  const source = image(2, ...red, ...green);
  expect(resample(source, [0, 1, -1, 0, 1, 0], { width: 1, height: 2 })).toEqual(image(1, ...red, ...green));
});

it('keeps red bright halfway to transparent blue and halfway outside the image', () => {
  const source = image(2, ...red, 0, 0, 255, 0);
  const output = resample(source, [1, 0, 0, 1, 0.5, 0], { width: 3, height: 1 });
  expect(output).toEqual(image(3, 255, 0, 0, 128, 255, 0, 0, 128, ...clear));
});

it('weights all four neighbors when scaling a square down to one pixel', () => {
  const source = image(2, ...red, ...green, 0, 0, 255, 255, ...clear);
  const output = resample(source, [0.5, 0, 0, 0.5, 0, 0], { width: 1, height: 1 });
  expect(output).toEqual(image(1, 85, 85, 85, 191));
});
