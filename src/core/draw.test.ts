import { expect, it, vi } from 'vitest';
import { drawPicture, isPixelated } from './draw';

it('draws only the part of the picture that the canvas shows', () => {
  const context = { drawImage: vi.fn() } as unknown as CanvasRenderingContext2D;
  const bitmap = { width: 100, height: 50 } as ImageBitmap;
  const draw = (canvas: { width: number; height: number }, left: number, top: number, size: number, zoom = size) => {
    drawPicture(canvas, context, bitmap, { left, top, width: 100 * size, height: 50 * size }, zoom);
    return vi.mocked(context.drawImage).mock.lastCall!.slice(1);
  };
  // All of it, at half its size.
  expect(draw({ width: 50, height: 25 }, 0, 0, 0.5)).toEqual([0, 0, 100, 50, 0, 0, 50, 25]);
  expect([context.imageSmoothingEnabled, context.imageSmoothingQuality]).toEqual([true, 'high']);
  // At 1000%, from the middle of the third pixel across and of the second one down, whose first halves lie outside.
  expect(draw({ width: 30, height: 20 }, -25, -15, 10)).toEqual([2, 1, 4, 3, -5, -5, 40, 30]);
  expect(context.imageSmoothingEnabled).toBe(false);
  // Its far corner, with room to spare.
  expect(draw({ width: 30, height: 20 }, -985, -490, 10)).toEqual([98, 49, 2, 1, -5, 0, 20, 10]);
});

it('shows single pixels only above 400%, also when 400% comes out a digit over', () => {
  expect([4, 4.000000000000001, 4.01].map(isPixelated)).toEqual([false, false, true]);
});
