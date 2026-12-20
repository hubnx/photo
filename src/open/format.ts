export type Format = 'png' | 'jpg' | 'webp' | 'avif' | 'gif' | 'bmp' | 'psd' | 'heic';

export function sniffFormat(bytes: Uint8Array, fileSize = bytes.length): Format | undefined {
  const signature = String.fromCharCode(...bytes.subarray(0, 12));
  if (signature.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (signature.startsWith('\xff\xd8\xff')) return 'jpg';
  if (signature.startsWith('RIFF') && signature.slice(8) === 'WEBP') return 'webp';
  if (signature.startsWith('GIF87a') || signature.startsWith('GIF89a')) return 'gif';
  if (signature.startsWith('BM') && bytes.length >= 18) {
    const view = new DataView(bytes.buffer, bytes.byteOffset);
    const dib = view.getUint32(14, true);
    const pixels = view.getUint32(10, true);
    if (view.getUint32(2, true) === fileSize && [12, 40, 52, 56, 108, 124].includes(dib)
      && pixels >= 14 + dib && pixels < fileSize) return 'bmp';
  }
  if (signature.startsWith('8BPS')) return 'psd';
  if (signature.slice(4, 8) !== 'ftyp') return;

  const brand = signature.slice(8);
  const isAvif = (value: string) => value === 'avif' || value === 'avis';
  if (isAvif(brand)) return 'avif';
  if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs'].includes(brand)) return 'heic';

  // Generic HEIF brands can also carry AVIF. Check compatible brands inside ftyp only.
  if (brand === 'mif1' || brand === 'msf1') {
    const boxLength = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
    const end = Math.min(boxLength, bytes.length);
    for (let offset = 16; offset + 4 <= end; offset += 4) {
      const compatible = String.fromCharCode(...bytes.subarray(offset, offset + 4));
      if (isAvif(compatible)) return 'avif';
    }
    return 'heic';
  }
}
