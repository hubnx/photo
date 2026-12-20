import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEditor } from '../core/editor';
import { openFile } from './open';

function resource(id: number, data: number[]) {
  const padding = data.length % 2 ? [0] : [];
  return [56, 66, 73, 77, id >> 8, id & 255, 0, 0, 0, 0, 0, data.length, ...data, ...padding];
}

// One row, no layers. Only the composite carries the test colors.
function psd({
  composite = [0, 0, 17, 34, 51], resources = [] as number[], depth = 8, mode = 3, channels = 3, width = 1,
} = {}) {
  return new File(['8BPS', new Uint8Array([
    0, 1, 0, 0, 0, 0, 0, 0, 0, channels,
    0, 0, 0, 1, 0, 0, 0, width, 0, depth, 0, mode,
    0, 0, 0, 0, 0, 0, 0, resources.length, ...resources, 0, 0, 0, 0,
    ...composite,
  ])], 'renamed.jpg');
}

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  // Supply just the canvas allocation the PSD reader needs in Node.
  const createImageData = (width: number, height: number) => ({
    width, height, data: new Uint8ClampedArray(width * height * 4),
  });
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ({ createImageData }) }),
  });
});

it('decodes the flattened PSD pixel without applying saved selections as opacity', async () => {
  const bitmap = { width: 1, height: 1 };
  const decode = vi.fn().mockResolvedValue(bitmap);
  vi.stubGlobal('createImageBitmap', decode);
  const editor = createEditor();

  await openFile(psd(), editor);
  const pixel = {
    width: 1, height: 1, data: new Uint8ClampedArray([17, 34, 51, 255]),
  };
  expect(decode).toHaveBeenCalledWith(pixel);
  const selection = resource(1006, [1, 65]); // One saved channel named A.
  await openFile(psd({
    resources: selection, channels: 4, composite: [0, 0, 17, 34, 51, 0],
  }), createEditor());
  expect(decode).toHaveBeenLastCalledWith(pixel);
  // An unnamed saved selection is not opacity either.
  await openFile(psd({ channels: 4, composite: [0, 0, 17, 34, 51, 0] }), createEditor());
  expect(decode).toHaveBeenLastCalledWith(pixel);
  expect(editor.picture()?.bitmap).toBe(bitmap);
});

it('reads the gray pixel after both RLE lengths and skips the saved selection', async () => {
  const decode = vi.fn().mockResolvedValue({ width: 1, height: 1 });
  vi.stubGlobal('createImageBitmap', decode);
  await openFile(psd({
    mode: 1, channels: 2, resources: resource(1006, [1, 65]),
    composite: [0, 1, 0, 2, 0, 2, 0, 78, 0, 0],
  }), createEditor());
  expect(decode).toHaveBeenCalledWith(expect.objectContaining({
    data: new Uint8ClampedArray([78, 78, 78, 255]),
  }));
});

it('rejects empty, no-op and short RLE rows before creating a bitmap', async () => {
  const decode = vi.fn();
  vi.stubGlobal('createImageBitmap', decode);
  for (const row of [[], [128], [0, 17]]) {
    const file = psd({ mode: 1, channels: 1, width: 2, composite: [0, 1, 0, row.length, ...row] });
    await expect(openFile(file, createEditor())).rejects.toMatchObject({ code: 'broken' });
  }
  expect(decode).not.toHaveBeenCalled();
});

it('rejects a Photoshop placeholder even when there are composite pixels', async () => {
  const placeholder = resource(1057, [
    0, 0, 0, 1, 0, // version, hasRealMergedData
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  ]);
  await expect(openFile(psd({ resources: placeholder }), createEditor())).rejects.toMatchObject({
    code: 'broken', message: expect.stringContaining('no flattened picture'),
  });
});

it('explains how to save a PSD that has no composite section', async () => {
  await expect(openFile(psd({ composite: [] }), createEditor())).rejects.toMatchObject({
    name: 'OpenError', code: 'broken',
    message: expect.stringMatching(/no flattened picture.*Maximize Compatibility/),
  });
});

it('rejects unsupported PSD encodings before the reader can silently change colors', async () => {
  for (const file of [psd({ depth: 16 }), psd({ mode: 4 }), psd({ composite: [0, 2] })]) {
    await expect(openFile(file, createEditor())).rejects.toMatchObject({
      code: 'unsupported', message: expect.stringContaining('PNG'),
    });
  }
});
