import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEditor } from '../../core/editor';
import type { View } from '../../core/types';
import { icons } from '../../shell/icon';
import { tools } from '../index';
import { resampleBitmap, resizeCanvasBitmap, resizeTool } from './index';
import {
  ANCHORS, MAX_SIDE, MIN_SIDE, anchorOffset, canvasStepName, editTargetSize, fromPixels,
  lockedPixels, resampleSteps, resizeStepName, sideError, toPixels,
} from './math';

const tokensCss = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8');
const resizeCss = readFileSync(new URL('./resize.css', import.meta.url), 'utf8');

describe('resize size maths', () => {
  it('converts pixels and percent with rounding', () => {
    expect(toPixels(50, 1080, '%')).toBe(540);
    expect(toPixels(50, 1081, '%')).toBe(541);
    expect(toPixels(125, 800, '%')).toBe(1000);
    expect(toPixels(32.3, 500, '%')).toBe(162);
    expect(toPixels(33.33, 300, '%')).toBe(100);
    expect(toPixels(0.6, 100, 'px')).toBe(1);
    expect(toPixels(1080.4, 1080, 'px')).toBe(1080);
    expect(toPixels(1080.5, 1080, 'px')).toBe(1081);
    expect(toPixels(Number.NaN, 1080, 'px')).toBeNaN();
    expect(fromPixels(540, 1080, '%')).toBe(50);
    expect(fromPixels(100, 300, '%')).toBe(33.33);
    expect(fromPixels(1080.4, 1080, 'px')).toBe(1080);
  });

  it('rounds the typed side to whole pixels before computing the locked side', () => {
    expect(lockedPixels(540, 1080, 720)).toBe(360);
    expect(lockedPixels(1000, 1080, 720)).toBe(667);
    expect(lockedPixels(Number.NaN, 1080, 720)).toBeNaN();
    expect(
      editTargetSize({ width: 100, height: 1000 }, { width: 100, height: 1000 }, {
        axis: 'width', rawValue: '1.49', unit: 'px', locked: true,
      }),
    ).toEqual({ target: { width: 1, height: 10 }, updatedOther: true });
    expect(
      editTargetSize({ width: 500, height: 400 }, { width: 1000, height: 800 }, {
        axis: 'width', rawValue: '', unit: 'px', locked: true,
      }),
    ).toEqual({ target: { width: 500, height: 400 }, updatedOther: false });
  });

  it('enforces 1 to 16,384 px limits per side', () => {
    expect(sideError(MIN_SIDE)).toBeNull();
    expect(sideError(MAX_SIDE)).toBeNull();
    expect(sideError(0)).toBe('1 to 16,384 px');
    expect(sideError(-10)).toBe('1 to 16,384 px');
    expect(sideError(MAX_SIDE + 1)).toBe('1 to 16,384 px');
    expect(sideError(Number.NaN)).toBe('1 to 16,384 px');
  });

  it('computes anchor offsets across all 9 positions for expanding and shrinking', () => {
    const expanded = Object.fromEntries(
      ANCHORS.map((a) => [a.id, anchorOffset(100, 80, 200, 140, a.id)]),
    );
    expect(expanded).toEqual({
      'top-left': { x: 0, y: 0 }, 'top-center': { x: 50, y: 0 }, 'top-right': { x: 100, y: 0 },
      'middle-left': { x: 0, y: 30 }, center: { x: 50, y: 30 }, 'middle-right': { x: 100, y: 30 },
      'bottom-left': { x: 0, y: 60 }, 'bottom-center': { x: 50, y: 60 }, 'bottom-right': { x: 100, y: 60 },
    });
    expect(anchorOffset(200, 140, 100, 80, 'center')).toEqual({ x: -50, y: -30 });
    expect(anchorOffset(200, 140, 100, 80, 'bottom-right')).toEqual({ x: -100, y: -60 });
    expect(anchorOffset(100, 100, 101, 99, 'center')).toEqual({ x: 0, y: -1 });
  });

  it('steps down by halves for large reductions and leaves small changes in one pass', () => {
    expect(resampleSteps(4000, 3000, 400, 300)).toEqual([
      { width: 2000, height: 1500 }, { width: 1000, height: 750 },
      { width: 500, height: 375 }, { width: 400, height: 300 },
    ]);
    expect(resampleSteps(1000, 800, 500, 400)).toEqual([{ width: 500, height: 400 }]);
    expect(resampleSteps(1000, 800, 2000, 1600)).toEqual([{ width: 2000, height: 1600 }]);
    expect(resampleSteps(4000, 200, 400, 600)).toEqual([
      { width: 2000, height: 200 }, { width: 1000, height: 200 },
      { width: 500, height: 200 }, { width: 400, height: 600 },
    ]);
  });

  it('formats history step names', () => {
    expect(resizeStepName(1080, 720)).toBe('Resize to 1080 × 720');
    expect(canvasStepName(1200, 1200)).toBe('Canvas 1200 × 1200');
  });
});

