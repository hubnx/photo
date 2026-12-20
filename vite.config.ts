import { defineConfig } from 'vite';

// Cross-origin isolation lets WASM use threads, 2.5–3.5× faster (docs/gate0.md, item 4).
// COEP is require-corp, never credentialless: Safari supports only require-corp.
// Hosting sends the same two headers; every file the page loads must be same-origin or send CORP.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
});
