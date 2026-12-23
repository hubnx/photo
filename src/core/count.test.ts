import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { count } from './count';

const request = vi.fn<(address: string, options: RequestInit) => Promise<Response>>(async () => new Response());
const names = () => request.mock.calls.map(([address]) => address);

beforeEach(() => {
  vi.stubEnv('PROD', true);
  vi.stubGlobal('fetch', request);
  vi.stubGlobal('navigator', { webdriver: false });
  count('open');
  request.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it('counts a job once for each opened picture', () => {
  count('upscale');
  count('upscale');
  count('resize');
  count('open');
  count('upscale');
  expect(names()).toEqual(['/count.txt?upscale', '/count.txt?resize', '/count.txt?open', '/count.txt?upscale']);
});

it('sends the name alone: no cookie, no page, no body', () => {
  count('upscale');
  expect(request.mock.calls[0]![1]).toEqual({
    method: 'HEAD', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
  });
});

it.each([
  // Plain functions: vi.fn would mark the rejection as handled.
  ['refused', () => Promise.reject(new TypeError('Failed to fetch'))],
  ['blocked by a script that throws', () => { throw new Error('blocked'); }],
])('never fails the job when the request is %s', async (_how, fetch) => {
  const unhandled = vi.fn();
  process.on('unhandledRejection', unhandled);
  vi.stubGlobal('fetch', fetch);
  count('upscale');
  await new Promise(resolve => setTimeout(resolve, 0));
  process.off('unhandledRejection', unhandled);
  expect(unhandled).not.toHaveBeenCalled();
});

it('sends nothing in development or for our own checks', () => {
  vi.stubGlobal('navigator', { webdriver: true });
  count('upscale');
  vi.stubGlobal('navigator', { webdriver: false });
  vi.stubEnv('PROD', false);
  count('resize');
  expect(request).not.toHaveBeenCalled();
});

it.each(['ios', 'android', undefined, 'desktop', null])('reads data-phone once and contacts the server only on the site (%s)', async value => {
  vi.resetModules();
  const dataset = { phone: value };
  if (value !== null) vi.stubGlobal('document', { documentElement: { dataset } });
  const register = vi.fn(async () => {});
  vi.stubGlobal('navigator', { serviceWorker: { register } });
  const page = await import('./phone');
  dataset.phone = 'changed';
  const expected = value === 'ios' || value === 'android' ? value : null;
  expect(page.phone).toBe(expected);
  await import('../register-sw');
  (await import('./count')).count('open');
  expect([register.mock.calls.length, request.mock.calls.length]).toEqual(expected ? [0, 0] : [1, 1]);
});
