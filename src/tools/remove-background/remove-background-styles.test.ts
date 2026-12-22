import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const tokensCss = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8');
const toolCss = readFileSync(new URL('./remove-background.css', import.meta.url), 'utf8');

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('remove-background.css design token hygiene', () => {
  const cleanCss = stripComments(toolCss);

  it('references only CSS custom properties defined in src/styles/tokens.css', () => {
    const defined = new Set(Array.from(tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/gi), (m) => m[1]));
    const referenced = Array.from(cleanCss.matchAll(/var\(\s*(--[a-z0-9-]+)/gi), (m) => m[1]);
    const unknown = referenced.filter((name) => !defined.has(name));
    expect(unknown).toEqual([]);
  });

  it('contains no raw hex, rgb, hsl, or oklch colors', () => {
    expect(cleanCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(cleanCss).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab)\s*\(/i);
  });

  it('uses rem or tokens instead of hard-coded pixel sizes (only 1px hairlines allowed)', () => {
    const pixelMatches = Array.from(cleanCss.matchAll(/-?\d+(?:\.\d+)?px\b/gi), (m) => m[0]);
    const disallowed = pixelMatches.filter((value) => value !== '1px' && value !== '-1px');
    expect(disallowed).toEqual([]);
  });

  it('sticks the action footer to the panel bottom above the phone safe area', () => {
    const footRule = cleanCss.match(/\.rb-foot\s*\{([^}]+)\}/)?.[1] ?? '';
    expect(footRule).toMatch(/position\s*:\s*sticky/);
    expect(footRule).toMatch(/bottom\s*:\s*0\b/);
    expect(footRule).toMatch(/env\(safe-area-inset-bottom\)/);
    expect(footRule).toMatch(/background\s*:\s*var\(--surface\)/);
  });

  const rule = (selector: string) => {
    const start = cleanCss.indexOf(`${selector} {`);
    return start < 0 ? '' : cleanCss.slice(start, cleanCss.indexOf('}', start));
  };
  const media = (query: string) => {
    const start = cleanCss.indexOf(`@media (${query})`);
    return start < 0 ? '' : cleanCss.slice(start, cleanCss.indexOf('\n}', start));
  };

  it('keeps the phone foot short, without a second safe-area inset', () => {
    const narrow = rule(".shell[data-layout='narrow'] .rb-foot");
    expect(narrow).toContain('padding-block: var(--space-8)');
  });

  it('draws the progress track on Surface and stops the sweep for reduced motion', () => {
    expect(rule('.rb-progress-track')).toContain('background: var(--surface);');
    const reduced = media('prefers-reduced-motion: reduce');
    expect(reduced).toContain('animation: none');
    expect(reduced).toContain('width: 100%');
  });

  it('sizes messages and segments at 14 px', () => {
    expect(rule('.rb-segment')).toContain('400 var(--size-14)');
    expect(rule('.rb-progress-text')).toContain('font-size: var(--size-14)');
    expect(rule('.rb-status')).toContain('font-size: var(--size-14)');
    expect(rule(".shell[data-layout='sideways-phone'] .rb-segment")).not.toContain('font-size');
  });

  it('keeps the foot button 48 px in every layout and gives fingers 44 px targets', () => {
    expect(cleanCss).toContain('.shell[data-layout] .button.rb-run,');
    expect(rule('.shell[data-layout] .button.rb-cancel')).toContain('min-height: var(--height-main)');
    // These two take their size from the token that tokens.css raises to 44 px on a touch screen.
    expect(rule('.rb-segment')).toContain('min-height: var(--height-small)');
    expect(rule('.rb-color-input')).toContain('width: var(--height-small)');
    expect(rule('.rb-color-input')).toContain('height: var(--height-small)');
  });
});
