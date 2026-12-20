// Backend preference and localStorage memory: WebGPU first; once a computer fails or produces a blank mask on
// WebGPU, switch it to WASM and remember that choice in localStorage under 'picture-models:backend'.

export type Backend = 'webgpu' | 'wasm';

export const BACKEND_STORAGE_KEY = 'picture-models:backend';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface BackendSelectionOptions {
  storage?: StorageLike | null;
  hasWebGpu?: boolean;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function defaultHasWebGpu(): boolean {
  try {
    return typeof globalThis.navigator !== 'undefined' && 'gpu' in globalThis.navigator && Boolean(globalThis.navigator.gpu);
  } catch {
    return false;
  }
}

/** Reads the preferred backend for this computer: 'wasm' if previously failed or WebGPU is absent, else 'webgpu'. */
export function readPreferredBackend(options: BackendSelectionOptions = {}): Backend {
  const storage = options.storage === undefined ? defaultStorage() : options.storage;
  const hasWebGpu = options.hasWebGpu === undefined ? defaultHasWebGpu() : options.hasWebGpu;

  if (storage) {
    try {
      const remembered = storage.getItem(BACKEND_STORAGE_KEY);
      if (remembered === 'wasm') return 'wasm';
      if (remembered === 'webgpu') return hasWebGpu ? 'webgpu' : 'wasm';
    } catch {
      // Storage blocked (e.g. restricted iframe); fall back to feature detection.
    }
  }

  return hasWebGpu ? 'webgpu' : 'wasm';
}

/** Remembers that this computer should use WASM so later runs skip the broken WebGPU attempt. */
export function rememberWasmFallback(storage?: StorageLike | null): void {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target) return;
  try {
    target.setItem(BACKEND_STORAGE_KEY, 'wasm');
  } catch {
    // Fallback still applies in memory for the current session.
  }
}

/** Clears the remembered backend choice (mainly for tests or troubleshooting). */
export function clearBackendMemory(storage?: StorageLike | null): void {
  const target = storage === undefined ? defaultStorage() : storage;
  if (!target?.removeItem) return;
  try {
    target.removeItem(BACKEND_STORAGE_KEY);
  } catch {
    // Ignore restricted storage.
  }
}
