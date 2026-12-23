import { modelsAreBundled, type Mask } from '@hubnx/picture-models';
import type { Editor } from '../../core/types';

export type BackdropKind = 'checks' | 'black' | 'white' | 'color';

export const DEFAULT_CUSTOM_BACKDROP_COLOR = '#808080';

const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

let rememberedCustomColor = DEFAULT_CUSTOM_BACKDROP_COLOR;
// A cut-out's mask is kept as long as its bitmap is: undo and redo move between bitmaps the editor still holds.
let masksByCutout = new WeakMap<ImageBitmap, Mask>();
let maskEditor: Editor | null = null;
let announcedMask: Mask | null = null;
let stopMaskWatcher: (() => void) | null = null;
let modelDownloaded = false;

const maskListeners = new Set<(mask: Mask | null) => void>();

/** Normalizes a hex color string, falling back to the default neutral grey if invalid. */
export function normalizeHexColor(value: string): string {
  const trimmed = value.trim();
  if (HEX_COLOR_PATTERN.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  return DEFAULT_CUSTOM_BACKDROP_COLOR;
}

/** Returns the last chosen custom color (kept even when switching away to checks/black/white). */
export function customBackdropColor(): string {
  return rememberedCustomColor;
}

/** Remembers the user's custom backdrop color across tool re-opens. */
export function setCustomBackdropColor(value: string): string {
  rememberedCustomColor = normalizeHexColor(value);
  return rememberedCustomColor;
}

/** Tells listeners when the picture on screen gains or loses a mask. */
function announceMask(): void {
  const mask = currentMask();
  if (mask === announcedMask) return;
  announcedMask = mask;
  for (const listener of maskListeners) {
    listener(mask);
  }
}

/** Returns the mask of the cut-out now on screen, or null when another picture is. */
export function currentMask(): Mask | null {
  const bitmap = maskEditor?.picture()?.bitmap;
  return (bitmap && masksByCutout.get(bitmap)) || null;
}

/** Returns true when the given bitmap is a cut-out whose mask is kept, even after undo and redo. */
export function hasMaskFor(bitmap: ImageBitmap | null | undefined): boolean {
  return bitmap != null && masksByCutout.has(bitmap);
}

/** Keeps a cut-out's mask for the edge brush (part p07b), tied to its bitmap's identity. */
export function setCurrentMask(mask: Mask, editor: Editor, bitmap: ImageBitmap): void {
  if (editor !== maskEditor) {
    stopMaskWatcher?.();
    stopMaskWatcher = editor.onChange(announceMask);
    maskEditor = editor;
  }
  masksByCutout.set(bitmap, mask);
  announceMask();
}

/** Subscribes to mask updates; returns a function that stops listening. */
export function onMaskChange(listener: (mask: Mask | null) => void): () => void {
  maskListeners.add(listener);
  return () => {
    maskListeners.delete(listener);
  };
}

/** Whether the model came with the app or arrived in this session. */
export function hasModelDownloaded(): boolean {
  return modelsAreBundled() || modelDownloaded;
}

/** Marks the model as downloaded so the pre-first-run size notice can hide. */
export function markModelDownloaded(): void {
  modelDownloaded = true;
}

/** Resets module state to defaults; intended for tests. */
export function resetRemoveBackgroundState(): void {
  stopMaskWatcher?.();
  stopMaskWatcher = null;
  maskEditor = null;
  masksByCutout = new WeakMap();
  announcedMask = null;
  rememberedCustomColor = DEFAULT_CUSTOM_BACKDROP_COLOR;
  modelDownloaded = false;
  maskListeners.clear();
}
