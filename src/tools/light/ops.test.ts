import { describe, expect, it } from 'vitest';
import { applyTable } from '../../adjust';
import { autoLight, lightStep, lightTable } from './ops';

const none = { brightness: 0, contrast: 0, exposure: 0 };
const at = (table: Uint8ClampedArray, ...values: number[]) => values.map((value) => table[value]);

describe('the table', () => {
  it('changes nothing at zero', () => {
    expect([...lightTable(null, none)]).toEqual(Array.from({ length: 256 }, (_, i) => i));
  });

  it('moves the middle with brightness and keeps black and white', () => {
    expect(at(lightTable(null, { ...none, brightness: 100 }), 0, 64, 128, 255)).toEqual([0, 128, 181, 255]);
    expect(at(lightTable(null, { ...none, brightness: -100 }), 0, 128, 255)).toEqual([0, 64, 255]);
  });

  it('bends into an S with more contrast, and draws straight to the middle with less', () => {
    expect(at(lightTable(null, { ...none, contrast: 100 }), 0, 64, 191, 255)).toEqual([0, 32, 223, 255]);
    expect(at(lightTable(null, { ...none, contrast: -100 }), 0, 100, 255)).toEqual([64, 114, 191]);
  });

  it('gives two stops of light at most, and rounds once, after the last step', () => {
    expect(at(lightTable(null, { ...none, exposure: 50 }), 128, 200)).toEqual([176, 255]);
    // Two stops down, then brighter: rounded in between, 5 would come out as 16 and 6 as 23.
    const both = lightTable(null, { brightness: 100, contrast: 0, exposure: -100 });
    expect(at(both, 4, 5, 6)).toEqual([16, 18, 20]);
    // Light that clips stays white, whatever comes after.
    expect(at(lightTable(null, { brightness: 100, contrast: 50, exposure: 100 }), 200, 255)).toEqual([255, 255]);
  });
});

describe('auto', () => {
  const row = (...pixels: number[][]) => ({ width: pixels.length, height: 1, data: new Uint8ClampedArray(pixels.flat()) });

  it('stretches all three channels alike, so the colours stay', () => {
    const picture = row([100, 50, 60, 255], [150, 200, 90, 255]);
    const levels = autoLight(picture)!;
    expect(levels).toMatchObject({ inBlack: 50, inWhite: 200, gamma: 1 });
    expect([...applyTable(picture, lightTable(levels, none)).data]).toEqual([85, 0, 17, 255, 170, 255, 68, 255]);
  });

  it('takes no notice of the clear pixels around a cut-out', () => {
    expect(autoLight(row([0, 0, 0, 0], [80, 80, 80, 128], [180, 180, 180, 255]))).toMatchObject({ inBlack: 80, inWhite: 180 });
    expect(autoLight(row([0, 0, 0, 0]))).toBeNull();
  });

  it('counts a colour that is the same everywhere with the value it has', () => {
    expect(autoLight(row([50, 100, 80, 255], [200, 100, 180, 255]))).toMatchObject({ inBlack: 50, inWhite: 200 });
    expect(autoLight(row([90, 30, 120, 255], [110, 30, 140, 255]))).toMatchObject({ inBlack: 30, inWhite: 140 });
  });

  it('leaves out half a percent at each end', () => {
    const picture = (strays: number) => row(...Array.from({ length: 400 }, (_, i) => Array(3).fill(i < strays ? 0 : i < 200 ? 60 : 190).concat(255)));
    expect(autoLight(picture(2))).toMatchObject({ inBlack: 60, inWhite: 190 });
    expect(autoLight(picture(3))).toMatchObject({ inBlack: 0, inWhite: 190 });
  });

  it('finds nothing in a picture that already runs from black to white, or is all one colour', () => {
    expect(autoLight(row([0, 0, 0, 255], [255, 255, 255, 255]))).toBeNull();
    expect(autoLight(row([200, 50, 50, 255], [200, 50, 50, 255]))).toBeNull();
  });
});

it('names the step by what it did', () => {
  expect(lightStep(true, none)).toBe('Auto light');
  expect(lightStep(false, { brightness: 20, contrast: -10, exposure: 0 })).toBe('Brightness +20, Contrast -10');
  expect(lightStep(true, { ...none, exposure: 5 })).toBe('Auto light, Exposure +5');
});
