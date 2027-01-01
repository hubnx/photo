import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { modelLicences, type Job } from '@hubnx/picture-models';
import { modelSpecFor } from '../../packages/picture-models/src/models';
import viteConfig from '../../vite.config.ts';
import { buildSitemap, FOOTER_LINKS, ICON_LINKS, modelExtras, renderFooter, SITE_PAGES, SITE_URL } from './pages';

// Read from disk: under vitest a `?raw` CSS import is an empty string, which every check would pass.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const tokensCss = read('../styles/tokens.css');
const pageCss = read('./page.css');

it('keeps the size table headings available to screen readers on phones', () => {
  const css = read('./job.css');
  expect(css).toContain('thead');
  expect(css).not.toMatch(/thead\s*\{[^}]*display:\s*none/);
});

describe('sitemap writer', () => {
  it('lists the three jobs right after the editor, then all four site pages', () => {
    const xml = buildSitemap();
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
    const locs = Array.from(xml.matchAll(/<loc>(.*?)<\/loc>/g), (m) => m[1]);
    expect(locs).toEqual([
      `${SITE_URL}/`,
      `${SITE_URL}/remove-background/`,
      `${SITE_URL}/upscale-image/`,
      `${SITE_URL}/resize-for-social-media/`,
      `${SITE_URL}/about/`,
      `${SITE_URL}/licenses/`,
      `${SITE_URL}/privacy/`,
      `${SITE_URL}/terms/`,
    ]);
  });
});

it('gives a finger 44 px on every link of a page, also in running text', () => {
  const px = (name: string) => 16 * Number(new RegExp(`${name}: ([\\d.]+)rem`).exec(tokensCss)![1]);
  const [, padding] = /@media \(pointer: coarse\) \{ \.site-main p a, \.site-list a \{ padding-block: var\((--[\w-]+)\); \} \}/.exec(pageCss)!;
  // The text itself is at least as high as its font: 16 px on these pages.
  expect(px('--size-16') + 2 * px(padding!)).toBeGreaterThanOrEqual(44);
});

describe('footer links', () => {
  it('links all four site pages plus mailto:photo@hubnx.com', () => {
    expect(FOOTER_LINKS.map((link) => link.href)).toEqual([
      '/about/',
      '/licenses/',
      '/privacy/',
      '/terms/',
      'mailto:photo@hubnx.com',
    ]);
    const html = renderFooter('/privacy/');
    for (const link of FOOTER_LINKS) {
      expect(html).toContain(`href="${link.href}"`);
    }
    expect(html).toContain('href="/privacy/" aria-current="page"');
  });
});

it('names icons that are there, each PNG as large as it says', () => {
  const file = (path: string) => readFileSync(new URL(`../../public${path}`, import.meta.url));
  const { icons } = JSON.parse(file('/manifest.webmanifest').toString()) as { icons: { src: string; sizes: string }[] };
  // An iPhone's icon says no size in its link: 180 px is what every iPhone asks for.
  const links = ICON_LINKS.map(({ rel, href, sizes }) => ({ src: href, sizes: rel === 'apple-touch-icon' ? '180x180' : sizes }));
  for (const { src, sizes } of [...icons, ...links]) {
    if (sizes === 'any') expect(file(src).toString(), src).toMatch(/^<svg /);
    else expect(`${file(src).readUInt32BE(16)}x${file(src).readUInt32BE(20)}`, src).toBe(sizes);
  }
});

it('says on the privacy page where each model in use is downloaded from', () => {
  const privacy = read('../../privacy/index.html');
  const says = (job: Job) => [...new Set(modelSpecFor(job).files.map((file) => new URL(file.url, SITE_URL).host))].map((host) =>
    (host === new URL(SITE_URL).host ? 'comes from this website' : `comes from Hugging Face (${host})`));
  expect(says('remove-background')).toEqual(['comes from Hugging Face (huggingface.co)']);
  expect(privacy).toContain(`The model that finds the subject of a picture ${says('remove-background')[0]}`);
  expect(says('upscale')).toEqual(['comes from this website']);
  expect(privacy).toContain(`The model that upscales ${says('upscale')[0]}.`);
});

it('names no phone system and no store on the pages the phone app carries, which the stores refuse', () => {
  for (const { html } of SITE_PAGES) expect(read(`../../${html}`), html).not.toMatch(/Android|iPhone|iPad|\biOS\b|Google Play|App Store/);
});

it("says what TestFlight tells us on the website alone: the app's sheet leaves such a part out", () => {
  const about = read('../../privacy/index.html').split('\n').filter((line) => line.includes('TestFlight'));
  expect(about).toHaveLength(1);
  expect(about[0]).toMatch(/^\s*<p class="site-only">.*<\/p>$/);
});

it('promises WebP on the website alone, and only if the browser writes it: Safari does not', () => {
  expect(read('../../about/index.html')).toContain('<span class="site-only">, or as WebP if your browser supports it</span>');
  for (const html of ['index.html', '404.html', ...SITE_PAGES.map((page) => page.html)]) {
    expect(read(`../../${html}`).replace(/<(\w+) class="site-only">.*?<\/\1>/g, ''), html).not.toContain('WebP');
  }
});

it('leads from an address without a page back to the editor, and stays out of searches', () => {
  const html = read('../../404.html');
  expect(html).toContain('<a href="/">Open the photo editor</a>');
  expect(html).toContain('<meta name="robots" content="noindex" />');
  expect(buildSitemap()).not.toContain('404');
  // It is shown at any depth, and the site's content policy takes no style or script written into a page.
  expect(html).not.toMatch(/(href|src)="(?!\/)/);
  expect(html).not.toMatch(/<style|<script| style=/);
});

describe('Vite multi-page build inputs', () => {
  it('includes index.html, the not-found page and all four site pages in build.rollupOptions.input', () => {
    const input = viteConfig({ mode: 'production', command: 'build' }).build?.rollupOptions?.input as Record<string, string> | undefined;
    expect(input).toBeDefined();
    const values = Object.values(input ?? {});
    for (const file of ['index.html', '404.html', ...SITE_PAGES.map((p) => p.html)]) {
      const match = values.find((entry) => entry.replace(/\\/g, '/').endsWith(`/${file}`));
      expect(match, `missing input for ${file}`).toBeDefined();
      expect(existsSync(match!)).toBe(true);
    }
  });
});

describe('model licence extras and page.css token hygiene', () => {
  it('maps modelLicences() and handles an empty list', () => {
    expect(modelExtras([])).toEqual([]);
    const mapped = modelExtras(modelLicences());
    expect(mapped.length).toBe(modelLicences().length);
    for (const extra of mapped) {
      expect(extra.name).toBeTruthy();
      expect(extra.license).toBeTruthy();
      expect(extra.text).toBeTruthy();
    }
  });

  it('uses only tokens from tokens.css, no raw colors, and no pixel sizes beyond 1px', () => {
    const clean = pageCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const defined = new Set(Array.from(tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/gi), (m) => m[1]));
    const referenced = Array.from(clean.matchAll(/var\(\s*(--[a-z0-9-]+)/gi), (m) => m[1]);
    expect(referenced.filter((name) => !defined.has(name))).toEqual([]);
    expect(clean).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(clean).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab)\s*\(/i);
    const pixels = Array.from(clean.matchAll(/-?\d+(?:\.\d+)?px\b/gi), (m) => m[0]);
    expect(pixels.filter((value) => value !== '1px' && value !== '-1px')).toEqual([]);
  });
});
