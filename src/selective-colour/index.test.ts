import { describe, expect, it, vi } from 'vitest';
import * as adjust from '../adjust';
import { replaceColour, selectiveColour } from './index';

function image(...bytes: number[]) {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

it('returns independent, byte-identical copies for empty or zero shifts', () => {
  const source = image(38, 204, 17, 0, 255, 32, 96, 119);
  const original = source.data.slice();
  for (const result of [
    selectiveColour(source, { method: 'relative', families: {} }),
    selectiveColour(source, { method: 'absolute', families: { greens: { cyan: 0 }, reds: {} } }),
    replaceColour(source, { target: [38, 204, 17], tolerance: 255 }),
  ]) {
    expect(result).not.toBe(source);
    expect(result.data).not.toBe(source.data);
    expect(result).toEqual(source);
  }
  expect(source.data).toEqual(original);
});

describe('selectiveColour', () => {
  it('skips an undefined family and still applies the others', () => {
    const families = { reds: undefined, yellows: { magenta: 100 } };
    expect(selectiveColour(image(255, 255, 0, 17), { method: 'absolute', families }))
      .toEqual(image(255, 0, 0, 17));
  });

  it('scales existing magenta ink in relative mode and adds percentage points in absolute mode', () => {
    const grey = image(128, 128, 128, 255);
    const families = { neutrals: { magenta: 20 } };
    expect(selectiveColour(grey, { method: 'relative', families })).toEqual(image(128, 103, 128, 255));
    expect(selectiveColour(grey, { method: 'absolute', families })).toEqual(image(128, 77, 128, 255));
    expect(grey).toEqual(image(128, 128, 128, 255));
  });

  it('tints pure white only in absolute mode', () => {
    const white = image(255, 255, 255, 255);
    const families = { whites: { cyan: 50 } };
    expect(selectiveColour(white, { method: 'relative', families })).toEqual(white);
    expect(selectiveColour(white, { method: 'absolute', families })).toEqual(image(128, 255, 255, 255));
  });

  it('isolates reds from blues and preserves both alpha values', () => {
    const source = image(255, 0, 0, 17, 0, 0, 255, 19);
    expect(selectiveColour(source, { method: 'absolute', families: { reds: { cyan: 100 } } }))
      .toEqual(image(0, 0, 0, 17, 0, 0, 255, 19));
  });

  it('distinguishes green and blue peaks from cyan and magenta channel minima', () => {
    const source = image(0, 255, 0, 1, 0, 0, 255, 2, 0, 255, 255, 3, 255, 0, 255, 4);
    const families = {
      greens: { black: 20 }, blues: { black: 40 }, cyans: { black: 60 }, magentas: { black: 80 },
    };
    expect(selectiveColour(source, { method: 'absolute', families }))
      .toEqual(image(0, 204, 0, 1, 0, 0, 153, 2, 0, 102, 102, 3, 51, 0, 51, 4));
  });

  it('removes black ink from all three channels', () => {
    expect(selectiveColour(image(0, 0, 0, 255), { method: 'absolute', families: { blacks: { black: -50 } } }))
      .toEqual(image(128, 128, 128, 255));
  });

  it.each(['relative', 'absolute'] as const)('clamps black before the %s colour shift', method => {
    const families = { blacks: { black: 100, yellow: -50 } };
    expect(selectiveColour(image(64, 64, 64, 9), { method, families })).toEqual(image(32, 32, 96, 9));
  });

  it('keeps original family weights while applying successive shifts to the current colour', () => {
    const families = { reds: { magenta: 100 }, yellows: { magenta: -100 } };
    expect(selectiveColour(image(255, 128, 0, 20), { method: 'absolute', families }))
      .toEqual(image(255, 160, 0, 20));
  });

  it('applies reds before yellows even when yellows are supplied first', () => {
    const families = { yellows: { magenta: -100 }, reds: { magenta: 100 } };
    expect(selectiveColour(image(255, 128, 0, 20), { method: 'absolute', families }))
      .toEqual(image(255, 160, 0, 20));
  });
});

describe('replaceColour', () => {
  it('batches distinct colours at the same distance and preserves their order and alpha', ({ onTestFinished }) => {
    const source = { width: 33, height: 1, data: new Uint8ClampedArray(33 * 4) };
    for (let i = 0; i < source.width; i++) {
      source.data[4 * i + i % 3] = 240;
      source.data[4 * i + 3] = i;
    }
    const expected = adjust.hueSaturation(source, { hue: 60, saturation: 0, lightness: 0 });
    const calls = vi.spyOn(adjust, 'hueSaturation');
    onTestFinished(() => { calls.mockRestore(); });
    expect(replaceColour(source, { target: [120, 120, 120], tolerance: 240, hue: 120 })).toEqual(expected);
    expect(calls.mock.calls.length).toBeLessThanOrEqual(3);
  });

  it('rotates the target fully, eases the hue inside tolerance and stops at the edge', () => {
    const source = image(240, 0, 0, 33, 0, 0, 240, 44, 230, 10, 10, 55, 200, 40, 40, 66);
    const original = source.data.slice();
    const result = replaceColour(source, { target: [240, 0, 0], tolerance: 40, hue: 120 });
    // At distance 10, smoothstep(0.75) gives a rotation of 101.25 degrees.
    expect(result).toEqual(image(0, 240, 0, 33, 0, 0, 240, 44, 79, 230, 10, 55, 200, 40, 40, 66));
    expect(source.data).toEqual(original);
  });

  it('at zero tolerance changes only exact RGB matches, independent of alpha', () => {
    const source = image(240, 0, 0, 0, 239, 0, 0, 1, 240, 0, 0, 2);
    expect(replaceColour(source, { target: [240, 0, 0], tolerance: 0, hue: -120 }))
      .toEqual(image(0, 0, 240, 0, 239, 0, 0, 1, 0, 0, 240, 2));
  });

  it('weights saturation and lightness by normalized Euclidean sRGB distance', () => {
    const source = image(110, 70, 40, 12);
    const result = replaceColour(source, {
      target: [100, 50, 20], tolerance: 2 * Math.sqrt(300), saturation: 80, lightness: -40,
    });
    expect(result).toEqual(adjust.hueSaturation(source, { hue: 0, saturation: 40, lightness: -20 }));
  });
});
