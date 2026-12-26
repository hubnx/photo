import { afterEach, expect, it, vi } from 'vitest';
import { downloadName, exportPicture, hasTransparency } from './export';
import { sizePreview } from './preview';

it('names a download after the opened file', () => {
  expect(downloadName('beach.jpg', 'png', 'no-background')).toBe('beach-no-background.png');
  expect(downloadName('beach.photo.HEIC', 'jpeg')).toBe('beach.photo.jpg');
  expect(downloadName('holiday.v2', 'png')).toBe('holiday.v2.png');
  expect(downloadName('..\\..\\x:y.png', 'png', 'story')).toBe('..-..-x-y-story.png');
  expect(downloadName('.png', 'webp')).toBe('picture.webp');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const bitmap = { width: 2, height: 1 } as ImageBitmap;
const pixels = { width: 2, height: 1, data: new Uint8ClampedArray([5, 6, 7, 255, 0, 0, 0, 0]) };
function stubCanvas() {
  const context = { clearRect: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn(), getImageData: () => pixels };
  const convertToBlob = vi.fn(({ type }) => new Blob([], { type }));
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return context; }
    convertToBlob = convertToBlob;
  });
  return { context, convertToBlob };
}

it.each(['png', 'jpeg', 'webp'] as const)('encodes %s with the matching extension and only fills JPG white', async format => {
  const { context, convertToBlob } = stubCanvas();
  const blob = await exportPicture(bitmap, { format });
  expect(blob.type).toBe(`image/${format}`);
  expect(downloadName('photo', format)).toBe(format === 'jpeg' ? 'photo.jpg' : `photo.${format}`);
  expect(convertToBlob).toHaveBeenCalledWith({ type: blob.type, quality: 0.9 });
  if (format === 'jpeg') {
    expect(context).toMatchObject({ fillStyle: '#ffffff' });
    expect(context.fillRect).toHaveBeenCalledBefore(context.drawImage);
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 2, 1);
  } else expect(context.fillRect).not.toHaveBeenCalledWith(0, 0, 2, 1);
});

it('detects transparency even after an opaque pixel', () => {
  stubCanvas();
  expect(hasTransparency(bitmap)).toBe(true);
});

it('writes one named PSD layer and a matching composite with transparency', async () => {
  stubCanvas();
  const { readPsd, initializeCanvas } = await import('ag-psd');
  initializeCanvas(() => { throw Error(); }, undefined, (width, height) =>
    ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData);
  const name = downloadName('coast.png', 'psd');
  expect(name).toBe('coast.psd');
  const blob = await exportPicture(bitmap, { format: 'psd', name });
  expect(blob.type).toBe('image/vnd.adobe.photoshop');
  const psd = readPsd(await blob.arrayBuffer(), { useImageData: true });
  expect(psd.children).toMatchObject([{ name, imageData: pixels }]);
  expect(psd.imageData).toEqual(pixels);
});

it('waits 300 ms after the last change and reuses the preview for Download', async () => {
  vi.useFakeTimers();
  const slow = new Promise<Blob>(resolve => setTimeout(() => resolve(new Blob(['old size'])), 900));
  const encode = vi.fn(async () => new Blob(['abc'])).mockReturnValueOnce(slow);
  const show = vi.fn();
  const preview = sizePreview(encode, show);
  preview.schedule();
  vi.advanceTimersByTime(200);
  preview.schedule();
  vi.advanceTimersByTime(299);
  expect(encode).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(encode).toHaveBeenCalledOnce();
  preview.schedule();
  await vi.advanceTimersByTimeAsync(300);
  await vi.advanceTimersByTimeAsync(100);
  expect(show).toHaveBeenCalledExactlyOnceWith(3);
  expect((await preview.download()).size).toBe(3);
  expect(encode).toHaveBeenCalledTimes(2);
});
