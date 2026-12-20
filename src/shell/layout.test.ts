import { describe, expect, it } from 'vitest';
import { pickLayout } from './layout';

describe('responsive layout selection', () => {
  it('picks wide at 1280 px and wider when tall enough', () => {
    expect(pickLayout(1280, 800)).toBe('wide');
    expect(pickLayout(1920, 1080)).toBe('wide');
    expect(pickLayout(1280, 500)).toBe('wide');
  });

  it('picks medium from 900 to 1279 px when tall enough', () => {
    expect(pickLayout(1279, 800)).toBe('medium');
    expect(pickLayout(1024, 768)).toBe('medium');
    expect(pickLayout(900, 500)).toBe('medium');
  });

  it('picks narrow under 900 px when at least 500 px high', () => {
    expect(pickLayout(899, 800)).toBe('narrow');
    expect(pickLayout(390, 844)).toBe('narrow');
    expect(pickLayout(667, 500)).toBe('narrow');
  });

  it('picks sideways-phone whenever height is under 500 px', () => {
    expect(pickLayout(667, 375)).toBe('sideways-phone');
    expect(pickLayout(844, 390)).toBe('sideways-phone');
    expect(pickLayout(920, 420)).toBe('sideways-phone');
    expect(pickLayout(1400, 499)).toBe('sideways-phone');
  });
});
