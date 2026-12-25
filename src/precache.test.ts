import { expect, it } from 'vitest';
import { buildPrecache, offline } from '../precache';

it('excludes WASM from install but includes its bytes in the cache version', () => {
  const runtime = 'assets/runtime.wasm';
  const build = buildPrecache({ [runtime]: new Uint8Array([1]) });
  expect(build.paths).toEqual([]);
  expect(build.lazy).toEqual(['/' + runtime]);
  expect(buildPrecache({ [runtime]: new Uint8Array([2]) }).version).not.toBe(build.version);
});

it("leaves the phone app's own scripts to the phone app", () => {
  const chunk = (fileName: string, facadeModuleId: string) => ({ type: 'chunk', fileName, facadeModuleId, code: '' });
  const asset = (fileName: string) => ({ type: 'asset', fileName, source: '' });
  const sw = chunk('sw.js', '/photo/src/sw.ts');
  const bundle = Object.fromEntries([
    sw,
    chunk('assets/main.js', '/photo/index.html'),
    chunk('assets/phone.js', '/photo/node_modules/.pnpm/a/node_modules/@hubnx/phone/phone.ts'),
    chunk('assets/in-app.js', '/photo/node_modules/.pnpm/a/node_modules/@hubnx/phone/in-app.ts'),
    asset('assets/worker-phone-abc.js'),
    asset('assets/worker-wasm-abc.js'),
  ].map((file) => [file.fileName, file]));
  const { handler } = offline.generateBundle as { handler(this: object, options: object, bundle: object): void };
  handler.call({}, {}, bundle);
  const list = sw.code;
  expect(list).toContain('"/assets/main.js"');
  expect(list).toContain('"/assets/worker-wasm-abc.js"');
  expect(list).not.toMatch(/phone\.js|in-app|worker-phone/);
});
