import { hash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { bundleModels } from './bundle';
import { JOB_MODELS } from './models';

function fixture() {
  const store = mkdtempSync('phone-models-');
  onTestFinished(() => rmSync(store, { recursive: true }));
  const site = `${store}/site`;
  const files = JOB_MODELS.upscale.files.map(file => ({
    ...file, expectedBytes: 3, sha256: hash('sha256', file.role === 'model' ? 'net' : 'raw'),
  }));
  const models = [{ ...JOB_MODELS.upscale, files }];
  const run = (fetchImpl: typeof fetch) => bundleModels(site, { store, models, fetchImpl });
  return { run, site, store, kept: `${store}/${files[0]!.sha256}`, missing: `${store}/${files[1]!.sha256}` };
}

it('copies verified kept files and saves missing ones from the site', async () => {
  const { run, site, kept, missing } = fixture();
  writeFileSync(kept, 'net');
  const fetch = vi.fn(async () => new Response('raw'));
  await run(fetch);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(`https://photo.hubnx.com${JOB_MODELS.upscale.files[1]!.url}`);
  expect(readFileSync(missing, 'utf8')).toBe('raw');
  expect(readFileSync(`${site}/models/upscale/model.onnx`, 'utf8')).toBe('net');
  expect(readFileSync(`${site}/models/upscale/model.data`, 'utf8')).toBe('raw');
});

it.each([['bad', 200, 'SHA-256'], ['x', 200, 'bytes'], ['', 404, '404']] as const)(
  'leaves no files after a bad download (%s, %i)', async (body, status, reason) => {
    const { run, store } = fixture();
    const download = run(async url => String(url).endsWith('model.onnx')
      ? new Response('net') : new Response(body, { status }));
    await expect(download).rejects.toThrow(new RegExp(`model.data.*${reason}`));
    expect(readdirSync(store)).toEqual([]);
  },
);

it('rejects a corrupt kept file without replacing or copying it', async () => {
  const { run, store, kept } = fixture();
  writeFileSync(kept, 'bad');
  await expect(run(vi.fn())).rejects.toThrow(/model.onnx.*SHA-256/);
  expect(readdirSync(store)).toHaveLength(1);
  expect(readFileSync(kept, 'utf8')).toBe('bad');
});
