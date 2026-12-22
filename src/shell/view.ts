import type { Point } from '../core/types';

export type { Point };
export interface Size { width: number; height: number }
/** The stage in CSS pixels, each of them `density` screen pixels; it takes a whole number of those. */
export interface Stage extends Size { density: number }
export interface Pinch { center: Point; distance: number }
export interface ViewState {
  /** CSS pixels for each picture pixel. The zoom, as a person reads it, is `scale * density`. */
  scale: number;
  /** Top-left of the picture in stage CSS pixels. */
  x: number;
  y: number;
  /** Re-fit automatically when the stage resizes. */
  fitted: boolean;
}

export const DEFAULT_STAGE_MARGIN = 24;
// Zooms count screen pixels: at 1, or 100%, each picture pixel takes one of them, as sharp as the screen can show it.
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 32;
/** Above 400%, draw nearest-neighbour so individual pixels show. */
export const PIXELATED_ABOVE = 4;
const MIN_VISIBLE_PX = 48;

export const ZOOM_STEPS: readonly number[] = [
  0.1, 0.15, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 32,
];

export const isPixelated = (zoom: number): boolean => zoom > PIXELATED_ABOVE;
/** A long panorama fits below half a percent, which must not read 0%. */
export const formatZoom = (zoom: number): string => `${Math.max(1, Math.round(zoom * 100))}%`;

/** The next step up or down. Below the last one it is 0, for zoomAt to stop at the smallest zoom allowed. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const epsilon = 1e-4;
  if (direction > 0) return ZOOM_STEPS.find((step) => step > zoom * (1 + epsilon)) ?? MAX_ZOOM;
  return ZOOM_STEPS.findLast((step) => step < zoom * (1 - epsilon)) ?? 0;
}

/** A wheel event's delta in CSS pixels, whether it counts pixels, lines (mode 1) or pages (mode 2). */
export function wheelPixels(delta: number, deltaMode: number): number {
  return deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * 100 : delta;
}

export function wheelZoomFactor(deltaY: number, deltaMode: number): number {
  const pixels = wheelPixels(deltaY, deltaMode);
  return Math.exp(-Math.max(-80, Math.min(80, pixels)) * 0.004);
}

/** The picture as it is drawn, in stage CSS pixels: where its corner is, and what one of its pixels takes each way. */
export interface Drawn { x: number; y: number; scaleX: number; scaleY: number }

/** Maps a point in picture pixels to stage CSS pixels. */
export function pictureToScreen(drawn: Drawn, point: Point): Point {
  return { x: drawn.x + point.x * drawn.scaleX, y: drawn.y + point.y * drawn.scaleY };
}

/** Maps a point in stage CSS pixels to picture pixels. */
export function screenToPicture(drawn: Drawn, point: Point): Point {
  return { x: (point.x - drawn.x) / drawn.scaleX, y: (point.y - drawn.y) / drawn.scaleY };
}

function clampAxis(pos: number, drawn: number, stage: number): number {
  const keep = Math.min(MIN_VISIBLE_PX, drawn, stage);
  return Math.min(stage - keep, Math.max(keep - drawn, pos));
}

/** Keeps at least a slice of the picture inside the stage so panning cannot lose it. */
export function clampPan(view: ViewState, picture: Size, stage: Size): ViewState {
  if (picture.width <= 0 || picture.height <= 0 || stage.width <= 0 || stage.height <= 0) return view;
  return {
    ...view,
    x: clampAxis(view.x, picture.width * view.scale, stage.width),
    y: clampAxis(view.y, picture.height * view.scale, stage.height),
  };
}

/** Fits a picture inside the stage with a margin on every side, centered. */
export function fitView(picture: Size, stage: Stage, margin = DEFAULT_STAGE_MARGIN): ViewState {
  if (picture.width <= 0 || picture.height <= 0 || stage.width <= 0 || stage.height <= 0) {
    return { scale: 1, x: 0, y: 0, fitted: true };
  }
  const pad = Math.max(0, Math.min(margin, Math.min(stage.width, stage.height) / 2 - 1));
  const availW = Math.max(1, stage.width - pad * 2);
  const availH = Math.max(1, stage.height - pad * 2);
  const scale = Math.min(MAX_ZOOM / stage.density, availW / picture.width, availH / picture.height);
  return { scale, x: (stage.width - picture.width * scale) / 2, y: (stage.height - picture.height * scale) / 2, fitted: true };
}

