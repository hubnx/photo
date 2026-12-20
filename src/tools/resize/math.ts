export const MIN_SIDE = 1;
export const MAX_SIDE = 16_384;

export type ResizeUnit = 'px' | '%';
export type ResizeMode = 'resize' | 'canvas';
export type ResizeAxis = 'width' | 'height';
export interface PixelSize { width: number; height: number; }
export interface SideEdit { axis: ResizeAxis; rawValue: string; unit: ResizeUnit; locked: boolean; }
export type AnchorId =
  | 'top-left' | 'top-center' | 'top-right'
  | 'middle-left' | 'center' | 'middle-right'
  | 'bottom-left' | 'bottom-center' | 'bottom-right';

export interface AnchorSpec { id: AnchorId; col: 0 | 1 | 2; row: 0 | 1 | 2; label: string; }

export const ANCHORS: readonly AnchorSpec[] = [
  { id: 'top-left', col: 0, row: 0, label: 'Top left' },
  { id: 'top-center', col: 1, row: 0, label: 'Top center' },
  { id: 'top-right', col: 2, row: 0, label: 'Top right' },
  { id: 'middle-left', col: 0, row: 1, label: 'Middle left' },
  { id: 'center', col: 1, row: 1, label: 'Center' },
  { id: 'middle-right', col: 2, row: 1, label: 'Middle right' },
  { id: 'bottom-left', col: 0, row: 2, label: 'Bottom left' },
  { id: 'bottom-center', col: 1, row: 2, label: 'Bottom center' },
  { id: 'bottom-right', col: 2, row: 2, label: 'Bottom right' },
];

/** Whole pixels for a typed px or % value; the tiny bias prevents half-pixels like 32.3% of 500 from rounding down. */
export function toPixels(value: number, original: number, unit: ResizeUnit): number {
  if (!Number.isFinite(value)) return Number.NaN;
  return unit === 'px' ? Math.round(value) : Math.round((original * value) / 100 + 1e-9);
}

/** Display value for a whole-pixel size in the active unit; never fed back into the target on unit switches. */
export function fromPixels(pixels: number, original: number, unit: ResizeUnit): number {
  return unit === 'px' ? Math.round(pixels) : Math.round((pixels / original) * 10000) / 100;
}

/** Locked opposite side in whole pixels, derived from the already-rounded edited side. */
export function lockedPixels(editedPixels: number, editedOriginal: number, otherOriginal: number): number {
  if (!Number.isFinite(editedPixels)) return Number.NaN;
  return Math.round((Math.round(editedPixels) * otherOriginal) / editedOriginal);
}

/** Applies one field edit to the whole-pixel target; an empty field leaves the target unchanged. */
export function editTargetSize(
  current: PixelSize, original: PixelSize, edit: SideEdit,
): { target: PixelSize; updatedOther: boolean } {
  const trimmed = edit.rawValue.trim();
  if (trimmed === '') return { target: current, updatedOther: false };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return { target: current, updatedOther: false };
  const otherAxis: ResizeAxis = edit.axis === 'width' ? 'height' : 'width';
  const pixels = toPixels(parsed, original[edit.axis], edit.unit);
  const updatedOther = edit.locked && pixels > 0;
  const other = updatedOther
    ? lockedPixels(pixels, original[edit.axis], original[otherAxis])
    : current[otherAxis];
  const target = edit.axis === 'width' ? { width: pixels, height: other } : { width: other, height: pixels };
  return { target, updatedOther };
}

export function sideError(pixels: number): string | null {
  return !Number.isFinite(pixels) || pixels < MIN_SIDE || pixels > MAX_SIDE ? '1 to 16,384 px' : null;
}

function alignOffset(source: number, target: number, align: 0 | 1 | 2): number {
  return align === 0 ? 0 : align === 2 ? target - source : Math.floor((target - source) / 2);
}

export function anchorOffset(
  sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number, anchor: AnchorId,
): { x: number; y: number } {
  const { col, row } = ANCHORS.find((item) => item.id === anchor) ?? ANCHORS[4]!;
  return { x: alignOffset(sourceWidth, targetWidth, col), y: alignOffset(sourceHeight, targetHeight, row) };
}

/** Halving schedule for large reductions so downscaling stays crisp. */
export function resampleSteps(
  sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number,
): Array<{ width: number; height: number }> {
  const steps: Array<{ width: number; height: number }> = [];
  let width = sourceWidth, height = sourceHeight;
  while (width > targetWidth * 2 || height > targetHeight * 2) {
    if (width > targetWidth * 2) width = Math.round(width / 2);
    if (height > targetHeight * 2) height = Math.round(height / 2);
    steps.push({ width, height });
  }
  steps.push({ width: targetWidth, height: targetHeight });
  return steps;
}

export const resizeStepName = (width: number, height: number) => `Resize to ${width} \u00d7 ${height}`;
export const canvasStepName = (width: number, height: number) => `Canvas ${width} \u00d7 ${height}`;
