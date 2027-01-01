import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { openOutboundLinksInNewTab } from '@hubnx/web-parts/external-links';
import { escapeHtml } from '@hubnx/web-parts/html';
import type { ExtraNotice, NoticesAtSource } from '@hubnx/web-parts/licenses';
import { moreFromHubNexus } from '@hubnx/web-parts/more-from-hub-nexus';
import type { PlatformSize } from '@hubnx/web-parts/platform-sizes';
import type { ModelLicence } from '@hubnx/picture-models';
import type { DownloadPage } from '../app-download.ts';
import { activeSizes, platformNames } from '../tools/resize-for-social/sizes.ts';
import { pageTags, SHARE_PICTURE, SITE_URL } from './head.ts';

export { SITE_URL };
export const CONTACT_EMAIL = 'photo@hubnx.com';

export const JOB_PAGES = ['remove-background', 'upscale-image', 'resize-for-social-media'].map(key =>
  ({ key, path: `/${key}/`, html: `${key}/index.html` }));

export const SITE_PAGES = [
  { key: 'about', path: '/about/', label: 'About', html: 'about/index.html' },
  { key: 'licenses', path: '/licenses/', label: 'Licenses', html: 'licenses/index.html' },
  { key: 'privacy', path: '/privacy/', label: 'Privacy', html: 'privacy/index.html' },
  { key: 'terms', path: '/terms/', label: 'Terms', html: 'terms/index.html' },
] as const;

type Edition = { app?: DownloadPage; inApp?: boolean };
const footerPages = (app: DownloadPage) => app ? [...SITE_PAGES, app] : SITE_PAGES;
const pagesFor = ({ app, inApp }: Edition) => inApp ? SITE_PAGES : [...JOB_PAGES, ...footerPages(app)];
const footerLinks = (app?: DownloadPage) => [
  ...footerPages(app).map(({ path, label }) => ({ href: path, label })),
  { href: `mailto:${CONTACT_EMAIL}`, label: CONTACT_EMAIL },
];
export const FOOTER_LINKS = footerLinks();

export function buildInputs(rootDir: string, edition: Edition): Record<string, string> {
  return Object.fromEntries([
    ['main', resolve(rootDir, 'index.html')],
    ['not-found', resolve(rootDir, '404.html')], // what the host answers with at an address without a page
    ...pagesFor(edition).map((page) => [page.key, resolve(rootDir, page.html)]),
  ]);
}

