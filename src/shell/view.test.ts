import { describe, expect, it } from 'vitest';
import {
  clampPan, clampView, fitView, formatZoom, isPixelated, MAX_ZOOM, MIN_ZOOM,
  panView, pictureToScreen, pinchView, placePicture, screenToPicture, stepZoom, ZOOM_STEPS, zoomAt, type ViewState,
} from './view';

describe('fitView', () => {
  it('centers wide and tall pictures with margin and handles tiny or zero stages', () => {
    const wide = fitView({ width: 2000, height: 1000 }, { width: 1048, height: 848, density: 1 }, 24);
    expect(wide).toMatchObject({ scale: 0.5, x: 24, y: 174, fitted: true });

    const tall = fitView({ width: 1000, height: 2000 }, { width: 1048, height: 848, density: 1 }, 24);
    expect(tall).toMatchObject({ scale: 0.4, x: 324, y: 24, fitted: true });

    const tiny = fitView({ width: 800, height: 600 }, { width: 20, height: 20, density: 1 }, 24);
    expect(tiny.scale).toBeGreaterThan(0);
    expect(800 * tiny.scale).toBeLessThanOrEqual(20);
    expect(fitView({ width: 0, height: 600 }, { width: 800, height: 600, density: 1 })).toEqual({
      scale: 1, x: 0, y: 0, fitted: true,
    });
  });
});

describe('zoom steps and nearest-neighbour threshold', () => {
  it('spans 10% to 3200% strictly increasing and steps cleanly both ways', () => {
    expect(ZOOM_STEPS[0]).toBe(MIN_ZOOM);
    expect(ZOOM_STEPS.at(-1)).toBe(MAX_ZOOM);
    for (let i = 1; i < ZOOM_STEPS.length; i++) expect(ZOOM_STEPS[i]!).toBeGreaterThan(ZOOM_STEPS[i - 1]!);

    let scale = MIN_ZOOM;
    for (let i = 1; i < ZOOM_STEPS.length; i++) expect((scale = stepZoom(scale, 1))).toBe(ZOOM_STEPS[i]);
    for (let i = ZOOM_STEPS.length - 2; i >= 0; i--) expect((scale = stepZoom(scale, -1))).toBe(ZOOM_STEPS[i]);
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(0);
    expect(stepZoom(0.42, 1)).toBe(0.5);
    expect(stepZoom(0.42, -1)).toBe(0.33);
    expect(isPixelated(4)).toBe(false);
    expect(isPixelated(4.01)).toBe(true);
    expect(formatZoom(0.333)).toBe('33%');
    expect(formatZoom(0.003)).toBe('1%');
  });
});

describe('where the picture is drawn, in whole screen pixels', () => {
  const at = (x: number, y: number, scale: number) => ({ x, y, scale, fitted: false });
  const stage = { width: 848, height: 648, density: 1 };

  it('keeps every row and column of a picture at 100%, though it is centred between two pixels', () => {
    const picture = { width: 800, height: 599 };
    const all = { left: 24, top: 25, width: 800, height: 599 };
    expect(placePicture(fitView(picture, stage), picture, stage)).toEqual({ whole: all, seen: all });
  });

  it('counts the screen\'s pixels, also with the browser zoomed out', () => {
    const picture = { width: 1001, height: 701 };
    const boxAt = (density: number) => placePicture(at(10.3, 20.7, 0.5), picture, { ...stage, density }).seen;
    expect(boxAt(2)).toEqual({ left: 21, top: 41, width: 1001, height: 701 });
    expect(boxAt(0.8)).toEqual({ left: 8, top: 17, width: 400, height: 280 });
  });

  it('shows what is on the stage of a picture larger than it', () => {
    expect(placePicture(at(-100, -50, 4), { width: 4000, height: 3000 }, { ...stage, density: 1.25 })).toEqual({
      whole: { left: -125, top: -62, width: 20_000, height: 15_000 },
      seen: { left: 0, top: 0, width: 1060, height: 810 },
    });
  });

  it('reaches the edge of a stage that ends between two CSS pixels, and stops there', () => {
    for (const [width, height, density] of [[1201, 901, 3], [462, 461, 0.9], [345, 347, 2.625]] as const) {
      const cut = { width: width / density, height: height / density, density };
      expect(placePicture(at(0, 0, 3), { width: 1000, height: 800 }, cut).seen).toMatchObject({ width, height });
    }
  });

  it('keeps a pixel of the thinnest picture in sight, at every edge of the stage', () => {
    const line = { width: 10_000, height: 1 };
    expect(placePicture(fitView(line, stage), line, stage).whole).toEqual({ left: 24, top: 324, width: 800, height: 1 });
    const thin = (y: number) => placePicture(at(0, y, 0.08), line, stage).seen;
    expect(thin(-0.6)).toMatchObject({ top: 0, height: 1 });
    expect(thin(647.9)).toMatchObject({ top: 647, height: 1 });
  });
});

