import { expect, it } from 'vitest';
import {
  add, bounds, ellipse, feather, grow, intersect, invert, lasso, magicWand, rectangle, shrink, subtract,
  type Mask, type Pixels,
} from './index';

function area(mask: Mask) {
  let sum = 0;
  for (const value of mask.values) sum += value;
  return sum / 255;
}

function twoColorImage(): Pixels {
  // 20x10 blue image with two separate red rectangles: [2..6, 2..7] and [12..16, 2..7].
  const width = 20, height = 10;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const red = y >= 2 && y < 8 && ((x >= 2 && x < 7) || (x >= 12 && x < 17));
      const o = (y * width + x) * 4;
      data[o] = red ? 220 : 20;
      data[o + 1] = 40;
      data[o + 2] = red ? 30 : 210;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

it('builds rectangle and ellipse masks with areas within 1% of the maths and anti-aliased ellipse edges', () => {
  const rect = rectangle(120, 100, { x: 15, y: 20, width: 50, height: 40 });
  expect(Math.abs(area(rect) - 2000) / 2000).toBeLessThan(0.01);

  const circle = ellipse(120, 120, { x: 10, y: 10, width: 100, height: 100 });
  const circleMath = Math.PI * 50 * 50;
  expect(Math.abs(area(circle) - circleMath) / circleMath).toBeLessThan(0.01);
  expect(Array.from(circle.values).some(v => v > 0 && v < 255)).toBe(true);

  const oval = ellipse(120, 100, { x: 10, y: 15, width: 80, height: 50 });
  const ovalMath = Math.PI * 40 * 25;
  expect(Math.abs(area(oval) - ovalMath) / ovalMath).toBeLessThan(0.01);

  for (const [w, h] of [[100, 1], [1, 100], [1, 1], [100, 2], [2, 100]] as const) {
    const thin = ellipse(w + 4, h + 4, { x: 2, y: 2, width: w, height: h });
    const mathArea = Math.PI * (w / 2) * (h / 2);
    expect(Math.abs(area(thin) - mathArea) / mathArea).toBeLessThan(0.02);
  }
});

it('matches rectangle when lasso traces a square and obeys the even-odd rule', () => {
  const rect = rectangle(60, 60, { x: 10, y: 15, width: 25, height: 25 });
  const poly = lasso(60, 60, [
    { x: 10, y: 15 }, { x: 35, y: 15 }, { x: 35, y: 40 }, { x: 10, y: 40 },
  ]);
  expect(poly).toEqual(rect);

  // Diagonal triangle is anti-aliased and matches half-area within 1%.
  const tri = lasso(60, 60, [{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 10, y: 50 }]);
  expect(Math.abs(area(tri) - 800) / 800).toBeLessThan(0.01);
  expect(Array.from(tri.values).some(v => v > 0 && v < 255)).toBe(true);

  // Five-pointed star: center has winding 2, so even-odd leaves it hollow while a point is filled.
  const star = Array.from({ length: 5 }, (_, i) => {
    const angle = (i * 4 * Math.PI) / 5 - Math.PI / 2;
    return { x: 30 + 25 * Math.cos(angle), y: 30 + 25 * Math.sin(angle) };
  });
  const starMask = lasso(60, 60, star);
  expect(starMask.values[30 * 60 + 30]).toBe(0);
  expect(starMask.values[10 * 60 + 30]).toBe(255);
});

it('selects one region contiguously or every matching pixel non-contiguously with magicWand', () => {
  const image = twoColorImage();
  const original = image.data.slice();

  const one = magicWand(image, { x: 3, y: 4 }, { tolerance: 10, contiguous: true, sampleAll: false });
  expect(area(one)).toBe(30);
  expect(bounds(one)).toEqual({ x: 2, y: 2, width: 5, height: 6 });

  const all = magicWand(image, { x: 3, y: 4 }, { tolerance: 10, contiguous: false, sampleAll: false });
  expect(area(all)).toBe(60);
  expect(bounds(all)).toEqual({ x: 2, y: 2, width: 15, height: 6 });
  expect(image.data).toEqual(original);
});

it('samples the composite image only when sampleAll is true', () => {
  const active = twoColorImage();
  // Composite adds a red bridge across x = 7..11, y = 4..5 (10 px) from another layer.
  const composite: Pixels = { width: active.width, height: active.height, data: active.data.slice() };
  for (let y = 4; y < 6; y++) {
    for (let x = 7; x < 12; x++) {
      const o = (y * composite.width + x) * 4;
      composite.data[o] = 220;
      composite.data[o + 1] = 40;
      composite.data[o + 2] = 30;
      composite.data[o + 3] = 255;
    }
  }
  const compositeSnapshot = composite.data.slice();

  const activeContiguous = magicWand(active, { x: 3, y: 4 }, { tolerance: 10, contiguous: true, sampleAll: false, composite });
  const allContiguous = magicWand(active, { x: 3, y: 4 }, { tolerance: 10, contiguous: true, sampleAll: true, composite });
  expect(area(activeContiguous)).toBe(30);
  expect(bounds(activeContiguous)).toEqual({ x: 2, y: 2, width: 5, height: 6 });
  expect(area(allContiguous)).toBe(70);
  expect(bounds(allContiguous)).toEqual({ x: 2, y: 2, width: 15, height: 6 });

  const activeGlobal = magicWand(active, { x: 3, y: 4 }, { tolerance: 10, contiguous: false, sampleAll: false, composite });
  const allGlobal = magicWand(active, { x: 3, y: 4 }, { tolerance: 10, contiguous: false, sampleAll: true, composite });
  expect(area(activeGlobal)).toBe(60);
  expect(area(allGlobal)).toBe(70);
  expect(composite.data).toEqual(compositeSnapshot);
});

it('treats magicWand tolerance as an inclusive channel boundary', () => {
  // 5x1 strip: seed (100,100,100,255), +10 in R, -10 in R, +11 in R, -11 in A.
  const data = new Uint8ClampedArray([
    100, 100, 100, 255,
    110, 100, 100, 255,
    90, 100, 100, 255,
    111, 100, 100, 255,
    100, 100, 100, 244,
  ]);
  const strip: Pixels = { width: 5, height: 1, data };
  const mask = magicWand(strip, { x: 0, y: 0 }, { tolerance: 10, contiguous: false });
  expect(Array.from(mask.values)).toEqual([255, 255, 255, 0, 0]);
});

it('recovers a square after grow then shrink by the same distance', () => {
  const start = rectangle(80, 80, { x: 25, y: 25, width: 30, height: 30 });
  const snapshot = start.values.slice();
  const grown = grow(start, 6);
  expect(bounds(grown)).toEqual({ x: 19, y: 19, width: 42, height: 42 });
  expect(bounds(shrink(start, 6))).toEqual({ x: 31, y: 31, width: 18, height: 18 });

  const restored = shrink(grown, 6);
  let diff = 0;
  for (let i = 0; i < start.values.length; i++) if (restored.values[i] !== start.values[i]) diff++;
  expect(diff / area(start)).toBeLessThan(0.01);
  expect(start.values).toEqual(snapshot);
});

it('treats pixels outside the image as unselected when shrinking at the borders', () => {
  const square = rectangle(10, 10, { x: 1, y: 1, width: 8, height: 8 });
  const grown = grow(square, 1);
  expect(area(grown)).toBe(96);

  const restored = shrink(grown, 1);
  expect(area(restored)).toBe(64);
  expect(restored).toEqual(square);

  const full = rectangle(10, 10, { x: 0, y: 0, width: 10, height: 10 });
  expect(shrink(full, 1)).toEqual(square);
});

it('keeps the highest coverage across three-way distance ties in any orientation', () => {
  const base = [
    0, 1, 0,
    255, 0, 0,
    0, 1, 0,
  ];
  const rotate90 = (grid: number[]) =>
    Array.from({ length: 9 }, (_, i) => {
      const x = i % 3, y = Math.floor(i / 3);
      return grid[(2 - x) * 3 + y]!;
    });
  let grid = base;
  for (let turn = 0; turn < 4; turn++) {
    const grown = grow({ width: 3, height: 3, values: new Uint8ClampedArray(grid) }, 1);
    expect(grown.values[4]).toBe(255);
    grid = rotate90(grid);
  }
});

it('preserves soft coverage when growing and shrinking feathered selections', () => {
  const single = rectangle(11, 11, { x: 5, y: 5, width: 1, height: 1 });
  const featheredSingle = feather(single, 1);
  expect(Math.max(...featheredSingle.values)).toBeLessThan(128);

  const grownSingle = grow(featheredSingle, 1);
  expect(area(grownSingle)).toBeGreaterThan(area(featheredSingle));
  for (let i = 0; i < featheredSingle.values.length; i++) {
    if (featheredSingle.values[i]! > 0) expect(grownSingle.values[i]).toBe(featheredSingle.values[i]);
  }
  expect(shrink(grownSingle, 1)).toEqual(featheredSingle);

  const softSquare = feather(rectangle(30, 30, { x: 10, y: 10, width: 10, height: 10 }), 2);
  const shrunkSquare = shrink(softSquare, 2);
  expect(Array.from(shrunkSquare.values).some(v => v > 0 && v < 128)).toBe(true);
  for (let i = 0; i < softSquare.values.length; i++) {
    if (shrunkSquare.values[i]! > 0) expect(shrunkSquare.values[i]).toBe(softSquare.values[i]);
  }
});

it('feathers edges smoothly, inverts as an involution, combines masks and computes bounds', () => {
  const a = rectangle(40, 40, { x: 8, y: 8, width: 16, height: 16 });
  const b = rectangle(40, 40, { x: 16, y: 8, width: 16, height: 16 });

  const soft = feather(a, 3);
  expect(soft.values).not.toBe(a.values);
  expect(soft.values[16 * 40 + 16]).toBe(255);
  expect(soft.values[8 * 40 + 8]!).toBeGreaterThan(0);
  expect(soft.values[8 * 40 + 8]!).toBeLessThan(255);

  const twice = invert(invert(soft));
  expect(twice.values).not.toBe(soft.values);
  expect(twice).toEqual(soft);

  expect(area(add(a, b))).toBe(24 * 16);
  expect(area(subtract(a, b))).toBe(8 * 16);
  expect(area(intersect(a, b))).toBe(8 * 16);

  expect(bounds(a)).toEqual({ x: 8, y: 8, width: 16, height: 16 });
  expect(bounds(subtract(a, a))).toBeNull();
});
