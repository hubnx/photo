import { removeBackground } from '@hubnx/picture-models';
import type { PlatformSize, Rectangle } from '@hubnx/web-parts/platform-sizes';

export async function findSubject(bitmap: ImageBitmap, signal: AbortSignal): Promise<Rectangle | undefined> {
  try {
    const { mask, cutout } = await removeBackground(bitmap, { signal });
    cutout.close();
    let left = mask.width, top = mask.height, right = -1, bottom = -1;
    for (let i = 0; i < mask.values.length; i++) {
      if (!mask.values[i]) continue;
      const x = i % mask.width, y = Math.floor(i / mask.width);
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = y;
    }
    if (right >= 0) return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
  } catch (error) {
    if (!signal.aborted) console.warn('resize-for-social.mask_failed', error);
  }
}

// Prefer a full bleed crop where the safe area leaves room to shift the subject.
function offset(image: number, output: number, start: number, slack: number) {
  const centered = start + slack / 2;
  if (image < output) return centered;
  const filled = Math.max(output - image, Math.min(0, centered));
  return Math.max(start, Math.min(start + slack, filled));
}

export function frame(image: Pick<ImageBitmap, 'width' | 'height'>, size: PlatformSize, subject?: Rectangle) {
  const { width, height, safe } = size;
  if (!subject) {
    const scale = Math.max(width / image.width, height / image.height);
    return { scale, x: (width - image.width * scale) / 2, y: (height - image.height * scale) / 2 };
  }
  // For profiles the shared safe rectangle is already inscribed in the circle.
  const scale = Math.min(safe.width / subject.width, safe.height / subject.height);
  return {
    scale,
    x: offset(image.width * scale, width, safe.x - subject.x * scale, safe.width - subject.width * scale),
    y: offset(image.height * scale, height, safe.y - subject.y * scale, safe.height - subject.height * scale),
  };
}

export function draw(context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  bitmap: ImageBitmap, size: PlatformSize, subject?: Rectangle) {
  const { scale, x, y } = frame(bitmap, size, subject);
  context.drawImage(bitmap, x, y, bitmap.width * scale, bitmap.height * scale);
}
