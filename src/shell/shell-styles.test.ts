import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Read from disk: under vitest a `?raw` CSS import is an empty string, which every check would pass.
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const tokensCss = read('../styles/tokens.css');
const shellCss = read('./shell.css');

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('shell.css design token hygiene', () => {
  const cleanShell = stripComments(shellCss);
  /** What every rule for exactly this selector says, one after the other. */
  const styles = (selector: string) => [...cleanShell.matchAll(/([^{}]*)\{([^{}]*)\}/g)]
    .filter((m) => m[1]!.trim().split(/\s*,\s*/).includes(selector)).map((m) => m[2]).join('');

  it('takes every safe edge from the tokens and clears the top in every layout', () => {
    for (const file of globSync('src/**/*.css', { exclude: ['src/styles/tokens.css'] })) {
      expect(readFileSync(file, 'utf8'), file).not.toContain('safe-area-inset');
    }
    for (const side of ['top', 'right', 'bottom', 'left']) {
      expect(tokensCss).toContain(`--inset-${side}: var(--edge-${side}, env(safe-area-inset-${side}, 0px))`);
    }
    for (const selector of ['.shell-topbar', ".shell[data-layout='narrow'] .shell-topbar", ".shell[data-layout='sideways-phone'] .shell-topbar"]) {
      expect(styles(selector)).toContain('padding: var(--inset-top)');
    }
    expect(styles('.shell-topbar')).toContain('height: calc(var(--top-bar) + var(--inset-top))');
    expect(styles(".shell[data-layout='sideways-phone'] .shell-topbar")).toContain('height: calc(var(--touch) + var(--inset-top))');
    expect(read('../site/page.css')).toMatch(/\.site-header \{[^}]*padding-block-start: var\(--inset-top\)/);
  });

  it('references only CSS custom properties defined in src/styles/tokens.css', () => {
    const defined = new Set(Array.from(tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/gi), (m) => m[1]));
    const referenced = Array.from(cleanShell.matchAll(/var\(\s*(--[a-z0-9-]+)/gi), (m) => m[1]);
    const unknown = referenced.filter((name) => !defined.has(name));
    expect(unknown).toEqual([]);
  });

  it('contains no raw hex, rgb, hsl, or oklch colors', () => {
    expect(cleanShell).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(cleanShell).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab)\s*\(/i);
  });

  it('uses rem or tokens instead of hard-coded pixel sizes (only 1px hairlines allowed)', () => {
    const pixelMatches = Array.from(cleanShell.matchAll(/-?\d+(?:\.\d+)?px\b/gi), (m) => m[0]);
    const disallowed = pixelMatches.filter((value) => value !== '1px' && value !== '-1px');
    expect(disallowed).toEqual([]);
  });

  it('positions the tool overlay to follow the visible picture bounds instead of filling the viewport', () => {
    const rule = cleanShell.match(/\.shell-overlay\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).not.toMatch(/\binset\s*:/);
    expect(rule).toMatch(/\btop\s*:\s*0\b/);
    expect(rule).toMatch(/\bleft\s*:\s*0\b/);
    // Handles on the picture's edge stay whole: only the viewport clips, and without becoming a scroll container.
    expect(rule).not.toMatch(/\boverflow/);
    const viewport = cleanShell.match(/\.shell-viewport\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(viewport).toMatch(/\boverflow\s*:\s*clip\b/);
  });

  it('lets one scroll to the first line of a message taller than its banner', () => {
    expect(styles('.shell-error')).toMatch(/overflow-y:\s*auto/);
    expect(styles('.shell-error')).toMatch(/align-items:\s*flex-start/);
    expect(styles('.shell-error > *')).toMatch(/margin-block:\s*auto/);
  });

  it('keeps the tools of a phone off each other, and gives a question the whole room', () => {
    expect(styles(".shell[data-layout='narrow'] .shell-rail-group")).toMatch(/flex-shrink:\s*0/);
    const [, gone] = /\.shell\[data-asks\]:is\(\[data-layout='narrow'\], \[data-layout='sideways-phone'\]\) :is\(([^{]*)\) \{\s*display: none;\s*\}/.exec(cleanShell)!;
    expect(gone!.split(', ')).toEqual(['.shell-panel', '.shell-start > :not(.shell-start-error)', '.shell-stage > .shell-open-button']);
    expect(styles('.shell[data-asks] .shell-viewport')).toMatch(/min-height:\s*25%/);
  });

  // Safari on an iPhone kept the settings beside a question, and its answer out of view, when the words came into a box that stood already.
  it('never waits for :has() to notice that something is no longer empty', () => {
    const files = globSync('{src,packages}/**/*.css', { exclude: ['**/node_modules/**'] });
    expect(files).toContain('src/shell/shell.css');
    for (const file of files) expect(stripComments(readFileSync(file, 'utf8')), file).not.toMatch(/:has\([^{]*:empty/);
  });

  it("lets the overlay's children take pointer events", () => {
    expect(cleanShell).toMatch(/:where\(\.shell-overlay > \*\)\s*\{\s*pointer-events:\s*auto;/);
  });

  it('gives the tools row to the settings and the picture over an upright phone\'s keyboard, and leaves a tablet its row', () => {
    const low = cleanShell.slice(cleanShell.indexOf('@media (max-height: 37.5rem)'));
    expect(low).toMatch(/^@media \(max-height: 37\.5rem\) \{\s*\.shell\[data-layout='narrow'\]\[data-keyboard\]:has\(input:focus\) \.shell-rail \{\s*display: none/);
    expect(cleanShell.match(/\[data-keyboard\]/g)).toHaveLength(3); // all in there
    expect(low.slice(0, low.indexOf('\n}')).match(/\[data-keyboard\]/g)).toHaveLength(3);
  });

  it('hides the zoom control only on phones: narrow under 600 px, and sideways', () => {
    const phone = cleanShell.match(/@media \(max-width: 37\.4375rem\)\s*\{([^{}]*)\{([^{}]*)\}/);
    expect(phone?.[1]?.trim()).toBe(".shell[data-layout='narrow'] .shell-zoom");
    expect(phone?.[2]).toMatch(/display:\s*none/);
    const hiding = [...cleanShell.matchAll(/([^{}]*\.shell-zoom)\s*\{[^}]*display:\s*none/g)].map((m) => m[1]!);
    expect(hiding).toHaveLength(2);
    expect(hiding[0]).toContain("[data-layout='sideways-phone'] .shell-zoom");
  });

  it("makes room for the folder button on a phone: the app's name goes, and Download's word at larger sizes", () => {
    const phone = cleanShell.slice(cleanShell.indexOf('@media (max-width: 37.4375rem)'));
    // In both of a phone's layouts: a small one held sideways is under 600 px wide too.
    expect(phone).toMatch(/\.shell\[data-layout\] \.shell-brand:has\(> \.shell-open-another:not\(\[hidden\]\)\) > :not\(\.shell-open-another\)\s*\{\s*display:\s*none/);
    expect(phone).toMatch(/\[data-size\] \.shell\[data-layout\] \.shell-download span\s*\{\s*display:\s*none/);
    expect(phone).toMatch(/\[data-size\] \.shell\[data-layout\] \.shell-download svg\s*\{\s*display:\s*inline/);
    // Before a picture is open there is neither a folder button nor anything to undo: sideways at any width.
    const nothingOpen = (layout: string) => styles(`.shell[data-layout='${layout}'] .shell-brand:has(> .shell-open-another[hidden]) + .shell-center`);
    expect([nothingOpen('narrow'), nothingOpen('sideways-phone')]).toEqual([expect.stringMatching(/display:\s*none/), expect.stringMatching(/display:\s*none/)]);
    expect(phone.slice(0, phone.indexOf('\n}'))).not.toContain('sideways-phone');
    // On a wider one the name is cut short before it pushes the button over Undo.
    const name = cleanShell.match(/([^{}]*\.shell-app-name)\s*\{([^}]*text-overflow:\s*ellipsis[^}]*)\}/);
    expect(name?.[1]?.trim().split(/\s*,\s*/)).toEqual(["narrow", "sideways-phone"].map((layout) => `.shell[data-layout='${layout}'] .shell-app-name`));
    expect(name?.[2]).toMatch(/overflow:\s*hidden/);
  });

  it('makes the smaller control heights 44 px for a finger in every layout', () => {
    const coarse = stripComments(tokensCss).match(/@media \(pointer: coarse\)\s*\{\s*:root\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(coarse).toMatch(/--height-small:\s*var\(--touch\)/);
    expect(coarse).toMatch(/--height:\s*var\(--touch\)/);
    // Buttons and menu rows take their size from those two.
    expect(cleanShell).toMatch(/\.button\s*\{[^}]*min-height:\s*var\(--height\)/);
    expect(cleanShell).toMatch(/\.shell-menu-item\s*\{[^}]*min-height:\s*var\(--height-small\)/);
  });
});
