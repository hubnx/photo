import {
  curves, exposure, hueSaturation, levels, vibrance, whiteBalance, type Levels, type Pixels,
} from '../adjust';
import { applyLut, parseCube } from '../looks';

type Step =
  | { kind: 'exposure'; value: Parameters<typeof exposure>[1] }
  | { kind: 'vibrance'; value: Parameters<typeof vibrance>[1] }
  | { kind: 'whiteBalance'; value: Parameters<typeof whiteBalance>[1] }
  | { kind: 'hueSaturation'; value: Parameters<typeof hueSaturation>[1] }
  | { kind: 'curves'; value: Parameters<typeof curves>[1] }
  | { kind: 'levels'; value: Levels }
  | { kind: 'cube'; text: string; strength: number };

/** Save with JSON.stringify. Cube text travels with the recipe. */
export type Preset = {
  version: 1;
  name: string;
  steps: readonly [Step, ...Step[]];
};

type Operation = (image: Pixels) => Pixels;
export type LoadedPreset = { name: string; operations: readonly Operation[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

function isSlider(value: unknown): value is number {
  return inRange(value, -100, 100);
}

function isByte(value: unknown): value is number {
  return inRange(value, 0, 255) && Number.isInteger(value);
}

function isCurve(value: unknown): value is Parameters<typeof curves>[1] {
  if (!Array.isArray(value) || value.length < 2) return false;
  let previous = -1;
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2) return false;
    const [input, output] = point;
    if (!isByte(input) || !isByte(output) || input <= previous) return false;
    previous = input;
  }
  return true;
}

function isLevels(value: unknown): value is Levels {
  if (!isRecord(value)) return false;
  const { inBlack, inWhite, gamma, outBlack, outWhite } = value;
  return isByte(inBlack) && isByte(inWhite) && inBlack < inWhite &&
    isByte(outBlack) && isByte(outWhite) &&
    typeof gamma === 'number' && Number.isFinite(gamma) && gamma > 0;
}

function prepare(step: unknown, index: number): Operation {
  if (!isRecord(step)) throw new Error(`Expected an object at step ${index + 1}`);
  const { kind, value } = step;
  switch (kind) {
    case 'exposure':
      if (inRange(value, -5, 5)) return image => exposure(image, value);
      break;
    case 'vibrance':
      if (isSlider(value)) return image => vibrance(image, value);
      break;
    case 'whiteBalance': {
      if (!isRecord(value)) break;
      const { temperature, tint } = value;
      if (!isSlider(temperature) || !isSlider(tint)) break;
      const settings = { temperature, tint };
      return image => whiteBalance(image, settings);
    }
    case 'hueSaturation': {
      if (!isRecord(value)) break;
      const { hue, saturation, lightness } = value;
      if (!inRange(hue, -180, 180) || !isSlider(saturation) || !isSlider(lightness)) break;
      const settings = { hue, saturation, lightness };
      return image => hueSaturation(image, settings);
    }
    case 'curves':
      if (isCurve(value)) return image => curves(image, value);
      break;
    case 'levels':
      if (isLevels(value)) return image => levels(image, value);
      break;
    case 'cube': {
      const { text, strength } = step;
      if (typeof text !== 'string' || !inRange(strength, 0, 1)) break;
      const lut = parseCube(text);
      return image => applyLut(image, lut, strength);
    }
    default:
      throw new Error(`Unknown kind at step ${index + 1}`);
  }
  throw new Error(`Invalid ${kind} settings at step ${index + 1}`);
}

export function loadPreset(json: string): LoadedPreset {
  const preset: unknown = JSON.parse(json);
  if (!isRecord(preset) || preset.version !== 1) throw new Error('Expected preset version 1');
  const { name, steps } = preset;
  if (typeof name !== 'string' || !name.trim()) throw new Error('Expected a preset name');
  if (!Array.isArray(steps) || !steps.length) throw new Error('Expected at least one preset step');
  return { name, operations: steps.map(prepare) };
}

export function applyPreset(image: Pixels, preset: LoadedPreset): Pixels {
  return preset.operations.reduce((result, operation) => operation(result), image);
}

const blueShadows = `LUT_3D_SIZE 2
0.02 0.06 0.16
0.98 0.04 0.09
0.02 1 0.04
1 1 0
0.01 0.06 1
1 0.02 1
0 1 1
1 1 1`;

export const starterPresets: readonly Preset[] = [
  { version: 1, name: 'Apricot Light', steps: [
    { kind: 'whiteBalance', value: { temperature: 35, tint: 8 } },
    { kind: 'exposure', value: 0.15 },
  ] },
  { version: 1, name: 'North Window', steps: [
    { kind: 'whiteBalance', value: { temperature: -32, tint: -4 } },
  ] },
  { version: 1, name: 'Faded Print', steps: [
    { kind: 'levels', value: { inBlack: 0, inWhite: 255, gamma: 1.1, outBlack: 25, outWhite: 236 } },
  ] },
  { version: 1, name: 'Market Day', steps: [
    { kind: 'vibrance', value: 75 },
    { kind: 'curves', value: [[0, 0], [64, 54], [192, 202], [255, 255]] },
  ] },
  { version: 1, name: 'Quiet Color', steps: [
    { kind: 'hueSaturation', value: { hue: 0, saturation: -42, lightness: 4 } },
  ] },
  { version: 1, name: 'High Key', steps: [{ kind: 'exposure', value: 0.65 }] },
  { version: 1, name: 'Silver Ink', steps: [
    { kind: 'hueSaturation', value: { hue: 0, saturation: -100, lightness: 0 } },
    { kind: 'levels', value: { inBlack: 16, inWhite: 240, gamma: 1, outBlack: 0, outWhite: 255 } },
  ] },
  { version: 1, name: 'Blue Shadows', steps: [{ kind: 'cube', text: blueShadows, strength: 0.8 }] },
];
