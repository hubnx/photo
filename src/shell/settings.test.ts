import { describe, expect, it, vi } from 'vitest';
import {
  applySettings,
  DEFAULT_SETTINGS,
  loadSettings,
  saveSettings,
  SIZE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  type AttributeTarget,
  type StorageLike,
} from './settings';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

function createAttributeTarget(): { target: AttributeTarget; attrs: Map<string, string> } {
  const attrs = new Map<string, string>();
  return {
    attrs,
    target: {
      setAttribute: (name, value) => {
        attrs.set(name, value);
      },
      removeAttribute: (name) => {
        attrs.delete(name);
      },
    },
  };
}

describe('settings storage', () => {
  it('returns defaults when storage is empty or unavailable', () => {
    expect(loadSettings(createMemoryStorage())).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('saves and reloads theme and interface size', () => {
    const storage = createMemoryStorage();
    saveSettings({ theme: 'dark', size: 'largest' }, storage);
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(storage.getItem(SIZE_STORAGE_KEY)).toBe('largest');
    expect(loadSettings(storage)).toEqual({ theme: 'dark', size: 'largest' });
  });

  it('ignores invalid stored values and falls back to defaults', () => {
    const storage = createMemoryStorage({
      [THEME_STORAGE_KEY]: 'sepia',
      [SIZE_STORAGE_KEY]: 'huge',
    });
    expect(loadSettings(storage)).toEqual(DEFAULT_SETTINGS);
  });

  it('survives throwing storage implementations and logs searchable warnings', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    try {
      expect(loadSettings(broken)).toEqual(DEFAULT_SETTINGS);
      expect(() => saveSettings({ theme: 'light', size: 'large' }, broken)).not.toThrow();
      expect(warn).toHaveBeenCalledWith('shell.settings_load_failed', expect.any(Error));
      expect(warn).toHaveBeenCalledWith('shell.settings_save_failed', expect.any(Error));
    } finally {
      warn.mockRestore();
    }
  });
});

describe('applySettings', () => {
  it('sets data-theme and data-size for non-default choices', () => {
    const { target, attrs } = createAttributeTarget();
    applySettings({ theme: 'dark', size: 'large' }, target);
    expect(attrs.get('data-theme')).toBe('dark');
    expect(attrs.get('data-size')).toBe('large');
  });

  it('removes data-theme for system and data-size for standard', () => {
    const { target, attrs } = createAttributeTarget();
    applySettings({ theme: 'light', size: 'largest' }, target);
    applySettings({ theme: 'system', size: 'standard' }, target);
    expect(attrs.has('data-theme')).toBe(false);
    expect(attrs.has('data-size')).toBe(false);
  });
});
