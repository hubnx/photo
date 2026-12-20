import { describe, expect, it } from 'vitest';
import { sniffFormat } from './format';

describe('picture signatures', () => {
  it.each([
    ['\x89PNG\r\n\x1a\n', 'png'],
    ['\xff\xd8\xff', 'jpg'],
    ['RIFF\0\0\0\0WEBP', 'webp'],
    ['GIF87a', 'gif'],
    ['GIF89a', 'gif'],
    ['BM', undefined],
    ['BMI is a body mass index', undefined],
    ['8BPS', 'psd'],
    ['\0\0\0\x18ftypavif', 'avif'],
    ['\0\0\0\x18ftypavis', 'avif'],
    ['\0\0\0\x18ftypheic', 'heic'],
    ['\0\0\0\x18ftypheix', 'heic'],
    ['\0\0\0\x18ftypmif1\0\0\0\0avif', 'avif'],
    ['\0\0\0\x10ftypmif1\0\0\0\0avif', 'heic'],
    ['\0\0\0\x18ftypmp42', undefined],
    ['RIFF\0\0\0\0WAVE', undefined],
    ['\xff\xd8', undefined],
    ['photo.png', undefined],
    ['', undefined],
  ])('recognizes %j as %s', (signature, format) => {
    expect(sniffFormat(Uint8Array.from(signature, c => c.charCodeAt(0)))).toBe(format);
  });

  it.each([12, 40, 52, 56, 108, 124])('checks BMP file and pixel bounds for DIB size %i', dib => {
    const size = 14 + dib + 4;
    const header = (offset: number, length = dib) =>
      Uint8Array.of(66, 77, size, 0, 0, 0, 0, 0, 0, 0, offset, 0, 0, 0, length, 0, 0, 0);
    expect(sniffFormat(header(14 + dib), size)).toBe('bmp');
    expect(sniffFormat(header(14 + dib), size - 1)).toBeUndefined();
    expect(sniffFormat(header(13 + dib), size)).toBeUndefined();
    expect(sniffFormat(header(size), size)).toBeUndefined();
    expect(sniffFormat(header(14 + dib, 11), size)).toBeUndefined();
  });
});