/** A box on the stage, in whole screen pixels. */
export interface Box { left: number; top: number; width: number; height: number }

/**
 * Where the picture is drawn: `whole`, all of it, and `seen`, its part on the stage. Both in whole screen pixels, or its
 * edges would blur, and at 100% every pixel of it. The thinnest picture still takes one.
 */
export function placePicture(view: ViewState, picture: Size, stage: Stage): { whole: Box; seen: Box } {
  const along = (start: number, length: number, limit: number) => {
    const end = Math.round(limit * stage.density);
    const size = Math.max(1, Math.round(length * stage.density));
    const from = Math.min(end - 1, Math.max(1 - size, Math.round(start * stage.density)));
    const first = Math.max(0, from);
    return { from, size, first, seen: Math.min(end, from + size) - first };
  };
  const x = along(view.x, picture.width * view.scale, stage.width);
  const y = along(view.y, picture.height * view.scale, stage.height);
  return {
    whole: { left: x.from, top: y.from, width: x.size, height: y.size },
    seen: { left: x.first, top: y.first, width: x.seen, height: y.seen },
  };
}

/** The smallest allowed scale: 10%, or Fit where that is smaller. */
function minScale(picture: Size, stage: Stage, margin = DEFAULT_STAGE_MARGIN): number {
  return Math.min(MIN_ZOOM / stage.density, fitView(picture, stage, margin).scale);
}

/** Enforces the zoom's and the pan's bounds on a non-fitted view, after the stage or the screen has changed. */
export function clampView(view: ViewState, picture: Size, stage: Stage, margin = DEFAULT_STAGE_MARGIN): ViewState {
  if (picture.width <= 0 || picture.height <= 0 || stage.width <= 0 || stage.height <= 0) return view;
  const floor = minScale(picture, stage, margin);
  if (view.scale < floor) {
    return {
      scale: floor,
      x: (stage.width - picture.width * floor) / 2,
      y: (stage.height - picture.height * floor) / 2,
      fitted: false,
    };
  }
  const middle = { x: stage.width / 2, y: stage.height / 2 };
  return view.scale > MAX_ZOOM / stage.density ? zoomAt(view, view.scale, middle, picture, stage, margin) : clampPan(view, picture, stage);
}

/** Zooms to nextScale and brings what was under `from` under `to`. */
function zoomBetween(view: ViewState, nextScale: number, from: Point, to: Point, picture: Size, stage: Stage, margin: number): ViewState {
  const scale = Math.min(MAX_ZOOM / stage.density, Math.max(minScale(picture, stage, margin), nextScale));
  const factor = scale / view.scale;
  return clampPan(
    { scale, x: to.x - (from.x - view.x) * factor, y: to.y - (from.y - view.y) * factor, fitted: false }, picture, stage,
  );
}

/** Zooms to nextScale while keeping the picture pixel under anchor fixed on screen. */
export function zoomAt(view: ViewState, nextScale: number, anchor: Point, picture: Size, stage: Stage, margin = DEFAULT_STAGE_MARGIN): ViewState {
  return zoomBetween(view, nextScale, anchor, anchor, picture, stage, margin);
}

/** Updates zoom and pan from a two-finger pinch; an unchanged distance keeps the zoom. */
export function pinchView(view: ViewState, from: Pinch, to: Pinch, picture: Size, stage: Stage, margin = DEFAULT_STAGE_MARGIN): ViewState {
  if (from.distance <= 0 || to.distance <= 0 || to.distance === from.distance) {
    return panView(view, { x: to.center.x - from.center.x, y: to.center.y - from.center.y }, picture, stage);
  }
  return zoomBetween(view, view.scale * (to.distance / from.distance), from.center, to.center, picture, stage, margin);
}

export function panView(view: ViewState, delta: Point, picture: Size, stage: Size): ViewState {
  return clampPan({ ...view, x: view.x + delta.x, y: view.y + delta.y, fitted: false }, picture, stage);
}
