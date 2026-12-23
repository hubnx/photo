import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBitmap, fakePage, type FakeBitmap } from '../../../tests/helpers/fake-page';
import {
  cropResult, dragFrame, drawResult, fitFrame, frameBox, largestFrame, turnFrame, turnResult,
  wholeFrame, type Frame, type Matrix, type Size, type Turn,
} from './ops';

afterEach(() => { vi.unstubAllGlobals(); });

const TURNS: Turn[] = ['left', 'right', 'flip-across', 'flip-down'];
const wide: Size = { width: 400, height: 300 };
/** Where the frame's corners fall on the picture itself, before it was turned. */
const corners = ({ x, y, halfWidth, halfHeight }: Frame, { width, height }: Size, degrees: number) => {
  const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([across, down]) => {
    const [cx, cy] = [x + across! * halfWidth, y + down! * halfHeight];
    return [cx * cos + cy * sin + width / 2, cy * cos - cx * sin + height / 2] as const;
  });
};
const isInside = (frame: Frame, size: Size, degrees: number, by = 0) =>
  corners(frame, size, degrees).every(([x, y]) => x >= by && y >= by && x <= size.width - by && y <= size.height - by)
  && Math.abs(frame.x) + frame.halfWidth <= size.width / 2 + 1e-6 && Math.abs(frame.y) + frame.halfHeight <= size.height / 2 + 1e-6;

describe('the frame on a turned picture', () => {
  it('has no empty corner, keeps its shape, and is as large as it can be', () => {
    for (const size of [wide, { width: 90, height: 1200 }, { width: 5, height: 5 }]) {
      for (const degrees of [-45, -12.3, -0.1, 0, 0.4, 7, 30, 45]) {
        for (const ratio of [size.width / size.height, 1, 16 / 9, 2 / 3]) {
          const wanted = largestFrame(size, ratio);
          const frame = fitFrame(wanted, size, degrees);
          expect(isInside(frame, size, degrees, degrees === 0 ? 0 : 0.999)).toBe(true);
          expect(frame.halfWidth / frame.halfHeight).toBeCloseTo(ratio, 9);
          const larger = { ...frame, halfWidth: frame.halfWidth * 1.01, halfHeight: frame.halfHeight * 1.01 };
          expect(isInside(larger, size, degrees, degrees === 0 ? 0 : 1)).toBe(false);
        }
      }
    }
  });

  it('comes back as it was set when the picture turns back', () => {
    const wanted = { x: 100, y: 50, halfWidth: 90, halfHeight: 90 };
    expect(fitFrame(wanted, wide, 30).halfWidth).toBeLessThan(80);
    expect(fitFrame(wanted, wide, 0)).toEqual(wanted);
  });
});

it('takes all of a picture that was cut to the shape before', () => {
  for (const size of [wide, { width: 4032, height: 3024 }, { width: 101, height: 67 }, { width: 333, height: 1000 }]) {
    for (const ratio of [1, 16 / 9, 9 / 16, 4 / 3, 3 / 4, 3 / 2, 2 / 3]) {
      for (const degrees of [0, 7, -30.1]) {
        const { width, height } = frameBox(fitFrame(largestFrame(size, ratio), size, degrees), size, degrees);
        expect(frameBox(largestFrame({ width, height }, ratio), { width, height }, 0)).toEqual({ left: 0, top: 0, width, height });
      }
    }
  }
});

