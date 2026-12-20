export type ThemePreference = 'system' | 'light' | 'dark';
export type InterfaceSize = 'standard' | 'large' | 'largest';

export interface ShellSettings {
  theme: ThemePreference;
  size: InterfaceSize;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface AttributeTarget {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

export const THEME_STORAGE_KEY = 'hubnx-photo:theme';
export const SIZE_STORAGE_KEY = 'hubnx-photo:size';

export const DEFAULT_SETTINGS: ShellSettings = {
  theme: 'system',
  size: 'standard',
};

export const THEME_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export const SIZE_OPTIONS: ReadonlyArray<{ value: InterfaceSize; label: string }> = [
  { value: 'standard', label: 'Standard' },
  { value: 'large', label: 'Large' },
  { value: 'largest', label: 'Largest' },
];

const VALID_THEMES = new Set<string>(THEME_OPTIONS.map((option) => option.value));
const VALID_SIZES = new Set<string>(SIZE_OPTIONS.map((option) => option.value));

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Reads saved theme and interface size, falling back to defaults if absent, invalid, or blocked. */
export function loadSettings(storage: StorageLike | null = defaultStorage()): ShellSettings {
  if (!storage) return { ...DEFAULT_SETTINGS };
  try {
    const rawTheme = storage.getItem(THEME_STORAGE_KEY);
    const rawSize = storage.getItem(SIZE_STORAGE_KEY);
    return {
      theme: rawTheme && VALID_THEMES.has(rawTheme) ? (rawTheme as ThemePreference) : DEFAULT_SETTINGS.theme,
      size: rawSize && VALID_SIZES.has(rawSize) ? (rawSize as InterfaceSize) : DEFAULT_SETTINGS.size,
    };
  } catch (error) {
    console.warn('shell.settings_load_failed', error);
    return { ...DEFAULT_SETTINGS };
  }
}

/** Saves theme and interface size to storage. */
export function saveSettings(
  settings: ShellSettings,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(THEME_STORAGE_KEY, settings.theme);
    storage.setItem(SIZE_STORAGE_KEY, settings.size);
  } catch (error) {
    console.warn('shell.settings_save_failed', error);
  }
}

/** Applies data-theme and data-size attributes on <html> to match src/styles/tokens.css. */
export function applySettings(settings: ShellSettings, root: AttributeTarget): void {
  if (settings.theme === 'system') {
    root.removeAttribute('data-theme');
  } else {
    root.setAttribute('data-theme', settings.theme);
  }

  if (settings.size === 'standard') {
    root.removeAttribute('data-size');
  } else {
    root.setAttribute('data-size', settings.size);
  }
}
