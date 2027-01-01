import { build, type UserConfig } from 'vite';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { imageSize } from 'image-size';
import { escapeHtml } from '@hubnx/web-parts/html';
import { platformSizes } from '@hubnx/web-parts/platform-sizes';
import { buildPrecache } from '../precache';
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
  const pictures = new Map<string, Uint8Array>();
  for (const file of result.output) {
    if (file.type === 'chunk') files.set(file.fileName, file.code);
    else if (typeof file.source === 'string') files.set(file.fileName, file.source);
    else if (/\.(jpg|webp)$/.test(file.fileName)) pictures.set(file.fileName, file.source);
  }
  const names = result.output.map(file => file.fileName);
  return { files, pictures, names, page: files.get('app/index.html'), start: files.get('index.html'), sitemap: files.get('sitemap.xml') };
}

let both: Awaited<ReturnType<typeof built>>;
beforeAll(async () => { both = await built(settings('development')); });
afterEach(() => vi.unstubAllEnvs());

const jobs = ['remove-background', 'upscale-image', 'resize-for-social-media'];
const share = SITE_URL + '/share.jpg';
const descriptionOf = (html: string) => html.match(/name="description" content="([^"]+)"/)?.[1];

it('gives every searchable page one heading, its sitemap address and a share card with its own words', () => {
  const locations = Array.from(both.sitemap!.matchAll(/<loc>(.*?)<\/loc>/g), match => match[1]);
  const pages = [...both.files.keys()].filter(name => name.endsWith('index.html'));
  expect(locations.slice(0, 4)).toEqual([SITE_URL + '/', ...jobs.map(job => `${SITE_URL}/${job}/`)]);
  expect(locations).toHaveLength(pages.length);
  for (const name of pages) {
    const url = SITE_URL + '/' + name.replace(/index\.html$/, '');
    expect(locations).toContain(url);
    const html = both.files.get(name)!;
    const head = html.split('</head>')[0]!;
    expect(Buffer.from(html).subarray(0, 1024).toString()).toContain('<meta charset="utf-8"');
    expect(html.match(/<h1\b/g), name).toHaveLength(1);
    expect(head.match(/rel="canonical"/g)).toHaveLength(1);
    expect(head).toContain(`rel="canonical" href="${url}"`);
    expect(head.match(/name="description"/g)).toHaveLength(1);
    const description = descriptionOf(head)!;
    expect(description.length).toBeLessThan(160);
    const properties = {
      type: 'website', site_name: 'hubnx Photo', title: head.match(/<title>(.+)<\/title>/)![1],
      description: escapeHtml(description), url, image: share, 'image:width': '1200', 'image:height': '630',
      'image:alt': 'hubnx Photo with a dog cut out of its photo',
    };
    for (const [property, value] of Object.entries(properties)) {
      expect(head, name).toContain(`property="og:${property}" content="${value}"`);
    }
    expect(head).toContain('name="twitter:card" content="summary_large_image"');
  }
  expect(both.files.get('404.html')).not.toMatch(/canonical|og:|twitter:card|ld\+json/);
});

it('describes only the editor as a free web application, without a rating or review', () => {
  const [head] = both.start!.split('</head>');
  const scripts = [...head!.matchAll(/<script type="application\/ld\+json">(.+?)<\/script>/gs)];
  expect(scripts).toHaveLength(1);
  expect(JSON.parse(scripts[0]![1]!)).toEqual({
    '@context': 'https://schema.org', '@type': 'WebApplication', name: 'hubnx Photo',
    description: descriptionOf(head!), url: SITE_URL + '/', image: share,
    applicationCategory: 'MultimediaApplication', operatingSystem: 'Web browser, iOS, iPadOS, Android',
    isAccessibleForFree: true, offers: { '@type': 'Offer', price: 0, priceCurrency: 'USD' },
    publisher: { '@type': 'Organization', name: 'Hub Nexus', url: 'https://www.hubnx.com' },
  });
  for (const [name, html] of both.files) {
    if (name.endsWith('/index.html')) expect(html).not.toContain('application/ld+json');
  }
});

const missingHead = ['title', 'description'].flatMap(field =>
  ['absent', 'commented out', 'in the body'].map(place => ({ field, place })));
it.each(missingHead)('stops the build with the page path when its $field is $place', async ({ field, place }) => {
  const site = settings('production');
  const remove = field === 'title' ? /<title>.*<\/title>/ : /<meta name="description"[^>]*>/;
  site.plugins!.unshift({
    name: 'missing-head',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        if (ctx.path !== '/about/index.html') return html;
        const tag = html.match(remove)![0];
        if (place === 'in the body') return html.replace(tag, '').replace('</body>', tag + '</body>');
        return html.replace(tag, place === 'absent' ? '' : '<!--\n$&\n-->');
      },
    },
  });
  await expect(built(site).then(() => undefined)).rejects.toThrow('photo.page_without_head: /about/');
});

