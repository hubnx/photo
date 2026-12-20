export interface FittedRect {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

/** Margin kept around the fitted picture in CSS pixels (matches --space-24 at standard size). */
export const DEFAULT_STAGE_MARGIN = 24;

/**
 * Fits a picture inside the stage with a margin on every side, centered.
 * Part p05 (zoom and pan) replaces this single function.
 */
export function fit(
  pictureWidth: number,
  pictureHeight: number,
  stageWidth: number,
  stageHeight: number,
  margin: number = DEFAULT_STAGE_MARGIN,
): FittedRect {
  if (pictureWidth <= 0 || pictureHeight <= 0 || stageWidth <= 0 || stageHeight <= 0) {
    return { x: 0, y: 0, width: 0, height: 0, scale: 1 };
  }

  const clampedMargin = Math.max(0, Math.min(margin, Math.min(stageWidth, stageHeight) / 2 - 1));
  const availableWidth = Math.max(1, stageWidth - clampedMargin * 2);
  const availableHeight = Math.max(1, stageHeight - clampedMargin * 2);

  const scale = Math.min(availableWidth / pictureWidth, availableHeight / pictureHeight);
  const width = pictureWidth * scale;
  const height = pictureHeight * scale;
  const x = (stageWidth - width) / 2;
  const y = (stageHeight - height) / 2;

  return { x, y, width, height, scale };
}