describe('resize rendering, registration, and CSS tokens', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('resamples with high smoothing quality in halving steps and draws canvas size at anchor offset', () => {
    const qualities: string[] = [];
    const draws: Array<{ w: number; h: number; args: unknown[] }> = [];
    vi.stubGlobal('OffscreenCanvas', class {
      width: number;
      height: number;
      constructor(width: number, height: number) { this.width = width; this.height = height; }
      getContext() {
        return {
          imageSmoothingEnabled: false,
          set imageSmoothingQuality(value: string) { qualities.push(value); },
          drawImage: (...args: unknown[]) => draws.push({ w: this.width, h: this.height, args }),
        };
      }
      transferToImageBitmap() { return { width: this.width, height: this.height } as ImageBitmap; }
    });

    const source = { width: 1600, height: 1200 } as ImageBitmap;
    const resized = resampleBitmap(source, 300, 225);
    expect(resized).toEqual({ width: 300, height: 225 });
    expect(qualities).toEqual(['high', 'high', 'high']);
    expect(draws.map((d) => [d.w, d.h])).toEqual([[800, 600], [400, 300], [300, 225]]);

    draws.length = 0;
    const canvas = resizeCanvasBitmap(source, 2000, 1400, 'bottom-right');
    expect(canvas).toEqual({ width: 2000, height: 1400 });
    expect(draws).toEqual([{ w: 2000, h: 1400, args: [source, 400, 200] }]);
  });

  it('registers in canvas group with an icon bundled by the shell', () => {
    expect(resizeTool.id).toBe('resize');
    expect(resizeTool.group).toBe('canvas');
    expect(tools).toContain(resizeTool);
    expect(Object.keys(icons)).toContain(resizeTool.icon);
  });

  it('has room for the height beside the width on the smallest sideways phone, at every interface size', () => {
    const shellCss = readFileSync(new URL('../../shell/shell.css', import.meta.url), 'utf8');
    const [, vw, least] = /\[data-layout='sideways-phone'\] \.shell-panel \{\s*width: min\(var\(--panel\), max\((\d+)vw, ([\d.]+)rem\)\)/.exec(shellCss)!.map(Number);
    const [, field] = /\[data-layout='sideways-phone'\] \.resize-row > \[data-field\] \{ flex-basis: max\(([\d.]+)rem, /.exec(resizeCss)!.map(Number);
    for (const percent of [100, ...[...tokensCss.matchAll(/data-size='\w+'\] \{ font-size: (\d+)%/g)].map((m) => Number(m[1]))]) {
      const rem = 16 * percent / 100;
      const inside = Math.max(560 * vw! / 100, least! * rem) - 2 * rem - 1; // the body's padding on both sides and the panel's edge
      expect(2 * field! * rem + 0.5 * rem, `${percent}%`).toBeLessThanOrEqual(inside);
    }
  });

  it('uses only design tokens, rem units, and no raw colors in resize.css', () => {
    const clean = resizeCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const defined = new Set(Array.from(tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/gi), (m) => m[1]));
    const referenced = Array.from(clean.matchAll(/var\(\s*(--[a-z0-9-]+)/gi), (m) => m[1]);
    expect(referenced.filter((name) => !defined.has(name))).toEqual([]);
    expect(clean).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(clean).not.toMatch(/\b(?:rgba?|hsla?|oklch|oklab)\s*\(/i);
    const pixels = Array.from(clean.matchAll(/-?\d+(?:\.\d+)?px\b/gi), (m) => m[0]);
    expect(pixels.filter((value) => value !== '1px' && value !== '-1px')).toEqual([]);
  });
});

function createFakePanel() {
  const node = (extra: object = {}) => {
    const attrs = new Map<string, string>();
    return Object.assign(new EventTarget(), {
      hidden: false, disabled: false, textContent: '', value: '', checked: true, tabIndex: 0, id: '',
      dataset: {} as Record<string, string>, focus() {},
      setAttribute(name: string, value: string) { attrs.set(name, value); },
      getAttribute: (name: string) => attrs.get(name) ?? null,
      removeAttribute: (name: string) => attrs.delete(name),
    }, extra);
  };
  const radios = (values: readonly string[]) => {
    const buttons = values.map((value) => node({ dataset: { value } }));
    return { group: node({ querySelectorAll: () => buttons }), buttons };
  };
  const field = (axis: string) => {
    const input = node(), box = node(), unit = node(), error = node({ id: `err-${axis}` });
    const wrap = { querySelector: (sel: string) => ({ input, '.resize-field': box, '.resize-unit': unit, '.resize-field-error': error })[sel] };
    return { wrap, input, error };
  };
  const mode = radios(['resize', 'canvas']), unit = radios(['px', '%']), anchor = radios(ANCHORS.map((a) => a.id));
  const form = node(), lockInput = node(), preview = node(), submit = node();
  const width = field('width'), height = field('height');
  const map: Record<string, unknown> = {
    form, '.resize-empty': node(), '[data-group="mode"]': mode.group, '[data-group="unit"]': unit.group,
    '.resize-lock': node(), '.resize-lock input': lockInput, '.resize-preview': node(), '[data-preview]': preview,
    '[data-anchor-wrap]': node(), '.resize-anchor-grid': anchor.group, '.resize-error': node(), '.resize-submit': submit,
    '[data-field="width"]': width.wrap, '[data-field="height"]': height.wrap,
  };
  const panel = { innerHTML: '', replaceChildren() {}, querySelector: (sel: string) => map[sel] } as unknown as HTMLElement;
  return {
    panel, form, width, height, preview, submit,
    pxBtn: unit.buttons[0]!, pctBtn: unit.buttons[1]!,
    type(side: typeof width, value: string) { side.input.value = value; side.input.dispatchEvent(new Event('input')); },
  };
}

function stubCanvas() {
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(public width: number, public height: number) {}
    getContext() { return { imageSmoothingEnabled: false, imageSmoothingQuality: 'low', drawImage() {} }; }
    transferToImageBitmap() { return { width: this.width, height: this.height, close() {} } as unknown as ImageBitmap; }
  });
}

describe('resize panel single source of truth', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('gives the mode and its units one row and the two sizes the next, whatever the width', () => {
    const ui = createFakePanel();
    const close = resizeTool.open(ui.panel, createEditor(), {} as View);
    const rows = ui.panel.innerHTML.split('<div class="resize-row">').slice(1);
    expect(rows.map((row) => [...row.matchAll(/data-(?:group|field)="(\w+)"/g)].map((found) => found[1]))).toEqual([['mode', 'unit'], ['width', 'height']]);
    close();
  });

  it('keeps whole-pixel target across unit switches without drift (1000 px on 16,384 px)', () => {
    const ui = createFakePanel(), editor = createEditor();
    editor.open({ bitmap: { width: 16_384, height: 10_000, close() {} } as unknown as ImageBitmap, name: 'wide.png' });
    const close = resizeTool.open(ui.panel, editor, {} as View);

    ui.type(ui.width, '1000');
    expect(ui.height.input.value).toBe('610');
    ui.pctBtn.dispatchEvent(new Event('click'));
    expect(ui.width.input.value).toBe('6.1');
    expect(ui.preview.textContent).toBe('1000 × 610 px');
    ui.pxBtn.dispatchEvent(new Event('click'));
    expect(ui.width.input.value).toBe('1000');
    expect(ui.height.input.value).toBe('610');
    close();
  });

  it('keeps both locked sides when typing one side and switching units (1.49 on 100 × 1000, 32.3% of 500)', () => {
    const ui = createFakePanel(), editor = createEditor();
    editor.open({ bitmap: { width: 100, height: 1000, close() {} } as unknown as ImageBitmap, name: 'tall.png' });
    const close = resizeTool.open(ui.panel, editor, {} as View);

    ui.type(ui.width, '1.49');
    expect(ui.height.input.value).toBe('10');
    ui.pctBtn.dispatchEvent(new Event('click'));
    expect(ui.preview.textContent).toBe('1 × 10 px');
    ui.pxBtn.dispatchEvent(new Event('click'));
    expect([ui.width.input.value, ui.height.input.value]).toEqual(['1', '10']);

    editor.open({ bitmap: { width: 500, height: 500, close() {} } as unknown as ImageBitmap, name: 'sq.png' });
    ui.pctBtn.dispatchEvent(new Event('click'));
    ui.type(ui.width, '32.3');
    expect(ui.preview.textContent).toBe('162 × 162 px');
    ui.pxBtn.dispatchEvent(new Event('click'));
    expect([ui.width.input.value, ui.height.input.value]).toEqual(['162', '162']);
    close();
  });

  it('leaves the last whole size and lock intact when a field is empty on unit switch or Resize', () => {
    stubCanvas();
    const ui = createFakePanel(), editor = createEditor();
    editor.open({ bitmap: { width: 1000, height: 800, close() {} } as unknown as ImageBitmap, name: 'pic.png' });
    const close = resizeTool.open(ui.panel, editor, {} as View);

    ui.type(ui.width, '500');
    ui.type(ui.width, '');
    ui.pctBtn.dispatchEvent(new Event('click'));
    expect([ui.width.input.value, ui.height.input.value]).toEqual(['50', '50']);
    expect(ui.preview.textContent).toBe('500 × 400 px');

    ui.type(ui.height, '');
    expect(ui.submit.disabled).toBe(false);
    ui.form.dispatchEvent(new Event('submit'));
    expect(editor.picture()?.bitmap.width).toBe(500);
    expect(editor.picture()?.bitmap.height).toBe(400);
    expect(editor.undoName()).toBe('Resize to 500 × 400');
    close();
  });
});
