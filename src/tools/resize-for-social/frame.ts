import { removeBackground, type Progress } from '@hubnx/picture-models';
import type { PlatformSize, Rectangle } from '@hubnx/web-parts/platform-sizes';

export interface Subject extends Rectangle {
  /** Nothing stands behind it, so it may stand whole in the frame, with room around it. */
  isCutOut?: boolean;
}

/** The box around every opacity over `least`, or null when there is none. */
function boundsOf(opacities: ArrayLike<number>, width: number, least: number): Rectangle | null {
  let left = width, top = -1, right = -1, bottom = -1;
  for (let i = 0; i < opacities.length; i++) {
    if (opacities[i]! <= least) continue;
    const x = i % width;
    left = Math.min(left, x);
    right = Math.max(right, x);
    bottom = Math.floor(i / width);
    if (top < 0) top = bottom;
  }
  return top < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** The box around the subject, found with Remove background's model; rejects when that can't be fetched or run, or finds none. */
export async function findSubject(bitmap: ImageBitmap, signal: AbortSignal, onProgress?: (progress: Progress) => void): Promise<Subject> {
  const { mask, cutout } = await removeBackground(bitmap, { signal, onProgress });
  cutout.close();
  const box = boundsOf(mask.values, mask.width, 127);
  if (!box) throw new Error('resize-for-social.no_subject: the mask is sure of nothing');
  return box;
}

/** The box around what shows of a picture without a background, a cut-out or a logo; null for any other picture. */
export function cutOutBox(bitmap: ImageBitmap): Subject | null {
  const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height)); // enough to place it by
  const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
  const context = new OffscreenCanvas(width, height).getContext('2d')!;
  context.drawImage(bitmap, 0, 0, width, height);
  const opacities = context.getImageData(0, 0, width, height).data.filter((_, i) => i % 4 === 3);
  const box = boundsOf(opacities, width, 9);
  let missing = 0, clear = 0;
  for (const opacity of opacities) {
    missing += 255 - opacity; // an edge, blurred in the smaller copy, counts by how much of it is missing
    if (opacity < 10) clear += 255;
  }
  // A tenth of the picture: round corners are no missing background. Nor is a picture that is faint all over.
  if (!box || missing < opacities.length * 255 / 10 || clear < missing / 2) return null;
  const [across, down] = [bitmap.width / width, bitmap.height / height];
  return { x: box.x * across, y: box.y * down, width: box.width * across, height: box.height * down, isCutOut: true };
}

/**
 * Where the picture goes in a size's frame. It always fills the frame, for bars at the sides help nobody, and moves until
 * its subject is in the middle of the safe area, or as near as the picture's edges let it. A cut-out stands there whole.
 */
export function frame(image: Pick<ImageBitmap, 'width' | 'height'>, size: PlatformSize, subject?: Subject) {
  const { width, height, safe } = size;
  const filling = Math.max(width / image.width, height / image.height);
  if (!subject) return { scale: filling, x: (width - image.width * filling) / 2, y: (height - image.height * filling) / 2 };

  // For profiles the shared safe rectangle is already inscribed in the circle.
  const whole = Math.min(safe.width / subject.width, safe.height / subject.height);
  // A profile picture comes closer to a small subject, though not past the picture's own pixels.
  const scale = subject.isCutOut ? whole : size.shape === 'circle' ? Math.max(filling, Math.min(whole, 1)) : filling;
  const x = safe.x + (safe.width - subject.width * scale) / 2 - subject.x * scale;
  const middle = safe.y + (safe.height - subject.height * scale) / 2 - subject.y * scale;
  if (subject.isCutOut) return { scale, x, y: middle };
  // Of a standing figure there is no room for, the head stays; of anything else, the middle.
  const isStanding = subject.height > 2 * subject.width && subject.height * scale > safe.height;
  const y = isStanding ? safe.y - subject.y * scale : middle;
  const fill = (at: number, length: number, output: number) => Math.min(0, Math.max(output - length * scale, at));
  return { scale, x: fill(x, image.width, width), y: fill(y, image.height, height) };
}

export function draw(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  bitmap: ImageBitmap, size: PlatformSize, subject?: Subject) {
  const { scale, x, y } = frame(bitmap, size, subject);
  context.drawImage(bitmap, x, y, bitmap.width * scale, bitmap.height * scale);
}
