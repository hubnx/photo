import { describe, expect, it } from 'vitest';
import { rulerTicks, snapBox, type Targets } from './index';

describe('rulerTicks', () => {
  it('anchors ticks at zero and measures the screen offset from the visible start', () => {
    const ticks = rulerTicks(-25, 105, 1);
    expect(ticks[0]).toEqual({ value: -20, screen: 5, major: false });
    expect(ticks.map(tick => tick.value)).toEqual([-20, 0, 20, 40, 60, 80, 100]);
    expect(ticks.filter(tick => tick.major).map(tick => tick.value)).toEqual([0, 100]);
  });

  it('includes exact endpoints once and halves the major spacing at zoom 2', () => {
    const ticks = rulerTicks(-50, 50, 2);
    expect(ticks.map(tick => tick.value)).toEqual([-50, -40, -30, -20, -10, 0, 10, 20, 30, 40, 50]);
    expect(ticks.filter(tick => tick.major).map(tick => tick.screen)).toEqual([0, 100, 200]);
  });

  it('accepts 60 CSS pixels, skips fractional subdivisions and stops at one picture pixel', () => {
    expect(rulerTicks(-0.5, 4, 30)).toEqual([
      { value: 0, screen: 15, major: true },
      { value: 2, screen: 75, major: true },
      { value: 4, screen: 135, major: true },
    ]);
    expect(rulerTicks(0.5, 2, 200).map(tick => tick.value)).toEqual([1, 2]);
  });

  it('visits only visible multiples across a large span at tiny zoom', () => {
    const ticks = rulerTicks(-1e10, 1e10, 1e-8);
    expect(ticks).toHaveLength(11);
    expect(ticks.map(tick => tick.screen)).toEqual([0, 20, 40, 60, 80, 100, 120, 140, 160, 180, 200]);
  });
});

describe('snapBox', () => {
  const targets: Targets = {
    picture: { width: 100, height: 100 },
    guides: { x: [], y: [] },
    others: [],
  };
  const options = { zoom: 1, distance: 6 };
  const moved = { x: 87, y: 20, width: 10, height: 10 };

  it('includes the CSS distance limit and leaves both axes alone just beyond it', () => {
    expect(snapBox(moved, targets, { ...options, zoom: 2 })).toStrictEqual({
      box: { ...moved, x: 90 }, dx: 3, dy: 0, x: { target: 100, source: 'picture' },
    });
    expect(snapBox(moved, targets, { ...options, zoom: 2.1 })).toStrictEqual({
      box: moved, dx: 0, dy: 0,
    });
  });

  it('aligns half-pixel centers to a guide and the picture independently without mutation', () => {
    const box = Object.freeze({ x: 20, y: 36, width: 9, height: 29 });
    const guides = { x: Object.freeze([25]), y: [] };
    expect(snapBox(box, { ...targets, guides }, options)).toStrictEqual({
      box: { ...box, x: 20.5, y: 35.5 }, dx: 0.5, dy: -0.5,
      x: { target: 25, source: 'guide' }, y: { target: 50, source: 'picture' },
    });
  });

  it('prefers a nearer box edge to a guide, including at negative coordinates', () => {
    const box = { ...moved, x: -30 };
    const guides = { x: [-17], y: [] };
    const others = [{ x: -41, y: 60, width: 10, height: 10 }];
    expect(snapBox(box, { ...targets, guides, others }, options)).toStrictEqual({
      box: { ...box, x: -31 }, dx: -1, dy: 0, x: { target: -31, source: 'box' },
    });
  });

  it('breaks equal gaps in guide, picture, then box order', () => {
    const others = [{ ...moved, x: 74, y: 60 }];
    const guides = { x: [84, 100], y: [] };
    expect(snapBox(moved, { ...targets, guides, others }, options).x)
      .toEqual({ target: 84, source: 'guide' });
    expect(snapBox(moved, { ...targets, others }, options).x)
      .toEqual({ target: 100, source: 'picture' });
  });

  it('keeps the first box in input order when its midpoint ties another edge', () => {
    const others = [
      { x: 70, y: 60, width: 36, height: 10 },
      { ...moved, x: 76, y: 60 },
    ];
    const result = snapBox(moved, { ...targets, others }, options);
    expect(result.x).toEqual({ target: 88, source: 'box' });
    expect(result.dx).toBe(1);
  });

  it('visits target positions and moving positions from minimum to maximum', () => {
    const box = { ...moved, x: 10, width: 30 };
    const guides = { x: [], y: [22.5] };
    const result = snapBox(box, { ...targets, guides }, { zoom: 1, distance: 10 });
    expect(result.dx).toBe(-10);
    expect(result.dy).toBe(2.5);
  });

  it('reports an exact alignment even when no correction is allowed', () => {
    const result = snapBox({ ...moved, y: 0 }, targets, { zoom: 1, distance: 0 });
    expect(result.y).toEqual({ target: 0, source: 'picture' });
    expect(result.dy).toBe(0);
  });
});
