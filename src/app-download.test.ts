import { build, type UserConfig } from 'vite';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import phone from '../phone.config';
import config, { siteConfig } from '../vite.config';
import { SITE_URL } from './site/pages';

vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 }); // each test builds the site, one twice: over 20 s on a busy computer

const iPhone = 'https://apps.apple.com/app/id0';
const googlePlay = 'https://play.google.com/store/apps/details?id=example';
const address = SITE_URL + '/app/';
const settings = (mode: string) => config({ mode, command: 'build' });

async function built(site: UserConfig) {
  const result = await build({ ...site, configFile: false, configLoader: 'runner', logLevel: 'silent', build: { ...site.build, write: false } });
  if (!('output' in result)) throw new Error('Expected one site');
  const files = new Map<string, string>();
  for (const file of result.output) {
    if (file.type === 'chunk') files.set(file.fileName, file.code);
    else if (typeof file.source === 'string') files.set(file.fileName, file.source);
  }
  return { files, page: files.get('app/index.html'), start: files.get('index.html'), sitemap: files.get('sitemap.xml') };
}

let both: Awaited<ReturnType<typeof built>>;
beforeAll(async () => { both = await built(settings('development')); });
afterEach(() => vi.unstubAllEnvs());

function noDownload(site: typeof both) {
  expect(both.page).toContain('Download on the App Store');
  expect(both.page).toContain('Get it on Google Play');
  expect(both.start).toContain('href="/app/"');
  expect(both.sitemap).toContain(address);
  expect(site.page).toBeUndefined();
  for (const [name, text] of site.files) expect(text, name).not.toMatch(/\/app\/|Get the app|App Store|Google Play|apps\.apple\.com|play\.google\.com/);
}

it('leaves the page, links and sitemap entry out until a store has an address', async () => {
  noDownload(await built(siteConfig('production', {})));
});

it.each([
  ['iPhone and iPad', { iPhone }, 'iPhone or iPad', iPhone, 'Download on the App Store', 'Android', 'Google Play'],
  ['Android', { googlePlay }, 'Android phone', googlePlay, 'Get it on Google Play', 'iPhone and iPad', 'App Store'],
] as const)('offers only the published store for %s', async (phones, app, device, href, label, missing, absent) => {
  const site = await built(siteConfig('production', app));
  expect(both.page).toContain(absent);
  expect(site.page).not.toContain(absent);
  expect(site.page?.match(/<section/g)).toHaveLength(1);
  expect(site.page).toContain(`<title>hubnx Photo on your phone — ${phones}</title>`);
  expect(site.page).toContain(`name="description" content="Cut out, upscale, crop and resize on ${phones}.`);
  expect(site.page).toContain(`<h2>${phones}</h2>`);
  expect(site.page).toContain(`href="${href}" target="_blank" rel="noopener">${label}`);
  expect(site.page).toContain(`There is no app for ${missing} yet.`);
  expect(site.page).toContain(`on your ${device}.`);
  expect(site.start).toContain(`Get the app for your ${device}: it works without internet`);
  expect(site.start?.includes('href="/app/" data-android hidden>')).toBe(phones === 'Android');
  expect(site.files.get('about/index.html')).toContain('href="/app/">App</a>');
  expect(site.sitemap).toContain(address);
});

it('shows both examples in development and keeps the download page out of the first visit', () => {
  expect(both.page).toContain(`rel="canonical" href="${address}"`);
  expect(both.page).toContain('hubnx Photo on your phone — iPhone, iPad and Android</title>');
  expect(both.page).toContain('name="description" content="Cut out, upscale, crop and resize on iPhone, iPad and Android.');
  expect(both.page).toContain(`href="${iPhone}"`);
  expect(both.page).toContain(`href="${googlePlay}"`);
  expect(both.page).toContain('For iOS or iPadOS 26 and later.');
  expect(phone.oldest.android).toBe(26); // Android 8
  expect(both.page).toContain('For Android 8 and later.');
  expect(both.page).not.toContain('There is no app');
  expect(both.start).toContain('href="/app/" hidden>Get the app: it works without internet');
  expect(both.page).toContain('href="/app/" aria-current="page">App</a>');
  expect(both.files.get('sw.js')).toContain('/about/index.html');
  expect(both.files.get('sw.js')).not.toMatch(/\/app\/|assets\/app-|modulepreload-polyfill/);
});

it('builds the app in its own folder without store pages, links or words even in development', async () => {
  expect(settings('production').build?.outDir).toBe('dist');
  expect(settings('development').build?.outDir).toBe('local/dist-local');
  expect(phone.web.folder).toBe('local/app-web');
  expect(phone.web.command).toBe(`PHOTO_APP=on pnpm build && node packages/picture-models/src/bundle.ts ${phone.web.folder}`);
  vi.stubEnv('PHOTO_APP', 'on');
  for (const mode of ['production', 'development']) {
    const site = siteConfig(mode, { iPhone, googlePlay });
    expect(site.build?.outDir).toBe(phone.web.folder);
    noDownload(await built(site));
  }
});
