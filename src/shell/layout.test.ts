import { describe, expect, it } from 'vitest';
import { keyboardTook, pickLayout, startScreen } from './layout';

describe('start screen', () => {
  it('floats Open on a phone, a large one on its side too, and says Drop only where there is a fine pointer', () => {
    const at = (width: number, height: number, finePointer: boolean) => startScreen({ layout: pickLayout(width, height), finePointer });
    for (const [width, height] of [[320, 568], [899, 1100], [568, 320], [920, 420]] as const) {
      expect(at(width, height, false)).toEqual({ floating: true, title: 'Edit a picture', hint: false });
      expect(at(width, height, true)).toEqual({ floating: true, title: 'Drop a picture here', hint: false });
    }
    expect(at(900, 700, false)).toEqual({ floating: false, title: 'Edit a picture', hint: false });
    expect(at(900, 700, true)).toEqual({ floating: false, title: 'Drop a picture here', hint: true });
  });
});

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

it('knows what a keyboard took from the window, and that turning the phone takes nothing', () => {
  const upright = { width: 360, height: 568 };
  const typing = { width: 360, height: 305 }; // measured in the app on a small Android phone, 12-25
  expect(keyboardTook(upright, typing, true)).toBe(263);
  expect(keyboardTook(upright, typing, false)).toBe(0);
  expect(keyboardTook(typing, upright, true)).toBe(0);
  expect(keyboardTook(upright, { width: 568, height: 360 }, true)).toBe(0);
});
