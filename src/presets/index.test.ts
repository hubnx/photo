import { expect, it } from 'vitest';
import { curves, exposure, hueSaturation, levels, vibrance, whiteBalance } from '../adjust';
import { CubeError } from '../looks';
import { applyPreset, loadPreset, starterPresets, type Preset } from './index';

function pixels(...bytes: number[]) {
  return { width: bytes.length / 4, height: 1, data: new Uint8ClampedArray(bytes) };
}

function load(...steps: Preset['steps']) {
  return loadPreset(JSON.stringify({ version: 1, name: 'Test', steps }));
}

const chart = pixels(0, 0, 0, 255, 150, 100, 100, 42, 20, 140, 200, 128, 240, 230, 220, 0);
const tone = { inBlack: 10, inWhite: 235, gamma: 1.2, outBlack: 5, outWhite: 255 };
const colors = { hue: -180, saturation: 24, lightness: -10 };
const balance = { temperature: 40, tint: -20 };
const points = [[0, 12], [100, 150], [255, 255]] as const;

it('loads eight uniquely named starters with distinct effects and preserves the source and alpha', () => {
  const original = chart.data.slice();
  const effects = new Set([original.join()]);
  expect(starterPresets).toHaveLength(8);
  expect(new Set(starterPresets.map(preset => preset.name)).size).toBe(8);
  for (const preset of starterPresets) {
    const loaded = loadPreset(JSON.stringify(preset));
    expect(loaded.name).toBe(preset.name);
    const result = applyPreset(chart, loaded);
    expect(result.data).not.toBe(chart.data);
    expect(chart.data).toEqual(original);
    for (let i = 3; i < original.length; i += 4) expect(result.data[i]).toBe(original[i]);
    const effect = result.data.join();
    expect(effects.has(effect), preset.name).toBe(false);
    effects.add(effect);
  }
});

it('matches each adjustment applied directly', () => {
  expect(applyPreset(chart, load({ kind: 'exposure', value: -0.5 }))).toEqual(exposure(chart, -0.5));
  expect(applyPreset(chart, load({ kind: 'vibrance', value: 100 }))).toEqual(vibrance(chart, 100));
  expect(applyPreset(chart, load({ kind: 'whiteBalance', value: balance }))).toEqual(whiteBalance(chart, balance));
  expect(applyPreset(chart, load({ kind: 'hueSaturation', value: colors }))).toEqual(hueSaturation(chart, colors));
  expect(applyPreset(chart, load({ kind: 'curves', value: points }))).toEqual(curves(chart, points));
  expect(applyPreset(chart, load({ kind: 'levels', value: tone }))).toEqual(levels(chart, tone));
});

const oneStop = { kind: 'exposure', value: 1 } as const;
const recipe = { version: 1, name: 'One stop', steps: [oneStop] };

it('applies one stop in linear light and ignores unrelated fields', () => {
  const preset = loadPreset(JSON.stringify({ ...recipe, note: 'test', steps: [{ ...oneStop, unit: 'EV' }] }));
  expect(applyPreset(pixels(4, 128, 200, 42), preset)).toEqual(pixels(8, 176, 255, 42));
});

it('runs repeated adjustments separately, including intermediate clipping', () => {
  const preset = load(oneStop, { kind: 'exposure', value: -1 });
  expect(applyPreset(chart, preset)).toEqual(exposure(exposure(chart, 1), -1));
});

const swap = {
  kind: 'cube', strength: 1,
  text: [
    'LUT_3D_SIZE 2',
    '0 0 0', '0 0 1', '0 1 0', '0 1 1',
    '1 0 0', '1 0 1', '1 1 0', '1 1 1',
  ].join('\n'),
} as const;

it('turns gray cool or warm depending on when red and blue swap', () => {
  const gray = pixels(128, 128, 128, 9);
  const warm = { kind: 'whiteBalance', value: { temperature: 100, tint: 0 } } as const;
  expect(applyPreset(gray, load(warm, swap))).toEqual(pixels(92, 128, 176, 9));
  expect(applyPreset(gray, load(swap, warm))).toEqual(pixels(176, 128, 92, 9));
});

it('reuses a loaded cube across images and respects partial and zero strength', () => {
  const half = load({ ...swap, strength: 0.5 });
  expect(applyPreset(pixels(200, 100, 40, 99), half)).toEqual(pixels(120, 100, 120, 99));
  expect(applyPreset(pixels(0, 50, 100, 7), half)).toEqual(pixels(50, 50, 50, 7));
  expect(applyPreset(chart, load({ ...swap, strength: 0 }))).toEqual(chart);
});

it('rejects malformed JSON, unknown versions, blank names and missing or empty step lists', () => {
  expect(() => loadPreset('{')).toThrow(SyntaxError);
  for (const fields of [{ version: 2 }, { name: '  ' }, { steps: undefined }, { steps: {} }, { steps: [] }]) {
    expect(() => loadPreset(JSON.stringify({ ...recipe, ...fields }))).toThrow();
  }
});

it.each([
  { kind: 'autoLevels' },
  { kind: 'exposure', value: '1' },
  { kind: 'exposure', value: -5.01 },
  { kind: 'vibrance', value: 101 },
  { kind: 'whiteBalance', value: { temperature: 20 } },
  { kind: 'whiteBalance', value: { ...balance, tint: -101 } },
  { kind: 'hueSaturation', value: { ...colors, hue: 181 } },
  { kind: 'hueSaturation', value: { ...colors, saturation: false } },
  { kind: 'curves', value: [[10, 10]] },
  { kind: 'curves', value: [[80, 0], [70, 80]] },
  { kind: 'curves', value: [[80, 0], [80, 255]] },
  { kind: 'curves', value: [[0, 0], [255, 255, 0]] },
  { kind: 'curves', value: [[0, 0], [255, 256]] },
  { kind: 'levels', value: { ...tone, inBlack: tone.inWhite } },
  { kind: 'levels', value: { ...tone, outWhite: 2.5 } },
  { kind: 'levels', value: { ...tone, gamma: 0 } },
  { kind: 'levels', value: { r: tone, g: tone, b: tone } },
  { ...swap, strength: 1.1 },
  { ...swap, text: 42 },
])('rejects invalid $kind at load time (case %$)', step => {
  expect(() => loadPreset(JSON.stringify({ ...recipe, steps: [oneStop, step] }))).toThrow(/step 2/);
});

it('rejects gamma that overflows when parsed as JSON', () => {
  const value = { ...tone, gamma: 'overflow' };
  const json = JSON.stringify({ ...recipe, steps: [{ kind: 'levels', value }] });
  expect(() => loadPreset(json.replace('"overflow"', '1e400'))).toThrow(/Invalid levels/);
});

it('keeps the cube error and its line number even at zero strength', () => {
  const bad = { ...swap, strength: 0, text: 'LUT_3D_SIZE 2\n0 0 0\n0 nope 1' };
  expect(() => load(oneStop, bad)).toThrow(CubeError);
  expect(() => load(oneStop, bad)).toThrow(/Line 3/);
});
