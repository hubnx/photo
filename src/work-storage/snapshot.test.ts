import { unzipSync, Zip, ZipPassThrough, zipSync, type Zippable } from 'fflate';
import { expect, it, vi } from 'vitest';
import { packWork, unpackWork } from './snapshot';

const encoder = new TextEncoder();
const manifest = { version: 1, name: 'picture.png', width: 1, height: 1, steps: [] };
const rgba = new Uint8Array([11, 22, 33, 255]);
const pixels = { width: 1, height: 1, data: new Uint8ClampedArray(rgba) };
const work = { name: manifest.name, pixels, steps: [] };
const files = { 'work.json': encoder.encode(JSON.stringify(manifest)), 'pixels.rgba': rgba };

function archive(entries: Zippable) {
  return new Blob([zipSync(entries, { level: 0 })]);
}

it('stores only the two pixels in the array view, including RGB under zero alpha', async () => {
  const bytes = [12, 34, 56, 0, 78, 90, 123, 127];
  const data = new Uint8ClampedArray([254, ...bytes, 253]).subarray(1, 9);
  const name = '../旅行/été.png';
  const steps = ['回転 ↻', 'Lumière +5', '回転 ↻'];
  const picture = { name, pixels: { width: 2, height: 1, data }, steps };
  const blob = packWork(picture);

  const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()), {
    filter({ compression }) {
      expect(compression).toBe(0);
      return true;
    },
  });
  expect(Object.keys(entries).sort()).toEqual(['pixels.rgba', 'work.json']);
  expect(entries['pixels.rgba']).toEqual(new Uint8Array(bytes));
  expect(JSON.parse(new TextDecoder().decode(entries['work.json']))).toEqual({
    version: 1, name, width: 2, height: 1, steps,
  });

  const reopened = await unpackWork(blob);
  expect(reopened).toEqual(picture);
  expect(reopened.pixels.data).toBeInstanceOf(Uint8ClampedArray);
  expect(reopened.pixels.data.buffer).not.toBe(data.buffer);
});

it('reopens a picture without any steps', async () => {
  await expect(unpackWork(packWork(work))).resolves.toEqual(work);
});

it('keeps parser errors from disclosing private contents', async () => {
  const malformed = encoder.encode('{"name": private-picture}');
  await expect(unpackWork(archive({ ...files, 'work.json': malformed })))
    .rejects.toThrow(/^Invalid work snapshot\.$/);
  await expect(unpackWork(new Blob(['broken zip']))).rejects.toThrow(/snapshot/);
});

it('rejects invalid UTF-8 instead of silently changing a name', async () => {
  const json = files['work.json'].slice();
  json[json.indexOf('p'.charCodeAt(0))] = 0xff;
  await expect(unpackWork(archive({ ...files, 'work.json': json }))).rejects.toThrow(/snapshot/);
});

it.each([
  { version: 2 }, { name: 42 }, { steps: 'Rotate' }, { steps: ['Rotate', 1] }, { width: '1' },
])('rejects invalid manifest fields %j', async fields => {
  const json = encoder.encode(JSON.stringify({ ...manifest, ...fields }));
  await expect(unpackWork(archive({ ...files, 'work.json': json }))).rejects.toThrow(/snapshot/);
});

it.each([
  [0, 1, 0], [-1, -1, 4], [0.5, 2, 4], [2, 0.5, 4], [1, 1, 3], [1, 1, 5], [50_000_001, 1, 4],
])('checks dimensions %s × %s and %i RGBA bytes both ways', async (width, height, length) => {
  const data = new Uint8ClampedArray(length);
  expect(() => packWork({ ...work, pixels: { width, height, data } })).toThrow(/snapshot/);
  const json = encoder.encode(JSON.stringify({ ...manifest, width, height }));
  await expect(unpackWork(archive({ 'work.json': json, 'pixels.rgba': new Uint8Array(length) })))
    .rejects.toThrow(/snapshot/);
});

it('requires both fixed entries and rejects extra paths or compression', async () => {
  await expect(unpackWork(archive({ 'pixels.rgba': rgba }))).rejects.toThrow(/snapshot/);
  await expect(unpackWork(archive({ 'work.json': files['work.json'] }))).rejects.toThrow(/snapshot/);
  await expect(unpackWork(archive({ ...files, '../extra': rgba }))).rejects.toThrow(/^Invalid work snapshot entry\.$/);
  const compressed = archive({ ...files, 'pixels.rgba': [rgba, { level: 6 }] });
  await expect(unpackWork(compressed)).rejects.toThrow(/snapshot entry/);
});

it('rejects duplicate entries before one can replace another', async () => {
  const chunks: BlobPart[] = [];
  const zip = new Zip((error, chunk) => {
    if (error) throw error;
    chunks.push(chunk);
  });
  for (const name of ['work.json', 'pixels.rgba', 'pixels.rgba'] as const) {
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(files[name], true);
  }
  zip.end();
  await expect(unpackWork(new Blob(chunks))).rejects.toThrow(/snapshot entry/);
});

it('limits the manifest to 64 KiB of UTF-8 both ways', async () => {
  const overhead = encoder.encode(JSON.stringify({ ...manifest, name: '' })).length;
  const name = 'é' + 'a'.repeat(64 * 1024 - overhead - 2);
  await expect(unpackWork(packWork({ ...work, name }))).resolves.toEqual({ ...work, name });
  const tooLong = name + 'a';
  expect(() => packWork({ ...work, name: tooLong })).toThrow(/snapshot/);
  const json = encoder.encode(JSON.stringify({ ...manifest, name: tooLong }));
  await expect(unpackWork(archive({ ...files, 'work.json': json }))).rejects.toThrow(/snapshot entry/);
});

it('rejects an oversized blob before reading any bytes', async () => {
  const blob = new Blob();
  vi.spyOn(blob, 'size', 'get').mockReturnValue(201_000_001);
  const read = vi.spyOn(blob, 'arrayBuffer');
  await expect(unpackWork(blob)).rejects.toThrow(/too large/);
  expect(read).not.toHaveBeenCalled();
});
