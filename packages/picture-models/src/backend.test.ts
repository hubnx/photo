import { describe, expect, it } from 'vitest';
import {
  BACKEND_STORAGE_KEY,
  clearBackendMemory,
  readPreferredBackend,
  rememberWasmFallback,
  type StorageLike,
} from './backend';

function memoryStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('backend preference and localStorage memory', () => {
  it('stores backend preference under picture-models:backend', () => {
    expect(BACKEND_STORAGE_KEY).toBe('picture-models:backend');
  });

  it('chooses webgpu first when WebGPU is present and no failure is remembered', () => {
    const storage = memoryStorage();
    expect(readPreferredBackend({ storage, hasWebGpu: true })).toBe('webgpu');
  });

  it('chooses wasm when WebGPU is unavailable', () => {
    const storage = memoryStorage();
    expect(readPreferredBackend({ storage, hasWebGpu: false })).toBe('wasm');
  });

  it('remembers wasm fallback and skips WebGPU on subsequent runs', () => {
    const storage = memoryStorage();
    rememberWasmFallback(storage);
    expect(storage.getItem('picture-models:backend')).toBe('wasm');
    expect(readPreferredBackend({ storage, hasWebGpu: true })).toBe('wasm');
  });

  it('restores WebGPU preference after clearing backend memory', () => {
    const storage = memoryStorage({ 'picture-models:backend': 'wasm' });
    clearBackendMemory(storage);
    expect(readPreferredBackend({ storage, hasWebGpu: true })).toBe('webgpu');
  });

  it('ignores unknown stored values and falls back to feature detection', () => {
    const storage = memoryStorage({ 'picture-models:backend': 'webgl' });
    expect(readPreferredBackend({ storage, hasWebGpu: true })).toBe('webgpu');
    expect(readPreferredBackend({ storage, hasWebGpu: false })).toBe('wasm');
  });

  it('handles throwing storage gracefully without crashing', () => {
    const blocked: StorageLike = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    };
    expect(readPreferredBackend({ storage: blocked, hasWebGpu: true })).toBe('webgpu');
    expect(() => rememberWasmFallback(blocked)).not.toThrow();
    expect(() => clearBackendMemory(blocked)).not.toThrow();
  });
});
