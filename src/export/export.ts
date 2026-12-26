import { isLost } from '../core/lost';

export const formats = { png: 'PNG', jpeg: 'JPG', webp: 'WebP', psd: 'PSD' };
export type ExportFormat = keyof typeof formats;
export const defaultQuality = 90;

/** What this browser can write: Safari's engine opens a WebP, but hands back a PNG when asked for one. */
export function writableFormats() {
  let webp = false;
  try {
    const canvas = Object.assign(document.createElement('canvas'), { width: 1, height: 1 });
    webp = canvas.toDataURL('image/webp').startsWith('data:image/webp');
  } catch (error) {
    console.warn('export.webp_unknown', error); // the other formats still save
  }
  return Object.entries(formats).filter(([format]) => format !== 'webp' || webp);
}

export type ExportOptions =
  | { format: 'psd'; name: string }
  | { format: Exclude<ExportFormat, 'psd'>; /** 0–1, for JPG and WebP */ quality?: number };

export function hasTransparency(bitmap: ImageBitmap) {
  // Read strips so a large opaque picture doesn't need another full-sized buffer.
  const canvas = new OffscreenCanvas(bitmap.width, Math.min(256, bitmap.height));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  for (let y = 0; y < bitmap.height; y += canvas.height) {
    const height = Math.min(canvas.height, bitmap.height - y);
    context.clearRect(0, 0, bitmap.width, height);
    context.drawImage(bitmap, 0, -y);
    const { data } = context.getImageData(0, 0, bitmap.width, height);
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  }
  return false;
}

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
  if (options.format === 'psd') {
    const { writePsd } = await import('ag-psd');
    const { width, height } = canvas;
    const imageData = context.getImageData(0, 0, width, height);
    if (isLost(bitmap)) throw new Error('export.picture_lost');
    // Photo reopens the composite. Layer editors need the same pixels in the named layer,
    // whose name has one length byte (255 at most), so it keeps 60 characters.
    const bytes = writePsd({ width, height, imageData, children: [{ name: Array.from(options.name).slice(0, 60).join(''), imageData }] });
    return new Blob([bytes], { type: 'image/vnd.adobe.photoshop' });
  }
  const type = `image/${options.format}`;
  const blob = await canvas.convertToBlob({ type, quality: options.quality ?? defaultQuality / 100 });
  // Asked last, since the browser may lose it at any moment until here.
  if (isLost(bitmap)) throw new Error('export.picture_lost');
  // Browsers without a WebP encoder silently fall back to PNG.
  if (blob.type !== type) throw new Error(`export.unsupported_format: ${type}`);
  return blob;
}

/** "beach.jpg" with "no-background" and png → "beach-no-background.png". */
export function downloadName(opened: string, format: ExportFormat, suffix?: string): string {
  // A Linux file name can hold \ or :, which some Windows zip tools read as folders.
  const base = opened.replace(/\.(png|jpe?g|webp|avif|hei[cf]|gif|bmp|psd|tiff?)$/i, '').replace(/[\\/:*?"<>|]/g, '-') || 'picture';
  const extension = formats[format].toLowerCase();
  return `${base}${suffix ? `-${suffix}` : ''}.${extension}`;
}