/** Every page's icons: the tab's, which Safari before 26 can't draw as SVG, and an iPhone's home screen's. */
export const ICON_LINKS = [
  { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/icon-192.png' },
  { rel: 'icon', type: 'image/svg+xml', sizes: 'any', href: '/favicon.svg' },
  { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
];

export function renderHeader(): string {
  return '<header class="site-header"><div class="site-wrap"><a class="site-brand" href="/">hubnx Photo</a></div></header>';
}

export function renderFooter(currentPath?: string, items = FOOTER_LINKS): string {
  const links = items.map(({ href, label }) =>
    `<a href="${href}"${currentPath && href === currentPath ? ' aria-current="page"' : ''}>${label}</a>`,
  ).join('');
  return `<footer class="site-footer"><div class="site-wrap"><nav aria-label="Site">${links}</nav></div></footer>`;
}

const sitemapPaths = (edition: Edition = {}) => ['/', ...pagesFor(edition).map((page) => page.path)];

export function buildSitemap(siteUrl = SITE_URL, paths: readonly string[] = sitemapPaths()): string {
  const urls = paths.map((path) => `  <url><loc>${new URL(path, siteUrl).href}</loc></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function modelExtras(licences: readonly ModelLicence[]): ExtraNotice[] {
  return licences.map(({ model, licence, source, text }) => ({ name: model, license: licence, source, text }));
}

// Worker-bundled packages whose npm tarballs omit a LICENSE file (verified in each package.json and repository).
const ONNXRUNTIME_MIT = [
  'MIT License (https://github.com/microsoft/onnxruntime/blob/main/LICENSE; package.json declares "MIT" and source headers state "Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT License.")',
  'Copyright (c) Microsoft Corporation.',
  'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:',
  'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
].join('\n\n');

const GUID_TYPESCRIPT_ISC = [
  'ISC License (package.json: "license": "ISC", "author": "nicolas", https://github.com/NicolasDeveloper/guid-typescript)',
  'Copyright (c) nicolas',
  'Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.',
  'THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
].join('\n\n');

export const AT_SOURCE_NOTICES: NoticesAtSource = {
  'onnxruntime-web': ONNXRUNTIME_MIT,
  'onnxruntime-common': ONNXRUNTIME_MIT,
  'guid-typescript': GUID_TYPESCRIPT_ISC,
};

const day = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' });

function sizesSection(sizes: readonly PlatformSize[]) {
  const groups = new Map<string, string>();
  for (const { platform, name, width, height, source } of sizes) {
    const link = `<a href="${escapeHtml(source.url)}">${new URL(source.url).hostname}</a>`;
    const row = `<tr><th scope="row">${platformNames[platform]} · ${escapeHtml(name)}</th><td>${width} × ${height}
      <p>${link}, read ${day.format(new Date(source.checked))}${source.official ? '' : ", not the platform's own page"}</p></td></tr>`;
    groups.set(platform, (groups.get(platform) ?? '') + row);
  }
  return `<table aria-labelledby="sizes"><thead><tr><th>Platform and place</th><th>Pixels and source</th></tr></thead>
    ${Array.from(groups.values(), rows => `<tbody>${rows}</tbody>`).join('')}</table>`;
}

export function sitePagesPlugin({ app, inApp }: Edition): Plugin {
  const sizes = activeSizes();
  const moreCards = moreFromHubNexus({ self: 'photo' });
  const links = footerLinks(app);
  const startLink = app ? `<a class="shell-start-app" href="${app.path}"${app.androidOnly ? ' data-android' : ''} hidden>${app.line}</a>` : '';
  return {
    name: 'photo-site-pages',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const current = ctx.path.replace(/index\.html$/, '');
        const filled = html
          .replace('<!--start-words-->', () => inApp ? '' : readFileSync(new URL('./start-words.html', import.meta.url), 'utf8')
            .replace('{count}', String(sizes.length))
            .replace('<!--app-sentence-->', app ? `There's an <a href="${app.path}">app for phones and tablets</a> too.` : ''))
          .replace('<!--sizes-->', () => sizesSection(sizes))
          .replace('<!--site-header-->', () => renderHeader())
          .replace('<!--site-footer-->', () => renderFooter(current, links))
          .replace('<!--app-link-->', () => startLink)
          .replaceAll('<!--app-phones-->', () => app?.phones ?? '')
          .replace('<!--app-device-->', () => app?.device ?? '')
          .replace('<!--app-downloads-->', () => app?.downloads ?? '')
          .replace('<!--more-from-hub-nexus-->', () => moreCards);
        const head = filled.replace(/<!--.*?-->/gs, '').match(/<head>(.*?)<\/head>/s)?.[1];
        const tags = inApp || current === '/404.html' ? [] : pageTags(current,
          head?.match(/<title>([^<]+)<\/title>/)?.[1]?.trim(),
          head?.match(/<meta name="description" content="([^"]+)"/)?.[1]?.trim());
        if (!inApp && current === '/') tags.push({ tag: 'link', attrs: { rel: 'stylesheet', href: '/src/site/start-words.css' } });
        for (const attrs of ICON_LINKS) tags.push({ tag: 'link', attrs });
        return {
          html: openOutboundLinksInNewTab(filled, SITE_URL),
          // Append after the charset declaration, which must stay in the first 1024 bytes.
          tags: tags.map(tag => ({ ...tag, injectTo: 'head' })),
        };
      },
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: buildSitemap(SITE_URL, sitemapPaths({ app, inApp })) });
      if (!inApp) this.emitFile({ type: 'asset', fileName: SHARE_PICTURE, source: readFileSync(new URL(`./pictures/${SHARE_PICTURE}`, import.meta.url)) });
    },
  };
}
