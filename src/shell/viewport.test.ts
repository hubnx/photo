import { describe, expect, it } from 'vitest';
import { fit } from './viewport';

describe('viewport fit()', () => {
  it('centers a landscape picture inside the stage with margin', () => {
    const rect = fit(2000, 1000, 1048, 848, 24);
    expect(rect.width).toBeCloseTo(1000);
    expect(rect.height).toBeCloseTo(500);
    expect(rect.x).toBeCloseTo(24);
    expect(rect.y).toBeCloseTo(174);
    expect(rect.scale).toBeCloseTo(0.5);
  });

  it('centers a portrait picture constrained by stage height', () => {
    const rect = fit(1000, 2000, 1048, 848, 24);
    expect(rect.height).toBeCloseTo(800);
    expect(rect.width).toBeCloseTo(400);
    expect(rect.x).toBeCloseTo(324);
    expect(rect.y).toBeCloseTo(24);
    expect(rect.scale).toBeCloseTo(0.4);
  });

  it('handles tiny stages without returning negative sizes', () => {
    const rect = fit(800, 600, 20, 20, 24);
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.height).toBeGreaterThan(0);
    expect(rect.width).toBeLessThanOrEqual(20);
    expect(rect.height).toBeLessThanOrEqual(20);
  });

  it('returns an empty rect for zero dimensions', () => {
    expect(fit(0, 600, 800, 600)).toEqual({ x: 0, y: 0, width: 0, height: 0, scale: 1 });
    expect(fit(800, 600, 0, 600)).toEqual({ x: 0, y: 0, width: 0, height: 0, scale: 1 });
  });
});
