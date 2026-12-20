import { configDefaults, defineConfig } from 'vitest/config';

// Separate from vite.config.ts because vite.config.ts imports TypeScript from @hubnx/web-parts
// (which requires `vite --configLoader runner`, a flag Vitest does not support).
export default defineConfig({
  // The watchdog first: a test worker whose vitest died ends itself instead of holding the computer (tests/helpers).
  // local/ holds review checkouts and outputs, never this repo's tests.
  // 20 s per test: tests run at background priority, and 5 s fails when the Mac is busy (meet, 12-20).
  // Six workers: one per core (31) starves them at high load (design, 12-20).
  test: {
    setupFiles: ['./tests/helpers/orphan-watchdog.ts'],
    exclude: [...configDefaults.exclude, 'local/**'],
    testTimeout: 20_000,
    // Before and after steps keep vitest's 10 s otherwise (agent, 12-20).
    hookTimeout: 20_000,
    maxWorkers: 6,
  },
});
