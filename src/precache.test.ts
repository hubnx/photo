import { expect, it } from 'vitest';
import { buildPrecache } from '../precache';

it('excludes WASM from install but includes its bytes in the cache version', () => {
  const runtime = 'assets/runtime.wasm';
  const build = buildPrecache({ [runtime]: new Uint8Array([1]) });
  expect(build.paths).toEqual([]);
  expect(build.lazy).toEqual(['/' + runtime]);
  expect(buildPrecache({ [runtime]: new Uint8Array([2]) }).version).not.toBe(build.version);
});
