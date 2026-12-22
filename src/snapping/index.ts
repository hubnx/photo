import type { Rect } from '../selection';

export type Tick = { value: number; screen: number; major: boolean };

function majorSpacing(zoom: number): number {
  for (let power = 1; ; power *= 10) {
    for (const factor of [1, 2, 5]) {
      const spacing = factor * power;
      if (spacing * zoom >= 60) return spacing;
    }
  }
}

/** Inclusive picture interval. Screen positions are CSS pixels from start. */
export function rulerTicks(start: number, end: number, zoom: number): Tick[] {
  const spacing = majorSpacing(zoom);
  const minor = spacing / 5;
  const step = Number.isInteger(minor) && minor * zoom >= 8 ? minor : spacing;
  const first = Math.ceil(start / step);
  const last = Math.floor(end / step);
  const ticks: Tick[] = [];
  for (let multiple = first; multiple <= last; multiple++) {
    // Math.ceil can give -0 when the interval starts just before zero.
    const value = multiple === 0 ? 0 : multiple * step;
    ticks.push({ value, screen: (value - start) * zoom, major: value % spacing === 0 });
  }
  return ticks;
}

export type Targets = {
  picture: Pick<Rect, 'width' | 'height'>;
  guides: { x: readonly number[]; y: readonly number[] };
  others: readonly Rect[];
};

export type Match = { target: number; source: 'guide' | 'picture' | 'box' };
export type Snap = { box: Rect; dx: number; dy: number; x?: Match; y?: Match };

function positions(start: number, size: number) {
  return [start, start + size / 2, start + size];
}

/** Zoom is CSS pixels per picture pixel. Only the distance limit is in CSS pixels. */
export function snapBox(
  moved: Rect,
  targets: Targets,
  { zoom, distance }: { zoom: number; distance: number },
): Snap {
  function snapAxis(axis: 'x' | 'y') {
    const size = axis === 'x' ? 'width' : 'height';
    const moving = positions(moved[axis], moved[size]);
    let delta = 0;
    let match: Match | undefined;

    // Visit targets in priority order so equal corrections keep the first match.
    function consider(target: number, source: Match['source']) {
      for (const position of moving) {
        const correction = target - position;
        const gap = Math.abs(correction);
        if (gap * zoom > distance || (match && gap >= Math.abs(delta))) continue;
        delta = correction;
        match = { target, source };
      }
    }

    for (const guide of targets.guides[axis]) consider(guide, 'guide');
    for (const point of positions(0, targets.picture[size])) consider(point, 'picture');
    for (const box of targets.others) {
      for (const point of positions(box[axis], box[size])) consider(point, 'box');
    }
    return { delta, match };
  }

  const { delta: dx, match: x } = snapAxis('x');
  const { delta: dy, match: y } = snapAxis('y');
  const box = { ...moved, x: moved.x + dx, y: moved.y + dy };
  const result: Snap = { box, dx, dy };
  if (x) result.x = x;
  if (y) result.y = y;
  return result;
}
