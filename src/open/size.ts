import { BMP } from 'image-size/types/bmp';
import { GIF } from 'image-size/types/gif';
import { HEIF } from 'image-size/types/heif';
import { JPG } from 'image-size/types/jpg';
import { PNG } from 'image-size/types/png';
import { PSD } from 'image-size/types/psd';
import { View } from 'image-size/types/view';
import { WEBP } from 'image-size/types/webp';
import { OpenError } from './error';
import type { Format } from './format';

const readers = { png: PNG, jpg: JPG, webp: WEBP, avif: HEIF, heic: HEIF, gif: GIF, bmp: BMP, psd: PSD };
const megapixelLimit = 50;

export function sizeWarning({ width, height }: { width: number; height: number }): OpenError | undefined {
  const megapixels = width * height / 1_000_000;
  if (megapixels <= megapixelLimit) return;
  return new OpenError(
    'too-large',
    `This picture is ${width} × ${height} pixels (${megapixels} megapixels). Opening it may use too much memory. Try a smaller copy or open it anyway.`,
  );
}

function headerSize(format: Format, header: Uint8Array) {
  const view = View.from(header);
  try {
    // The older BITMAPCOREHEADER has 16-bit dimensions, unlike Windows BMP.
    if (format === 'bmp' && view.u32le(14) === 12) {
      return { width: view.u16le(18), height: view.u16le(20) };
    }
    const size = readers[format].calculate(view);
    // HEIF may list a thumbnail or tile before the full picture.
    return size.images?.reduce((largest, item) =>
      item.width * item.height > largest.width * largest.height ? item : largest,
    ) ?? size;
  } catch (error) {
    // Dimensions can follow a long metadata block. The decoded bitmap gets checked too.
    if (error instanceof TypeError || error instanceof RangeError) return;
    throw error;
  }
}

async function jpegSize(file: File) {
  // Only the marker and length are needed to seek past each metadata segment.
  for (let offset = 2; offset + 4 <= file.size;) {
    const segment = new View(await file.slice(offset, offset + 4).arrayBuffer());
    const marker = segment.u16be(0);
    if (marker === 0xffff) { offset++; continue; }
    const length = segment.u16be(2);
    if (marker < 0xff00 || marker === 0xffda || marker === 0xffd9 || length < 2) break;
    if (marker >= 0xffc0 && marker <= 0xffc2) {
      const frame = new Blob([file.slice(0, 2), file.slice(offset, offset + 9)]);
      const size = JPG.calculate(new View(await frame.arrayBuffer()));
      if (length >= 7 && size.width && size.height) return size;
      break;
    }
    offset += length + 2;
  }
  throw new TypeError('Missing JPEG frame size');
}

export async function checkHeaderSize(file: File, format: Format, header: Uint8Array) {
  let size = format === 'jpg' ? await jpegSize(file) : headerSize(format, header);
  const variable = format === 'heic' || format === 'avif';
  const limit = Math.min(file.size, 4 * 1024 * 1024);
  while (!size && variable && header.length < limit) {
    const length = Math.min(header.length * 4, limit);
    const extended = new Uint8Array(length);
    extended.set(header);
    extended.set(new Uint8Array(await file.slice(header.length, length).arrayBuffer()), header.length);
    header = extended;
    size = headerSize(format, header);
  }
  return size && sizeWarning(size);
}
