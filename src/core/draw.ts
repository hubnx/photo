/** Above 400%, the single pixels show. (0.001: a zoom worked out from sizes comes out a digit over.) */
export const isPixelated = (zoom: number): boolean => zoom > 4.001;

/**
 * Draws a picture as the stage shows it. `whole` is where all of it would lie, in the canvas's pixels; only the part on
 * the canvas is drawn, so a zoomed-in picture costs no more.
 */
export function drawPicture(
  canvas: { width: number; height: number }, context: CanvasRenderingContext2D, bitmap: ImageBitmap,
  whole: { left: number; top: number; width: number; height: number }, zoom: number,
): void {
  // What one picture pixel takes on the canvas.
  const sizeX = whole.width / bitmap.width;
  const sizeY = whole.height / bitmap.height;
  const sx = Math.max(0, Math.floor(-whole.left / sizeX));
  const sy = Math.max(0, Math.floor(-whole.top / sizeY));
  const sw = Math.min(bitmap.width, Math.ceil((canvas.width - whole.left) / sizeX)) - sx;
  const sh = Math.min(bitmap.height, Math.ceil((canvas.height - whole.top) / sizeY)) - sy;
  context.imageSmoothingEnabled = !isPixelated(zoom);
  // The default leaves a large picture's thin lines jagged when it is shown small.
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, sx, sy, sw, sh, whole.left + sx * sizeX, whole.top + sy * sizeY, sw * sizeX, sh * sizeY);
}
