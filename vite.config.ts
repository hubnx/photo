import { configDefaults, defineConfig } from 'vitest/config';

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
  // The watchdog first: a test worker whose vitest died ends itself instead of holding the computer (tests/helpers).
  // local/ holds review checkouts and outputs, never this repo's tests.
  // 20 s per test: tests run at background priority, and 5 s fails when the Mac is busy (meet, 12-20).
  test: { setupFiles: ['./tests/helpers/orphan-watchdog.ts'], exclude: [...configDefaults.exclude, 'local/**'], testTimeout: 20_000 },
});
