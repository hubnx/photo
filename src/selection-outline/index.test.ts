import { expect, it } from 'vitest';
import { rectangle, subtract, type Mask } from '../selection';
import { selectionEdges, type Edge } from './index';

function maskFrom(width: number, height: number, values: number[]): Mask {
  return { width, height, values: new Uint8ClampedArray(values) };
}

function edge(x1: number, y1: number, x2: number, y2: number): Edge {
  return { from: { x: x1, y: y1 }, to: { x: x2, y: y2 } };
}

function totalLength(edges: readonly Edge[]): number {
  let sum = 0;
  for (const { from, to } of edges) sum += Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
  return sum;
}

it('yields no edges for empty and all-127 masks', () => {
  expect([...selectionEdges({ width: 0, height: 0, values: new Uint8ClampedArray(0) })]).toEqual([]);
  expect([...selectionEdges({ width: 4, height: 3, values: new Uint8ClampedArray(12) })]).toEqual([]);
  expect([...selectionEdges({ width: 4, height: 3, values: new Uint8ClampedArray(12).fill(127) })]).toEqual([]);
});

it('traces a 1×1 mask at threshold 128 in exact horizontal-then-vertical scan order', () => {
  const mask = maskFrom(1, 1, [128]);
  expect([...selectionEdges(mask)]).toEqual([
    edge(0, 0, 1, 0),
    edge(0, 1, 1, 1),
    edge(0, 0, 0, 1),
    edge(1, 0, 1, 1),
  ]);
});

it('merges runs on a filled 4×2 rectangle into four segments with total length 12', () => {
  const full = rectangle(4, 2, { x: 0, y: 0, width: 4, height: 2 });
  const fullEdges = [...selectionEdges(full)];
  expect(fullEdges).toEqual([
    edge(0, 0, 4, 0),
    edge(0, 2, 4, 2),
    edge(0, 0, 0, 2),
    edge(4, 0, 4, 2),
  ]);
  expect(totalLength(fullEdges)).toBe(12);

  const inset = rectangle(8, 6, { x: 2, y: 1, width: 4, height: 2 });
  const insetEdges = [...selectionEdges(inset)];
  expect(insetEdges).toEqual([
    edge(2, 1, 6, 1),
    edge(2, 3, 6, 3),
    edge(2, 1, 2, 3),
    edge(6, 1, 6, 3),
  ]);
  expect(totalLength(insetEdges)).toBe(12);
});

it('traces both outer and inner boundaries for a filled 3×3 minus its center', () => {
  const ring = subtract(
    rectangle(3, 3, { x: 0, y: 0, width: 3, height: 3 }),
    rectangle(3, 3, { x: 1, y: 1, width: 1, height: 1 }),
  );
  const edges = [...selectionEdges(ring)];
  expect(edges).toEqual([
    edge(0, 0, 3, 0),
    edge(1, 1, 2, 1),
    edge(1, 2, 2, 2),
    edge(0, 3, 3, 3),
    edge(0, 0, 0, 3),
    edge(1, 1, 1, 2),
    edge(2, 1, 2, 2),
    edge(3, 0, 3, 3),
  ]);
  expect(totalLength(edges)).toBe(16);
});

it('splits runs when the selected side switches between diagonally touching pixels', () => {
  const mainDiag = maskFrom(2, 2, [
    255, 0,
    0, 255,
  ]);
  const mainEdges = [...selectionEdges(mainDiag)];
  expect(mainEdges).toEqual([
    edge(0, 0, 1, 0),
    edge(0, 1, 1, 1),
    edge(1, 1, 2, 1),
    edge(1, 2, 2, 2),
    edge(0, 0, 0, 1),
    edge(1, 0, 1, 1),
    edge(1, 1, 1, 2),
    edge(2, 1, 2, 2),
  ]);
  expect(totalLength(mainEdges)).toBe(8);

  const antiDiag = maskFrom(2, 2, [
    0, 255,
    255, 0,
  ]);
  const antiEdges = [...selectionEdges(antiDiag)];
  expect(antiEdges).toEqual([
    edge(1, 0, 2, 0),
    edge(0, 1, 1, 1),
    edge(1, 1, 2, 1),
    edge(0, 2, 1, 2),
    edge(0, 1, 0, 2),
    edge(1, 0, 1, 1),
    edge(1, 1, 1, 2),
    edge(2, 0, 2, 1),
  ]);
  expect(totalLength(antiEdges)).toBe(8);
});

it('traces islands on opposite borders, ignores faint pixels and keeps source bytes intact across repeated scans', () => {
  const mask = maskFrom(5, 4, [
    255, 128, 127, 0, 1,
    64, 0, 0, 0, 0,
    0, 127, 0, 200, 255,
    12, 0, 127, 128, 255,
  ]);
  const snapshot = mask.values.slice();

  const first = [...selectionEdges(mask)];
  const second = [...selectionEdges(mask)];

  expect(first).toEqual([
    edge(0, 0, 2, 0),
    edge(0, 1, 2, 1),
    edge(3, 2, 5, 2),
    edge(3, 4, 5, 4),
    edge(0, 0, 0, 1),
    edge(2, 0, 2, 1),
    edge(3, 2, 3, 4),
    edge(5, 2, 5, 4),
  ]);
  expect(second).toEqual(first);
  expect(mask.values).toEqual(snapshot);
});

it('streams segments lazily with left-to-right horizontals before top-to-bottom verticals', () => {
  const nested = maskFrom(5, 5, [
    255, 255, 255, 255, 255,
    255, 0, 0, 0, 255,
    255, 0, 255, 0, 255,
    255, 0, 0, 0, 255,
    255, 255, 255, 255, 255,
  ]);
  const stream = selectionEdges(nested);
  expect(stream.next()).toEqual({ value: edge(0, 0, 5, 0), done: false });

  const all = [edge(0, 0, 5, 0), ...stream];
  expect(all).toHaveLength(12);
  expect(totalLength(all)).toBe(36);

  let seenVertical = false;
  for (const { from, to } of all) {
    const horizontal = from.y === to.y && from.x < to.x;
    const vertical = from.x === to.x && from.y < to.y;
    expect(horizontal || vertical).toBe(true);
    if (vertical) seenVertical = true;
    else expect(seenVertical).toBe(false);
  }
});
