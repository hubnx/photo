import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { icons } from 'lucide';
import * as models from '@hubnx/picture-models';
import { formatUpscaleError } from './model';
import type { JobOptions } from '@hubnx/picture-models';
import { createEditor } from '../../core/editor';
import type { View } from '../../core/types';
import { tools } from '../index';

const tokensCss = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8');
const upscaleCss = readFileSync(new URL('./upscale.css', import.meta.url), 'utf8');

vi.mock('@hubnx/picture-models', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@hubnx/picture-models')>();
  return { ...actual, upscale: vi.fn() };
});

import { PictureModelsError, upscale } from '@hubnx/picture-models';
import { createUpscaleTool, upscaleTool } from './index';

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function cssRule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

function toLucideKey(name: string): string {
  return name
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

function installFakeDom() {
  let focused: HTMLElement | null = null;
  const create = () => {
    const attributes = new Map<string, string>();
    const classes = new Set<string>();
    const children: HTMLElement[] = [];
    const el = Object.assign(new EventTarget(), {
      hidden: false, disabled: false, textContent: '', dataset: {}, style: {}, children,
      get className() { return [...classes].join(' '); },
      set className(value: string) { classes.clear(); value.split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      classList: {
        add: (...names: string[]) => names.forEach((n) => classes.add(n)),
        remove: (...names: string[]) => names.forEach((n) => classes.delete(n)),
        toggle: (n: string, force?: boolean) => ((force ?? !classes.has(n)) ? classes.add(n) : classes.delete(n)),
      },
      setAttribute(name: string, value: string) { attributes.set(name, value); if (name === 'class') this.className = value; },
      getAttribute: (name: string) => attributes.get(name) ?? null,
      removeAttribute: (name: string) => attributes.delete(name),
      append: (...items: HTMLElement[]) => children.push(...items),
      appendChild: (item: HTMLElement) => (children.push(item), item),
      replaceChildren: (...items: HTMLElement[]) => children.splice(0, children.length, ...items),
      focus: () => { focused = el; },
    }) as unknown as HTMLElement;
    return el;
  };
  vi.stubGlobal('document', { createElement: create, createElementNS: create });
  const byClass = (root: HTMLElement, name: string): HTMLElement[] => {
    const out: HTMLElement[] = [];
    const walk = (node: HTMLElement) => {
      if (node.className.split(/\s+/).includes(name)) out.push(node);
      Array.from(node.children as unknown as HTMLElement[]).forEach(walk);
    };
    walk(root);
    return out;
  };
  return { create, byClass, focused: () => focused };
}

describe('upscale tool registration', () => {
  it('exports the Upscale tool contract and registers it in src/tools/index.ts', () => {
    expect(upscaleTool.id).toBe('upscale');
    expect(upscaleTool.name).toBe('Upscale');
    expect(upscaleTool.group).toBe('jobs');
    expect(upscaleTool.icon).not.toMatch(/sparkle/i);
    expect(icons[toLucideKey(upscaleTool.icon) as keyof typeof icons]).toBeDefined();
    expect(tools).toContain(upscaleTool);
  });
});

describe('upscale.css design token hygiene and layout rules', () => {
  const cleanCss = stripComments(upscaleCss);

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

  it('sets warnings and errors at 14 px and uses 13 px only for wide-layout labels', () => {
    expect(cssRule(cleanCss, '.upscale-warning')).toMatch(/font-size:\s*var\(--size-14\)/);
    expect(cssRule(cleanCss, '.upscale-error')).toMatch(/font-size:\s*var\(--size-14\)/);
    const rulesWith13 = Array.from(cleanCss.matchAll(/([^{}]+)\{([^{}]*--size-13[^{}]*)\}/g), (m) => m[1]!.trim());
    expect(rulesWith13.length).toBeGreaterThan(0);
    for (const selectorList of rulesWith13) {
      for (const selector of selectorList.split(',').map((s) => s.trim())) {
        expect(selector).toMatch(/^\.shell\[data-layout='wide'\]\s+/);
        expect(selector).not.toMatch(/warning|error/);
      }
    }
  });

  it('lets the progress message wrap beside Cancel without ellipsis truncation', () => {
    const submitRule = cssRule(cleanCss, '.button.upscale-submit');
    expect(submitRule).toMatch(/white-space:\s*normal/);
    expect(submitRule).not.toMatch(/text-overflow:\s*ellipsis/);
  });
});

describe('upscale panel interactions', () => {
  it('hides the download note when the app supplies the model', () => {
    const dom = installFakeDom();
    const panel = dom.create();
    for (const bundled of [false, true]) {
      vi.spyOn(models, 'modelsAreBundled').mockReturnValue(bundled);
      const close = upscaleTool.open(panel, createEditor(), {} as View);
      expect(dom.byClass(panel, 'upscale-download-note')[0]!.hidden).toBe(bundled);
      const error = formatUpscaleError(new PictureModelsError('download-failed', 'missing'), 2);
      expect(error!.message.includes('download')).toBe(!bundled);
      if (typeof close === 'function') close();
    }
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.mocked(upscale).mockReset();
  });

  it('opens the panel, switches 2× and 4×, triggers the warning "Use 2× instead" action, and cancels', async () => {
    const dom = installFakeDom();
    const editor = createEditor();
    const bitmap = { width: 3000, height: 2000, close: vi.fn() } as unknown as ImageBitmap;
    editor.open({ bitmap, name: 'bridge.jpg' });

    const panel = dom.create();
    const close = createUpscaleTool({ initialDownloaded: false }).open(panel, editor, {} as View);

    const [btn2x, btn4x] = dom.byClass(panel, 'upscale-segment');
    const [sizeValue] = dom.byClass(panel, 'upscale-size-value');
    const [warningBox] = dom.byClass(panel, 'upscale-warning');
    const [warningUse2x] = dom.byClass(panel, 'upscale-warning-action');
    const [submit] = dom.byClass(panel, 'upscale-submit');
    const submitButton = submit as HTMLButtonElement;
    const [cancelButton] = dom.byClass(panel, 'upscale-cancel');
    const [progressBar] = dom.byClass(panel, 'upscale-progress');

    expect(btn2x!.getAttribute('aria-checked')).toBe('true');
    expect(sizeValue!.textContent).toBe('6000 × 4000 px');
    expect(warningBox!.hidden).toBe(true);

    // Switch to 4× (12000 × 8000 = 96 MP > 64 MP) -> triggers memory warning with "Use 2× instead".
    btn4x!.dispatchEvent(new Event('click'));
    expect(btn4x!.getAttribute('aria-checked')).toBe('true');
    expect(sizeValue!.textContent).toBe('12000 × 8000 px');
    expect(warningBox!.hidden).toBe(false);
    expect(warningUse2x!.hidden).toBe(false);

    // Trigger "Use 2× instead" -> switches back to 2×, focuses 2×, hides warning.
    warningUse2x!.dispatchEvent(new Event('click'));
    expect(btn2x!.getAttribute('aria-checked')).toBe('true');
    expect(dom.focused()).toBe(btn2x);
    expect(sizeValue!.textContent).toBe('6000 × 4000 px');
    expect(warningBox!.hidden).toBe(true);

    // Start upscaling and cancel while in progress.
    let signal: AbortSignal | undefined;
    vi.mocked(upscale).mockImplementationOnce(
      (_pic, _scale, options?: JobOptions) =>
        new Promise((_resolve, reject) => {
          signal = options?.signal;
          options?.onProgress?.({ job: 'upscale', stage: 'downloading', loadedBytes: 2_000_000, totalBytes: 5_000_000 });
          signal?.addEventListener('abort', () => reject(new PictureModelsError('cancelled', 'user cancelled')));
        }),
    );

    submitButton!.dispatchEvent(new Event('click'));
    expect(submitButton!.disabled).toBe(true);
    expect(submitButton!.textContent).toBe('Downloading the model, 2 MB of 5 MB');
    expect(progressBar!.hidden).toBe(false);
    expect(cancelButton!.hidden).toBe(false);

    cancelButton!.dispatchEvent(new Event('click'));
    expect(signal?.aborted).toBe(true);
    await vi.waitFor(() => expect(submitButton!.disabled).toBe(false), { timeout: 10_000 });
    expect(submitButton!.textContent).toBe('Upscale');
    expect(cancelButton!.hidden).toBe(true);
    expect(progressBar!.hidden).toBe(true);
    expect(editor.busy()).toBeNull();
    expect(editor.undoName()).toBeNull();

    close();
  });
});