describe('coordinate mapping, zoom around pointer, and pan clamping', () => {
  const picture = { width: 1000, height: 800 };
  const stage = { width: 800, height: 600, density: 1 };
  const drawn = ({ x, y, scale }: ViewState) => ({ x, y, scaleX: scale, scaleY: scale });

  it('round-trips picture and screen coordinates at several zooms', () => {
    const pic = { x: 317.5, y: 142.25 };
    expect(pictureToScreen({ x: 400, y: 250, scaleX: 0.1, scaleY: 0.2 }, pic)).toEqual({ x: 431.75, y: 278.45 });
    for (const at of [
      { x: 400, y: 250, scaleX: 0.1, scaleY: 0.1003 },
      { x: -120, y: 45, scaleX: 1, scaleY: 1 },
      { x: -12000, y: -8500, scaleX: 32, scaleY: 31.9 },
    ]) {
      const back = screenToPicture(at, pictureToScreen(at, pic));
      expect(back.x).toBeCloseTo(pic.x, 6);
      expect(back.y).toBeCloseTo(pic.y, 6);
    }
  });

  it('keeps the picture point under the pointer still when zooming in and out', () => {
    const start = fitView(picture, stage, 24);
    const anchor = { x: 520, y: 210 };
    const picBefore = screenToPicture(drawn(start), anchor);

    const zoomedIn = zoomAt(start, 3, anchor, picture, stage);
    expect(zoomedIn.fitted).toBe(false);
    expect(pictureToScreen(drawn(zoomedIn), picBefore).x).toBeCloseTo(anchor.x, 6);
    expect(pictureToScreen(drawn(zoomedIn), picBefore).y).toBeCloseTo(anchor.y, 6);

    const zoomedOut = zoomAt(zoomedIn, 0.5, anchor, picture, stage);
    expect(pictureToScreen(drawn(zoomedOut), picBefore).x).toBeCloseTo(anchor.x, 6);
    expect(pictureToScreen(drawn(zoomedOut), picBefore).y).toBeCloseTo(anchor.y, 6);
  });

  it('keeps what the fingers hold under them while a pinch zooms and moves', () => {
    const start = fitView(picture, stage, 24);
    const from = { center: { x: 300, y: 250 }, distance: 100 };
    const held = screenToPicture(drawn(start), from.center);
    const after = pinchView(start, from, { center: { x: 360, y: 280 }, distance: 250 }, picture, stage);
    expect(after.scale).toBeCloseTo(start.scale * 2.5, 6);
    expect(pictureToScreen(drawn(after), held).x).toBeCloseTo(360, 6);
    expect(pictureToScreen(drawn(after), held).y).toBeCloseTo(280, 6);
  });

  it('clamps pan so the picture cannot leave the stage entirely', () => {
    const zoomed = { scale: 2, x: 0, y: 0, fitted: false };
    const farLeft = panView(zoomed, { x: -10000, y: -10000 }, picture, stage);
    expect(farLeft.x + picture.width * farLeft.scale).toBeGreaterThan(0);
    expect(farLeft.y + picture.height * farLeft.scale).toBeGreaterThan(0);

    const farRight = panView(zoomed, { x: 10000, y: 10000 }, picture, stage);
    expect(farRight.x).toBeLessThan(stage.width);
    expect(farRight.y).toBeLessThan(stage.height);

    const tiny = { width: 20, height: 15 };
    const clampedTiny = clampPan({ scale: 1, x: -500, y: 900, fitted: false }, tiny, stage);
    expect(clampedTiny.x).toBeGreaterThanOrEqual(0);
    expect(clampedTiny.y + tiny.height).toBeLessThanOrEqual(stage.height);
  });
});