it('keeps the editor on the first screen and the words below it', () => {
  expect(both.start).toMatch(/<div id="app">.*<\/div>\s*<section class="start-words" /);
  expect(both.start).not.toContain('<main');
  const styles = [...both.start!.matchAll(/href="\/([^"]+\.css)"/g)].map(match => both.files.get(match[1]!));
  expect(styles.join('')).toMatch(/#app\s*\{[^}]*min-height:\s*100dvh/);
  expect(styles.join('')).not.toMatch(/(?:^|[{},])\s*(?:html|:root|body)\s*\{[^}]*(?:overflow(?:-y)?:\s*(?:hidden|clip)|position:\s*fixed)/);
  expect(styles.join('')).not.toMatch(/(?:html|:root|body|#app|\.shell|\.shell-stage|\.shell-start)\s*\{[^}]*touch-action:\s*(?:none|pan-x)/);
});

it('warns about centered crops before the download step', () => {
  const html = both.files.get('resize-for-social-media/index.html')!;
  expect(html).toMatch(/Keep the subject in frame.*wait.*centered.*\s*<li>Press <em>Download all/);
});

it('shows the active size count and every size and source in the order of the tool', () => {
  const active = platformSizes.filter(size => !size.retired);
  expect(both.start).toContain(`one photo in ${active.length} sizes`);
  const html = both.files.get('resize-for-social-media/index.html')!;
  expect(html).toContain('<thead><tr><th>Platform and place</th><th>Pixels and source</th></tr></thead>');
  const rows = [...html.matchAll(/<tr>(.*?)<\/tr>/gs)].map(match => match[1]!).filter(row => row.includes('<td>'));
  expect(rows).toHaveLength(active.length);
  const platforms = [...new Set(active.map(size => size.platform))];
  const ordered = platforms.flatMap(platform => active.filter(size => size.platform === platform));
  ordered.forEach(({ platform, name, width, height, source }, index) => {
    const row = rows[index]!;
    expect(row.toLowerCase()).toContain(platform);
    expect(row).toContain(name);
    expect(row).toContain(`${width} × ${height}`);
    expect(row).toContain(`href="${source.url}"`);
    expect(row).toContain(`>${new URL(source.url).hostname}<`);
    const day = row.match(/, read ([A-Z][a-z]+ \d+, \d{4})/)![1]!;
    expect(new Date(`${day} UTC`).toISOString().slice(0, 10)).toBe(source.checked);
    expect(row.includes(", not the platform's own page")).toBe(!source.official);
  });
});

it('drops a retired size from both the count and the table', async ({ onTestFinished }) => {
  const active = platformSizes.filter(size => !size.retired);
  const first = active[0]!;
  expect(both.start).toContain(`one photo in ${active.length} sizes`);
  first.retired = '2026-12-20';
  onTestFinished(() => { delete first.retired; });
  const site = await built(settings('production'));
  expect(site.start).toContain(`one photo in ${active.length - 1} sizes`);
  expect(site.files.get('resize-for-social-media/index.html')!.match(/<th scope="row">/g)).toHaveLength(active.length - 1);
});

it('links the three jobs to each other and their tools and leaves their pages and pictures out of the first visit', () => {
  const files = Object.fromEntries(both.names.map(name => [name, '']));
  const { paths } = buildPrecache(files);
  expect(paths).toContain('/about/index.html');
  expect(imageSize(both.pictures.get('share.jpg')!)).toMatchObject({ width: 1200, height: 630 });
  expect(paths).not.toContain('/share.jpg');
  expect(both.files.get('sw.js')).not.toContain('/share.jpg');
  jobs.forEach((job, index) => {
    const name = job + '/index.html';
    const html = both.files.get(name)!;
    expect(both.start).toContain(`href="/${job}/"`);
    expect(html).toContain(`href="/?tool=${['remove-background', 'upscale', 'resize-for-social'][index]}"`);
    for (const other of jobs) if (other !== job) expect(html).toContain(`href="/${other}/"`);
    const src = html.match(/<img src="\/([^"]+)"/)![1]!;
    const { width, height } = imageSize(both.pictures.get(src)!);
    expect(html).toContain(`width="${width}" height="${height}"`);
    expect(html).toMatch(/<img [^>]*alt="[^"]+"/);
    const css = html.match(/href="(\/assets\/job-[^"]+\.css)"/)![1]!;
    expect(paths).not.toContain(css);
    expect(paths).not.toContain('/' + name);
    expect(paths).not.toContain('/' + src);
    expect(both.files.get('sw.js')).not.toContain('/' + src);
  });
});

function noDownload(site: typeof both) {
  expect(both.page).toContain('Download on the App Store');
  expect(both.page).toContain('Get it on Google Play');
  expect(both.start).toContain('href="/app/"');
  expect(both.sitemap).toContain(address);
  expect(site.page).toBeUndefined();
  for (const [name, text] of site.files) expect(text, name).not.toMatch(/\/app\/|Get the app|App Store|Google Play|apps\.apple\.com|play\.google\.com/);
}

it('leaves the page, links and sitemap entry out until a store has an address', async () => {
  const site = await built(siteConfig('production', {}));
  noDownload(site);
  expect(site.start).toContain('<section class="start-words" ');
  expect(site.sitemap).toContain('/upscale-image/');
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
    const phoneBuild = await built(site);
    noDownload(phoneBuild);
    expect(both.pictures.size).toBe(4);
    expect(phoneBuild.pictures.size).toBe(0);
    expect(both.start).toContain('<section class="start-words" ');
    for (const job of jobs) {
      expect(both.files.has(job + '/index.html')).toBe(true);
      expect(phoneBuild.files.has(job + '/index.html')).toBe(false);
      expect(phoneBuild.sitemap).not.toContain(`/${job}/`);
    }
    for (const [name, text] of phoneBuild.files) {
      expect(text, name).not.toMatch(/start-words|No account, no watermark|property="og:|rel="canonical"|twitter:card|application\/ld\+json/);
    }
  }
});
