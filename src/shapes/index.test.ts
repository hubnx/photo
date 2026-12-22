import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderShape, shapePath, type Shape } from './index';

type Command = [string, ...number[]];

class RecordingPath {
  commands: Command[] = [];
  rect(...args: number[]) { this.commands.push(['rect', ...args]); }
  roundRect(...args: number[]) { this.commands.push(['roundRect', ...args]); }
  ellipse(...args: number[]) { this.commands.push(['ellipse', ...args]); }
  moveTo(...args: number[]) { this.commands.push(['moveTo', ...args]); }
  lineTo(...args: number[]) { this.commands.push(['lineTo', ...args]); }
  closePath() { this.commands.push(['closePath']); }
}

beforeEach(() => {
  vi.stubGlobal('Path2D', RecordingPath);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function expectPath(shape: Shape, commands: Command[]) {
  expect(shapePath(shape)).toMatchObject({ commands });
}

const box = { x: 2, y: 4, width: 8, height: 6 };
const rectangle = { kind: 'rectangle', box } as const;
const line = { kind: 'line', from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, thickness: 2 } as const;
const arrow = { ...line, kind: 'arrow', headLength: 4, headWidth: 6 } as const;

it('uses the picture box for rectangles and caps corners at half the shorter side', () => {
  expectPath(rectangle, [['rect', 2, 4, 8, 6]]);
  expectPath({ kind: 'roundedRectangle', box, radius: 2 }, [['roundRect', 2, 4, 8, 6, 2]]);
  expectPath({ kind: 'roundedRectangle', box, radius: 9 }, [['roundRect', 2, 4, 8, 6, 3]]);
});

it('inscribes a full ellipse about the box center', () => {
  expectPath({ kind: 'ellipse', box }, [['ellipse', 6, 7, 4, 3, 0, 0, 2 * Math.PI]]);
});

it('closes a polygon after its last vertex', () => {
  expectPath({ kind: 'polygon', points: [{ x: 2, y: 1 }, { x: 5, y: 3 }, { x: 1, y: 6 }] }, [
    ['moveTo', 2, 1], ['lineTo', 5, 3], ['lineTo', 1, 6], ['closePath'],
  ]);
});

it('keeps both ends of horizontal and vertical strips flush with the endpoints', () => {
  expectPath(line, [
    ['moveTo', 0, -1], ['lineTo', 10, -1], ['lineTo', 10, 1], ['lineTo', 0, 1], ['closePath'],
  ]);
  expectPath({ ...line, from: { x: 3, y: 2 }, to: { x: 3, y: 9 } }, [
    ['moveTo', 4, 2], ['lineTo', 4, 9], ['lineTo', 2, 9], ['lineTo', 2, 2], ['closePath'],
  ]);
});

it('walks around both shoulders and the tip without crossing the shaft', () => {
  expectPath(arrow, [
    ['moveTo', 0, -1], ['lineTo', 6, -1], ['lineTo', 6, -3], ['lineTo', 10, 0],
    ['lineTo', 6, 3], ['lineTo', 6, 1], ['lineTo', 0, 1], ['closePath'],
  ]);
});

it('measures shaft and head widths perpendicular to a diagonal arrow', () => {
  expectPath({ ...arrow, to: { x: 6, y: 8 }, thickness: 10, headLength: 5, headWidth: 20 }, [
    ['moveTo', 4, -3], ['lineTo', 7, 1], ['lineTo', 11, -2], ['lineTo', 6, 8],
    ['lineTo', -5, 10], ['lineTo', -1, 7], ['lineTo', -4, 3], ['closePath'],
  ]);
});

it('limits a short vertical arrowhead to the segment', () => {
  expectPath({ ...arrow, to: { x: 0, y: -2 } }, [
    ['moveTo', -1, 0], ['lineTo', -1, 0], ['lineTo', -3, 0], ['lineTo', 0, -2],
    ['lineTo', 3, 0], ['lineTo', 1, 0], ['lineTo', 1, 0], ['closePath'],
  ]);
});

it('leaves a coincident line or arrow empty', () => {
  expectPath({ ...line, to: line.from }, []);
  expectPath({ ...arrow, to: arrow.from }, []);
});

function stubCanvas() {
  const canvases: Canvas[] = [];
  class Canvas {
    constructor(readonly width: number, readonly height: number) {
      canvases.push(this);
    }
    pixels = {};
    context = {
      fill: vi.fn(), stroke: vi.fn(), getImageData: vi.fn(() => this.pixels),
    };
    getContext = vi.fn(() => this.context);
  }
  vi.stubGlobal('OffscreenCanvas', Canvas);
  return canvases;
}

const stroke = { color: 'navy', width: 3 };

it('fills without a stroke when only fill is supplied', () => {
  const canvases = stubCanvas();
  renderShape({ ...rectangle, fill: 'gold' }, 20, 12);
  const { context } = canvases[0]!;
  expect(context).toMatchObject({ fillStyle: 'gold' });
  expect(context.fill).toHaveBeenCalledOnce();
  expect(context.stroke).not.toHaveBeenCalled();
});

it('strokes without a fill when only stroke is supplied', () => {
  const canvases = stubCanvas();
  renderShape({ ...rectangle, stroke }, 20, 12);
  const { context } = canvases[0]!;
  expect(context).toMatchObject({ strokeStyle: 'navy', lineWidth: 3 });
  expect(context.stroke).toHaveBeenCalledOnce();
  expect(context.fill).not.toHaveBeenCalled();
});

it('fills then strokes the same path before reading the entire canvas', () => {
  const canvases = stubCanvas();
  const result = renderShape({ ...rectangle, fill: 'gold', stroke }, 20, 12);
  const canvas = canvases[0]!;
  expect(canvas).toMatchObject({ width: 20, height: 12 });
  expect(canvas.getContext).toHaveBeenCalledWith('2d');
  const { fill, stroke: drawStroke, getImageData } = canvas.context;
  expect(fill).toHaveBeenCalledBefore(drawStroke);
  expect(fill.mock.calls[0]![0]).toBeInstanceOf(RecordingPath);
  expect(drawStroke.mock.calls[0]![0]).toBe(fill.mock.calls[0]![0]);
  expect(drawStroke).toHaveBeenCalledBefore(getImageData);
  expect(getImageData).toHaveBeenCalledExactlyOnceWith(0, 0, 20, 12);
  expect(result).toBe(canvas.pixels);
});

it('redraws an edited JSON copy on a fresh canvas and preserves the original', () => {
  const canvases = stubCanvas();
  const original: Shape = { kind: 'polygon', fill: 'red', points: [line.from, line.to, { x: 5, y: 5 }] };
  const saved = JSON.stringify(original);
  renderShape(original, 20, 12);
  const edited: typeof original = JSON.parse(saved);
  expect(edited).toEqual(original);
  edited.points[2].y = 9;
  renderShape(edited, 20, 12);
  expect(JSON.stringify(original)).toBe(saved);
  expect(canvases).toHaveLength(2);
  expect(canvases[0]!.context.fill).toHaveBeenCalledWith(expect.objectContaining({
    commands: [['moveTo', 0, 0], ['lineTo', 10, 0], ['lineTo', 5, 5], ['closePath']],
  }));
  expect(canvases[1]!.context.fill).toHaveBeenCalledWith(expect.objectContaining({
    commands: [['moveTo', 0, 0], ['lineTo', 10, 0], ['lineTo', 5, 9], ['closePath']],
  }));
});

it('reports a missing 2D context', () => {
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return null; } });
  expect(() => renderShape(rectangle, 20, 12)).toThrow('shapes: no 2D canvas');
});
