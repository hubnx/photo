import { configDefaults, defineConfig } from 'vitest/config';

// Separate from vite.config.ts because vite.config.ts imports TypeScript from @hubnx/web-parts
// (which requires `vite --configLoader runner`, a flag Vitest does not support).
export default defineConfig({
  // The watchdog first: a test worker whose vitest died ends itself instead of holding the computer (tests/helpers).
  // local/ is ignored by git and holds none of this repo's tests.
  // 20 s per test: vitest's own 5 s fails on a busy computer.
  // Six workers: one per core starves them all when the computer is busy.
  test: {
    setupFiles: ['./tests/helpers/orphan-watchdog.ts'],
    exclude: [...configDefaults.exclude, 'local/**'],
    testTimeout: 20_000,
    // Before and after steps keep vitest's own 10 s otherwise.
    hookTimeout: 20_000,
    maxWorkers: 6,
  },
});
