export type ShellLayout = 'wide' | 'medium' | 'narrow' | 'sideways-phone';

/** Screen breakpoints from docs/ui.md §6. */
export const LAYOUT_BREAKPOINTS = {
  wideWidth: 1280,
  mediumWidth: 900,
  sidewaysMaxHeight: 500,
} as const;

/** Picks the shell arrangement for a viewport width and height in CSS pixels. */
export function pickLayout(width: number, height: number): ShellLayout {
  if (height < LAYOUT_BREAKPOINTS.sidewaysMaxHeight) return 'sideways-phone';
  if (width >= LAYOUT_BREAKPOINTS.wideWidth) return 'wide';
  if (width >= LAYOUT_BREAKPOINTS.mediumWidth) return 'medium';
  return 'narrow';
}
