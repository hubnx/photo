import { expect, it } from 'vitest';
import { createStroke, dabs, paintImage, paintMask } from './index';

function mask(width: number, height = 1) {
  return { width, height, values: new Uint8ClampedArray(width * height) };
}

const add = { mode: 'add', opacity: 1, flow: 1 } as const;
const point = { x: 0, y: 0 };
const dot = dabs([point], { size: 1 });

it('spaces dabs by 15% of the diameter and interpolates pressure along a line', () => {
  const line = dabs([{ ...point, pressure: 0 }, { x: 12, y: 0, pressure: 1 }], { size: 20 });
  expect(line.map(dab => dab.x)).toEqual([0, 3, 6, 9, 12]);
  expect(line.map(dab => dab.pressure)).toEqual([0, 0.25, 0.5, 0.75, 1]);
  expect(line.map(dab => dab.radius)).toEqual([0, 2.5, 5, 7.5, 10]);
  expect(paintMask(mask(1), [line[0]!], add, createStroke({ size: 20 })).changed).toBeNull();
});

it('keeps the final evenly spaced dab when a line arrives one pixel at a time', () => {
  const samples = Array.from({ length: 22 }, (_, x) => ({ x, y: 0 }));
  const line = dabs(samples, { size: 7 });
  expect(line).toHaveLength(21);
  expect(line.at(-1)?.x).toBe(21);
});

it('places a fractional step at the endpoint before the stroke ends', () => {
  const stroke = createStroke({ size: 6, spacing: 0.1 });
  stroke.add(point);
  const batch = stroke.add({ x: 3, y: 0 });
  expect(batch).toHaveLength(5);
  expect(batch.at(-1)?.x).toBe(3);
  expect(stroke.end()).toEqual([]);
});

it('fully paints the endpoint edge with or without a sample just before it', () => {
  function edge(xs: number[]) {
    const stroke = createStroke({ size: 18 });
    const line = xs.flatMap(x => stroke.add({ x, y: 0 }));
    return paintMask(mask(64), line, add, stroke).mask.values[63];
  }
  expect(edge([0, 53, 54])).toBe(255);
  expect(edge([0, 54])).toBe(255);
});

it('finishes only tails longer than half a step, using the last pressure', () => {
  const brush = { size: 4, spacing: 0.5 };
  const stroke = createStroke(brush);
  const last = { x: 3.5, y: 0, pressure: 0.5 };
  const batches = [point, last].flatMap(stroke.add);
  const tail = stroke.end();
  expect(tail).toEqual([{ ...last, radius: 1, hardness: 1 }]);
  expect(dabs([point, last], brush)).toEqual([...batches, ...tail]);
  expect(dabs([point, { x: 3, y: 0 }], brush).map(dab => dab.x)).toEqual([0, 2]);
});

it('carries unused distance around corners and resets after a stroke', () => {
  const brush = { size: 10, spacing: 0.5 };
  const samples = [point, { x: 3, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 8 }];
  const stroke = createStroke(brush);
  const batches = samples.map(stroke.add);
  expect(batches.map(batch => batch.length)).toEqual([1, 0, 0, 2]);
  expect(batches.flat()).toEqual(dabs(samples, brush));
  expect(batches.flat().map(({ x, y }) => [x, y])).toEqual([[0, 0], [3, 2], [3, 7]]);
  stroke.end();
  expect(stroke.add(point)).toEqual(batches[0]);
});

it('has a flat hard core and a smooth falloff to the edge', () => {
  function profile(hardness: number) {
    const stroke = createStroke({ size: 8, hardness });
    const line = paintMask(mask(6), stroke.add(point), add, stroke);
    return [...line.mask.values];
  }
  expect(profile(1)).toEqual([255, 255, 255, 255, 255, 0]);
  expect(profile(0.5)).toEqual([255, 255, 255, 128, 0, 0]);
  expect(profile(0)).toEqual([255, 215, 128, 40, 0, 0]);
});

