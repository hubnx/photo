import { expect, it } from 'vitest';
import { detectStraightenAngle, largestInscribedRect } from './index';

// A one-pixel transition from bright sky to dark ground along the line's normal.
function scene(width: number, height: number, degrees: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  const radians = degrees * Math.PI / 180;
  const s = Math.sin(radians), c = Math.cos(radians);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const distance = (y - height / 2) * c - (x - width / 2) * s;
      const gray = 40 + 180 * Math.max(0, Math.min(1, 0.5 - distance));
      data.set([gray, gray, gray, 255], 4 * (y * width + x));
    }
  }
  return { width, height, data };
}

it('leaves a flat grey image untouched and returns zero', () => {
  const image = scene(120, 80, 0);
  image.data.fill(128);
  const original = image.data.slice();
  expect(detectStraightenAngle(image)).toBe(0);
  expect(image.data).toEqual(original);
});

it('returns zero without an interior for the Sobel kernel', () => {
  expect(detectStraightenAngle(scene(2, 80, 6))).toBe(0);
  expect(detectStraightenAngle(scene(120, 2, 6))).toBe(0);
});

it.each([
  [6, -6, 0.5],
  [-4, 4, 0.5],
  [0, 0, 0.3],
])('corrects a horizon tilted by %i°', (angle, expected, tolerance) => {
  const correction = detectStraightenAngle(scene(120, 80, angle));
  expect(Math.abs(correction - expected)).toBeLessThanOrEqual(tolerance);
});

it('corrects a vertical edge tilted 5° clockwise', () => {
  const correction = detectStraightenAngle(scene(100, 100, 95));
  expect(Math.abs(correction + 5)).toBeLessThanOrEqual(0.5);
});

it('prefers a continuous horizon over more votes from scattered level strokes', () => {
  const image = scene(240, 180, 6);
  for (let y = 6; y <= 66; y += 10) {
    for (let x = 20; x < 50; x++) {
      image.data.set([40, 40, 40, 255], (y * image.width + x) * 4);
    }
  }
  expect(Math.abs(detectStraightenAngle(image) + 6)).toBeLessThanOrEqual(0.5);
});

it('preserves tilt across downsampling with partial boxes at the edges', () => {
  const correction = detectStraightenAngle(scene(601, 401, -8));
  expect(Math.abs(correction - 8)).toBeLessThanOrEqual(0.5);
});

it.each([
  [1801, 1272, 25],
  [1272, 1801, 65],
])('keeps a steep edge out of range with a partial box in %i × %i', (width, height, angle) => {
  expect(detectStraightenAngle(scene(width, height, angle))).toBe(0);
});

it('ignores steep lines outside the default or requested range', () => {
  expect(detectStraightenAngle(scene(120, 80, 25))).toBe(0);
  expect(detectStraightenAngle(scene(120, 80, 10), { maxAngle: 3 })).toBe(0);
});

it.each([
  [100, 100, 0, 0, 0, 100, 100],
  [100, 100, 45, 15, 15, 70, 70],
  [1, 100, 10, 0.5, 49, 0, 2],
  [100, 1, 10, 49, 0.5, 2, 0],
  [200, 100, 10, 5, 17, 190, 66],
  [200, 100, -10, 5, 17, 190, 66],
  [200, 100, 30, 50, 22, 100, 56],
  [100, 200, 10, 17, 5, 66, 190],
  [200, 100, 80, 67, -45, 66, 190],
  [201, 100, 90, 51, -50, 99, 200],
  [100, 200, 330, 22, 50, 56, 100],
])('fits the centered crop inside %i × %i rotated by %i°', (width, height, angle, x, y, w, h) => {
  const crop = largestInscribedRect(width, height, angle);
  expect(crop).toEqual({ x, y, width: w, height: h });

  const back = -angle * Math.PI / 180;
  const s = Math.sin(back), c = Math.cos(back);
  for (const cornerX of [crop.x, crop.x + crop.width]) {
    for (const cornerY of [crop.y, crop.y + crop.height]) {
      const dx = cornerX - width / 2, dy = cornerY - height / 2;
      expect(Math.abs(dx * c - dy * s)).toBeLessThanOrEqual(width / 2 + 1e-6);
      expect(Math.abs(dx * s + dy * c)).toBeLessThanOrEqual(height / 2 + 1e-6);
    }
  }
});
