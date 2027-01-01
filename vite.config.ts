import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';
import { licensesPage } from '@hubnx/web-parts/licenses';
import { modelLicences } from '@hubnx/picture-models';
import { isolation } from './src/isolation.ts';
import { offline } from './precache.ts';
import phone from './phone.config.ts';
import { appDownload, downloadPage, type AppDownload } from './src/app-download.ts';
import { AT_SOURCE_NOTICES, buildInputs, modelExtras, SITE_URL, sitePagesPlugin } from './src/site/pages.ts';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const licenses = licensesPage({
  siteUrl: SITE_URL,
  extras: modelExtras(modelLicences()),
  atSource: AT_SOURCE_NOTICES,
});

export function siteConfig(mode: string, published: AppDownload): UserConfig {
  const inApp = process.env.PHOTO_APP === 'on';
  const app = downloadPage({ mode, inApp }, published);
  return {
    define: { 'import.meta.env.PHOTO_APP': inApp },
    plugins: [sitePagesPlugin({ app, inApp }), licenses, offline],
    build: {
      outDir: inApp ? phone.web.folder : mode === 'development' ? 'local/dist-local' : 'dist',
      // A second scripted page would split Vite's polyfill into another request. Use native preload then.
      modulePreload: { polyfill: !app },
      rollupOptions: { input: buildInputs(rootDir, { app, inApp }) },
    },
    server: { headers: isolation },
    preview: { headers: isolation },
    worker: { format: 'es', plugins: () => [licenses] },
  };
}

export default defineConfig(({ mode }) => siteConfig(mode, appDownload));
