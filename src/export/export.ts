// Downloads. The browser re-encodes every export, so no metadata (location included) leaves with it.
// Part 15 (docs/release-1.md) adds PSD, the quality slider's dialog and the file names.

export type ExportFormat = 'png' | 'jpeg' | 'webp';
export type ExportOptions = { format: ExportFormat; /** 0–1, for JPG and WebP */ quality?: number };

export async function exportPicture(bitmap: ImageBitmap, options: ExportOptions): Promise<Blob> {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('export: no 2D canvas');
  if (options.format === 'jpeg') {
    // JPG has no transparency: put the picture on white, not black.
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.drawImage(bitmap, 0, 0);
  return canvas.convertToBlob({ type: `image/${options.format}`, quality: options.quality });
}

/** "beach.jpg" with "no-background" and png → "beach-no-background.png". */
export function downloadName(opened: string, format: ExportFormat, suffix?: string): string {
  // A Linux file name can hold \ or :, which some Windows zip tools read as folders.
  const base = opened.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '-') || 'picture';
  const extension = format === 'jpeg' ? 'jpg' : format;
  return `${base}${suffix ? `-${suffix}` : ''}.${extension}`;
}