it('builds flow up to the stroke opacity and erases from the original mask', () => {
  const source = mask(1);
  const options = { ...add, flow: 0.5, opacity: 0.5 };
  const brush = { size: 1 };
  const many = Array.from({ length: 30 }, () => dot[0]!);
  expect(paintMask(source, dot, options, createStroke(brush)).mask.values[0]).toBe(64);
  expect(paintMask(source, [...dot, ...dot], options, createStroke(brush)).mask.values[0]).toBe(96);
  const result = paintMask(source, many, options, createStroke(brush)).mask;
  expect(result.values[0]).toBe(128);
  expect(source.values[0]).toBe(0);
  expect(paintMask(result, many, { ...options, mode: 'erase' }, createStroke(brush)).mask.values[0]).toBe(64);
  expect(result.values[0]).toBe(128);
});

it('caps overlapping mask batches at one stroke opacity until the next stroke', () => {
  const stroke = createStroke({ size: 2, spacing: 0.5 });
  const options = { ...add, opacity: 0.5 };
  const first = paintMask(mask(1), stroke.add(point), options, stroke);
  const second = paintMask(first.mask, stroke.add({ x: 1, y: 0 }), options, stroke);
  expect(second.mask.values[0]).toBe(128);
  expect(second.changed).toBeNull();
  stroke.end();
  expect(paintMask(second.mask, stroke.add(point), options, stroke).mask.values[0]).toBe(192);
});

it('builds image flow from the original pixels through the final batch', () => {
  const stroke = createStroke({ size: 4, spacing: 0.5 });
  const options = { mode: 'paint', colour: [255, 0, 0], opacity: 0.5, flow: 0.5 } as const;
  const image = { width: 1, height: 1, data: new Uint8ClampedArray(4) };
  const first = paintImage(image, stroke.add(point), options, stroke);
  stroke.add({ x: 1.5, y: 0 });
  const second = paintImage(first.image, stroke.end(), options, stroke);
  expect(first.image.data[3]).toBe(64);
  expect(second.image.data[3]).toBe(96);
});

it('clips round dabs and reports only the bounds of changed bytes', () => {
  const source = mask(6, 5);
  source.values[2 * 6 + 2] = 255;
  const stroke = createStroke({ size: 4 });
  const edge = stroke.add({ x: 0, y: 2 });
  const { mask: result, changed } = paintMask(source, edge, add, stroke);
  expect([...result.values.keys()].filter(i => result.values[i] !== source.values[i]))
    .toEqual([0, 6, 7, 12, 13, 18, 19, 24]);
  expect(changed).toEqual({ x: 0, y: 0, width: 2, height: 5 });
  expect(paintMask(result, edge, add, createStroke({ size: 4 })).changed).toBeNull();
});

it('keeps coverage independent across distant pixels of a large picture', () => {
  const points = [dot[0]!, { ...dot[0]!, x: 4096 }];
  const { mask: result, changed } = paintMask(mask(4097), points, { ...add, flow: 0.5 }, createStroke({ size: 1 }));
  expect(result.values[0]).toBe(128);
  expect(result.values[4096]).toBe(128);
  expect(changed).toEqual({ x: 0, y: 0, width: 4097, height: 1 });
});

it('composites straight RGBA once per stroke and erases only alpha', () => {
  const data = new Uint8ClampedArray([0, 0, 255, 0, 0, 0, 255, 128, 255, 0, 0, 255]);
  const source = { width: 3, height: 1, data };
  const line = dabs([point, { x: 2, y: 0 }], { size: 3 });
  const options = { mode: 'paint', colour: [255, 0, 0], opacity: 0.5, flow: 1 } as const;
  const { image, changed } = paintImage(source, line, options, createStroke({ size: 3 }));
  expect([...image.data]).toEqual([255, 0, 0, 128, 170, 0, 85, 192, 255, 0, 0, 255]);
  expect(changed).toEqual({ x: 0, y: 0, width: 2, height: 1 });
  const erased = paintImage(source, line, { ...options, mode: 'erase' }, createStroke({ size: 3 }));
  expect([...erased.image.data]).toEqual([0, 0, 255, 0, 0, 0, 255, 64, 255, 0, 0, 128]);
  expect(erased.changed).toEqual({ x: 1, y: 0, width: 2, height: 1 });
  expect([...data]).toEqual([0, 0, 255, 0, 0, 0, 255, 128, 255, 0, 0, 255]);
});
