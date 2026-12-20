import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { licensesPage } from '@hubnx/web-parts/licenses';
import { modelLicences } from '@hubnx/picture-models';
import { isolation } from './src/isolation.ts';
import { offline } from './precache.ts';
import { AT_SOURCE_NOTICES, buildInputs, modelExtras, SITE_URL, sitePagesPlugin } from './src/site/pages.ts';

const rootDir = fileURLToPath(new URL('.', import.meta.url));
const licenses = licensesPage({
  siteUrl: SITE_URL,
  extras: modelExtras(modelLicences()),
  atSource: AT_SOURCE_NOTICES,
});

export default defineConfig({
  plugins: [sitePagesPlugin(), licenses, offline],
  build: {
    rollupOptions: {
      input: buildInputs(rootDir),
    },
  },
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es', plugins: () => [licenses] },
});