describe('a drag', () => {
  const all = largestFrame(wide);
  const box = (frame: Frame) => Object.values(frameBox(frame, wide, 0));

  it('moves the side it holds, and leaves the opposite one', () => {
    expect(box(dragFrame(all, 'w', 100, 999, null, wide, 0))).toEqual([100, 0, 300, 300]);
    expect(box(dragFrame(all, 'se', -100, -50, null, wide, 0))).toEqual([0, 0, 300, 250]);
    expect(box(dragFrame(all, 'nw', 999, 999, null, wide, 0))).toEqual([399, 299, 1, 1]);
  });

  it('stops at the picture\'s edges, and slides along them', () => {
    const small = dragFrame(all, 'se', -200, -100, null, wide, 0);
    expect(box(dragFrame(small, 'move', 999, 30, null, wide, 0))).toEqual([200, 30, 200, 200]);
    const atEdge = dragFrame(small, 'move', 999, 0, null, wide, 0);
    expect(box(dragFrame(atEdge, 'move', 5, 30, null, wide, 0))).toEqual([200, 30, 200, 200]);
    expect(box(dragFrame(small, 'se', 50, 999, null, wide, 0))).toEqual([0, 0, 250, 300]);
  });

  it('keeps its size as it is moved, and the opposite sides as it is made larger or smaller, also by parts of a pixel', () => {
    const start = { x: 0.3, y: -10.4, halfWidth: 50.2, halfHeight: 30.3 };
    const [left, top, width, height] = box(start) as [number, number, number, number];
    for (let by = 0; by < 3; by += 0.1) {
      expect(box(dragFrame(start, 'move', by, -by, null, wide, 0)).slice(2)).toEqual([width, height]);
      for (const ratio of [null, 4 / 3]) {
        const [x, y, w, h] = box(dragFrame(start, 'nw', by, by, ratio, wide, 0)) as [number, number, number, number];
        expect([x + w, y + h]).toEqual([left + width, top + height]);
        expect(box(dragFrame(start, 'se', by, by, ratio, wide, 0)).slice(0, 2)).toEqual([left, top]);
      }
    }
    // A turned picture is drawn anew anyway, with no whole pixels to keep to.
    expect([wholeFrame(start, wide, 10), wholeFrame(start, wide, 0).halfWidth]).toEqual([start, 50]);
  });

  it('goes to the nearest place inside a turned picture, so that it slides along its edges', () => {
    const small = { x: 0, y: 0, halfWidth: 30, halfHeight: 20 };
    for (const degrees of [-45, -10, 3, 30]) {
      for (const [dx, dy] of [[500, 0], [500, 90], [-200, 140], [60, -400], [-900, -900], [20, 10]] as const) {
        const { x, y } = dragFrame(small, 'move', dx, dy, null, wide, degrees);
        expect(isInside({ ...small, x, y }, wide, degrees, 0.999)).toBe(true);
        const far = Math.hypot(x - dx, y - dy);
        for (let across = -170; across <= 170; across += 5) {
          for (let down = -130; down <= 130; down += 5) {
            if (Math.hypot(across - dx, down - dy) < far - 1e-3) expect(isInside({ ...small, x: across, y: down }, wide, degrees, 1)).toBe(false);
          }
        }
      }
    }
  });

  it('keeps a locked shape from a corner, by the longer way of the two, and from a side', () => {
    const square = dragFrame(largestFrame(wide, 1), 'move', -999, 0, 1, wide, 0);
    expect(box(square)).toEqual([0, 0, 300, 300]);
    expect(box(dragFrame(square, 'se', -10, -120, 1, wide, 0))).toEqual([0, 0, 180, 180]);
    expect(box(dragFrame(square, 'nw', 100, 0, 1, wide, 0))).toEqual([100, 100, 200, 200]);
    // From a side the other two give way alike.
    expect(box(dragFrame(square, 's', 0, -100, 1, wide, 0))).toEqual([50, 0, 200, 200]);
    // Out again: as far as the nearest edge, and still a square.
    expect(box(dragFrame(dragFrame(square, 'se', -100, 0, 1, wide, 0), 'se', 999, 0, 1, wide, 0))).toEqual([0, 0, 300, 300]);
    expect(box(dragFrame(largestFrame(wide, 2), 'se', -999, -999, 2, wide, 0)).slice(2)).toEqual([2, 1]);
  });

  it('never leaves a turned picture', () => {
    for (const degrees of [-30, 4, 45]) {
      let frame = fitFrame(all, wide, degrees);
      for (const [handle, dx, dy] of [['se', -90, -70], ['move', 500, -500], ['nw', -400, 20], ['e', 900, 0], ['move', -30, 800]] as const) {
        frame = dragFrame(frame, handle, dx, dy, null, wide, degrees);
        expect(isInside(frame, wide, degrees, 0.999)).toBe(true);
      }
    }
    // On its corner a picture has room for a narrow frame beyond its own place on the stage, where nobody could reach it.
    const small = { x: 0, y: 0, halfWidth: 10, halfHeight: 10 };
    expect(dragFrame(small, 's', 0, 999, null, wide, 45)).toMatchObject({ y: 70, halfHeight: 80 });
    expect(dragFrame(small, 'e', 999, 0, null, { width: 300, height: 400 }, 45)).toMatchObject({ x: 70, halfWidth: 80 });
  });
});

