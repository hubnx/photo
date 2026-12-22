import { initializeCanvas, writePsd } from 'ag-psd';
import { beforeAll, expect, it, vi } from 'vitest';
import { decodeDocument, readLayers } from './index';

function imageData(width: number, height: number, ...rgba: number[]): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  data.set(rgba);
  return { width, height, data } as ImageData;
}

beforeAll(() => {
  initializeCanvas(() => { throw new Error('Unexpected canvas allocation'); }, undefined, imageData);
});

const defaults = { name: '', left: 0, top: 0, opacity: 1, blendMode: 'normal', visible: true };

it('keeps duplicate names and sibling order through nested groups, including an empty group', () => {
  const pixels = imageData(2, 1, 23, 42, 19, 0, 8, 9, 10, 123);
  const bytes = writePsd({
    width: 4, height: 3,
    children: [
      { name: 'Z', opacity: 0 },
      { name: 'Outer', blendMode: 'pass through', children: [
        { name: 'Inner', children: [
          {
            name: 'Z', left: -1, top: -2, opacity: 128 / 255, hidden: true,
            blendMode: 'multiply', imageData: pixels, id: 34, clipping: true,
          },
          {},
        ] },
        { name: 'Empty', children: [] },
      ] },
    ],
  });
  expect(readLayers(bytes)).toStrictEqual({
    width: 4, height: 3,
    layers: [
      { ...defaults, name: 'Z', opacity: 0, kind: 'pixels', pixels: null },
      { ...defaults, name: 'Outer', blendMode: 'pass through', kind: 'group', children: [
        { ...defaults, name: 'Inner', kind: 'group', children: [
          {
            name: 'Z', left: -1, top: -2, opacity: 128 / 255, visible: false,
            blendMode: 'multiply', kind: 'pixels', pixels,
          },
          { ...defaults, kind: 'pixels', pixels: null },
        ] },
        { ...defaults, name: 'Empty', kind: 'group', children: [] },
      ] },
    ],
  });
});

it('reads gray coverage in the mask bounds without applying it to layer pixels or changing the file', () => {
  const pixels = imageData(4, 1, 9, 8, 7, 255, 6, 5, 4, 127, 3, 2, 1, 0, 0, 1, 2, 255);
  const gray = imageData(3, 1, 0, 0, 0, 255, 127, 127, 127, 255, 255, 255, 255, 255);
  const flags = { left: -2, top: 1, defaultColor: 255, disabled: true, positionRelativeToLayer: true };
  const bytes = writePsd({
    width: 5, height: 2,
    children: [{ left: 1, top: -1, imageData: pixels, mask: { ...flags, imageData: gray } }],
  });
  const original = bytes.slice(0);
  expect(readLayers(bytes).layers).toStrictEqual([{
    ...defaults, left: 1, top: -1, kind: 'pixels', pixels,
    mask: { ...flags, width: 3, height: 1, values: new Uint8ClampedArray([0, 127, 255]) },
  }]);
  expect(new Uint8Array(bytes)).toEqual(new Uint8Array(original));
});

it('keeps a group mask with no samples and its outside color', () => {
  const bytes = writePsd({
    width: 1, height: 1,
    children: [{ children: [], mask: { defaultColor: 255, disabled: true } }],
  });
  expect(readLayers(bytes).layers[0]?.mask).toStrictEqual({
    width: 0, height: 0, values: new Uint8ClampedArray(),
    left: 0, top: 0, defaultColor: 255, disabled: true, positionRelativeToLayer: false,
  });
});

it('keeps text, unrelated layers and the distinct composite in the native document', () => {
  const composite = imageData(1, 1, 90, 80, 70, 255);
  const pixels = imageData(1, 1, 1, 2, 3, 255);
  const bytes = writePsd({
    width: 1, height: 1, imageData: composite,
    children: [{ text: { text: 'Caption' } }, { name: 'Photo', imageData: pixels }],
  });
  expect(decodeDocument(bytes)).toMatchObject({
    imageData: composite,
    children: [{ text: { text: 'Caption' } }, { name: 'Photo', imageData: pixels }],
  });
  expect(readLayers(bytes)).toStrictEqual({
    width: 1, height: 1,
    layers: [
      { ...defaults, kind: 'pixels', pixels: null },
      { ...defaults, name: 'Photo', kind: 'pixels', pixels },
    ],
  });
});

it('keeps invalid text tokens out of logs during decoding', () => {
  const bytes = writePsd({ width: 1, height: 1, children: [{ text: { text: 'Caption' } }] });
  // Replace a whitespace byte with a token the text reader reports and skips.
  const offset = new TextDecoder('latin1').decode(bytes).indexOf('\t/EngineDict');
  expect(offset).toBeGreaterThan(0);
  new Uint8Array(bytes)[offset] = '?'.charCodeAt(0);
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    decodeDocument(bytes);
    expect(log.mock.calls.length).toBe(0);
    expect(console.log).toBe(log);
  } finally {
    log.mockRestore();
  }
});

// writePsd inserts a blank layer for an empty stack and always writes 8-bit RGB.
function compositeOnly({ depth = 8, mode = 3 } = {}) {
  const channels = mode === 1 ? 1 : 3;
  return new Uint8Array([
    56, 66, 80, 83, 0, 1, 0, 0, 0, 0, 0, 0, 0, channels,
    0, 0, 0, 1, 0, 0, 0, 1, 0, depth, 0, mode,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ...new Uint8Array(channels * depth / 8),
  ]).buffer;
}

it('leaves the layer list empty when only a composite exists', () => {
  expect(readLayers(compositeOnly())).toStrictEqual({ width: 1, height: 1, layers: [] });
});

it('rejects grayscale and higher depths even when the decoder returns pixels', () => {
  expect(() => decodeDocument(compositeOnly({ mode: 1 }))).toThrow('8-bit RGB');
  expect(() => decodeDocument(compositeOnly({ depth: 16 }))).toThrow('8-bit RGB');
});

it('propagates decoder errors for malformed bytes and restores logging', () => {
  const log = console.log;
  expect(() => readLayers(new ArrayBuffer(4))).toThrow('Invalid signature');
  expect(console.log).toBe(log);
});
