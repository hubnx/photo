import { describe, expect, it } from 'vitest';
import tokensCss from '../styles/tokens.css?raw';
import shellCss from './shell.css?raw';

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('shell.css design token hygiene', () => {
  const cleanShell = stripComments(shellCss);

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
});