it('zooms from 10% to 3200% of the screen\'s own pixels, whatever their density', () => {
  const stage = { width: 800, height: 600, density: 2 };
  const picture = { width: 1000, height: 800 };
  const middle = { x: 400, y: 300 };
  const start = fitView(picture, stage);
  expect(zoomAt(start, 100, middle, picture, stage).scale).toBe(MAX_ZOOM / 2);
  expect(zoomAt(start, 0, middle, picture, stage).scale).toBe(MIN_ZOOM / 2);
  expect(fitView({ width: 1, height: 1 }, stage).scale).toBe(MAX_ZOOM / 2);
  // At 3200%, moved to a screen with twice as many pixels: still 3200%, around what was in the middle.
  const near = zoomAt(start, 100, middle, picture, { ...stage, density: 1 });
  const moved = clampView(near, picture, stage);
  expect(moved.scale).toBe(MAX_ZOOM / 2);
  expect((400 - moved.x) / moved.scale).toBeCloseTo((400 - near.x) / near.scale, 6);
});

describe('large photo fit below 10% and steady pinch', () => {
  const big = { width: 10000, height: 6000 };
  const stage = { width: 648, height: 648, density: 1 };

  it('fits at 6%, lets zoom-out reach 6% without jumping up to 10%', () => {
    const fitted = fitView(big, stage, 24);
    expect(fitted.scale).toBeCloseTo(0.06, 6);
    // Zooming out from there stops at it.
    expect(zoomAt(fitted, stepZoom(fitted.scale, -1), { x: 324, y: 324 }, big, stage, 24).scale).toBe(fitted.scale);
    expect(zoomAt(fitted, 0.04, { x: 324, y: 324 }, big, stage, 24).scale).toBeCloseTo(0.06, 6);

    // After zooming in, a step, the wheel and a pinch each go back below 10% to 6%.
    const zoomedIn = zoomAt(fitted, 0.25, { x: 324, y: 324 }, big, stage, 24);
    expect(zoomedIn.scale).toBeCloseTo(0.25, 6);
    expect(zoomAt(zoomedIn, stepZoom(0.1, -1), { x: 324, y: 324 }, big, stage, 24).scale).toBeCloseTo(0.06, 6);
    expect(zoomAt(zoomedIn, 0.05, { x: 324, y: 324 }, big, stage, 24).scale).toBeCloseTo(0.06, 6);
    const pinchedBack = pinchView(
      zoomedIn,
      { center: { x: 324, y: 324 }, distance: 200 },
      { center: { x: 324, y: 324 }, distance: 40 },
      big,
      stage,
      24,
    );
    expect(pinchedBack.scale).toBeCloseTo(0.06, 6);
  });

  it('keeps the zoom across two pinch updates in a row at the same distance', () => {
    const fitted = fitView(big, stage, 24);
    const start = { center: { x: 300, y: 300 }, distance: 120 };
    const first = pinchView(fitted, start, { center: { x: 340, y: 310 }, distance: 120 }, big, stage, 24);
    const second = pinchView(first, { center: { x: 340, y: 310 }, distance: 120 }, { center: { x: 380, y: 320 }, distance: 120 }, big, stage, 24);
    expect(first.scale).toBe(fitted.scale);
    expect(second.scale).toBe(fitted.scale);

    // Even if one finger moves first (shrinking distance below min zoom) and the other catches up:
    const mid = pinchView(fitted, start, { center: { x: 310, y: 300 }, distance: 90 }, big, stage, 24);
    const end = pinchView(fitted, start, { center: { x: 320, y: 300 }, distance: 120 }, big, stage, 24);
    expect(mid.scale).toBeCloseTo(0.06, 6);
    expect(end.scale).toBe(fitted.scale);
  });

  it('raises non-fitted zoom to the new minimum when the stage enlarges', () => {
    const fitted = fitView(big, stage, 24);
    const unfitted = zoomAt(fitted, 0.04, { x: 324, y: 324 }, big, stage, 24);
    expect(unfitted.fitted).toBe(false);
    expect(unfitted.scale).toBeCloseTo(0.06, 6);

    const wider = clampView(unfitted, big, { width: 848, height: 648, density: 1 }, 24);
    expect(wider.fitted).toBe(false);
    expect(wider.scale).toBeCloseTo(0.08, 6);

    const largest = clampView(wider, big, { width: 1248, height: 848, density: 1 }, 24);
    expect(largest.fitted).toBe(false);
    expect(largest.scale).toBeCloseTo(MIN_ZOOM, 6);
  });
});
