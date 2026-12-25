export type ShellLayout = 'wide' | 'medium' | 'narrow' | 'sideways-phone';

/** Screen breakpoints from docs/ui.md §6. */
export const LAYOUT_BREAKPOINTS = {
  wideWidth: 1280,
  mediumWidth: 900,
  sidewaysMaxHeight: 500,
  leastKeyboard: 150, // a browser's own bars take less
} as const;

interface WindowSize { width: number; height: number }

/**
 * How much of the window's height the phone's keyboard took. The page of an Android app ends where the keyboard begins, as
 * Firefox's does there. That is no phone on its side: turning one changes its width too.
 */
export function keyboardTook(before: WindowSize, now: WindowSize, typing: boolean): number {
  return typing && now.width === before.width ? Math.max(0, before.height - now.height) : 0;
}

/** Floating by the layout, not the width: a large phone on its side is wider than a small tablet. Only a mouse drops pictures. */
export function startScreen({ layout, finePointer }: { layout: ShellLayout; finePointer: boolean }) {
  const floating = layout === 'narrow' || layout === 'sideways-phone';
  return {
    floating,
    title: finePointer ? 'Drop a picture here' : 'Edit a picture',
    hint: finePointer && !floating, // "or paste one": that takes a keyboard
  };
}

/** Picks the shell arrangement for a viewport width and height in CSS pixels. */
export function pickLayout(width: number, height: number): ShellLayout {
  if (height < LAYOUT_BREAKPOINTS.sidewaysMaxHeight) return 'sideways-phone';
  if (width >= LAYOUT_BREAKPOINTS.wideWidth) return 'wide';
  if (width >= LAYOUT_BREAKPOINTS.mediumWidth) return 'medium';
  return 'narrow';
}