describe('what Apply and the turns make', () => {
  // Six pixels, each its own: 1 2 3 over 4 5 6.
  const picture = () => fakeBitmap(3, 2, new Uint8ClampedArray([1, 2, 3, 4, 5, 6].flatMap((value) => [value, 0, 0, 255])));
  const rows = (bitmap: ImageBitmap) => {
    const values = [...(bitmap as FakeBitmap).data].filter((_, i) => i % 4 === 0);
    return Array.from({ length: bitmap.height }, (_, y) => values.slice(y * bitmap.width, (y + 1) * bitmap.width));
  };

  it('are the picture turned or mirrored, pixel for pixel', () => {
    fakePage();
    expect(TURNS.map((turn) => rows(drawResult(picture(), turnResult({ width: 3, height: 2 }, turn))))).toEqual([
      [[3, 6], [2, 5], [1, 4]], [[4, 1], [5, 2], [6, 3]], [[3, 2, 1], [6, 5, 4]], [[4, 5, 6], [1, 2, 3]],
    ]);
  });

  it('is the part inside the frame, pixel for pixel while the picture lies straight', () => {
    fakePage();
    const frame = { x: 0.4, y: 0.6, halfWidth: 1, halfHeight: 0.4 }; // its edges at 0.9, 2.9 and 1.2, 2
    expect(frameBox(frame, { width: 3, height: 2 }, 0)).toEqual({ left: 1, top: 1, width: 2, height: 1 });
    expect(rows(drawResult(picture(), cropResult(frame, { width: 3, height: 2 }, 0)))).toEqual([[5, 6]]);
  });

  it('keeps the same part of the picture when that is turned under the frame', () => {
    const after = ([a, b, c, d, e, f]: Matrix, [x, y]: readonly [number, number]) => [a * x + c * y + e, b * x + d * y + f] as const;
    for (const frame of [{ x: 40, y: -25, halfWidth: 80, halfHeight: 50 }, { x: 40.375, y: -25.3, halfWidth: 80.125, halfHeight: 50.15 }]) for (const turn of TURNS) {
      for (const degrees of [0, 10]) {
        const cut = cropResult(frame, wide, degrees);
        const turned = turnResult(wide, turn);
        const next = turnFrame(wholeFrame(frame, wide, degrees), degrees, turn);
        const cutAfter = cropResult(next.frame, turned, next.degrees);
        const turnedCut = turnResult(cut, turn);
        expect([cutAfter.width, cutAfter.height]).toEqual([turnedCut.width, turnedCut.height]);
        for (const point of [[0, 0], [130, 70]] as const) {
          const [x, y] = after(cutAfter.matrix, after(turned.matrix, point));
          const [wantX, wantY] = after(turnedCut.matrix, after(cut.matrix, point));
          expect(x).toBeCloseTo(wantX, 6);
          expect(y).toBeCloseTo(wantY, 6);
        }
      }
    }
  });
});
