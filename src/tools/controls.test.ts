import { readFileSync } from 'node:fs';
import { afterEach, expect, it, vi } from 'vitest';
import { fakeBitmap, fakePage } from '../../tests/helpers/fake-page';
import { bitmapToPixels, createSlider } from './controls';

afterEach(() => { vi.unstubAllGlobals(); });

function slider(options: { min?: number; max?: number; step?: number; unit?: string } = {}) {
  const page = fakePage();
  const onChange = vi.fn();
  const handle = createSlider({ id: 'turn', label: 'Turn', min: -100, max: 100, onChange, ...options });
  const [number, range] = page.elements.filter((element) => element.tagName === 'INPUT') as unknown as [HTMLInputElement, HTMLInputElement];
  const fill = page.elements.find((element) => element.className === 'tool-fill')!.style as unknown as Record<string, string>;
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    page.send(input, 'input');
  };
  return { ...page, handle, onChange, number, range, type, filled: () => [fill['--from'], fill['--to']].map(Number) };
}

it('fills its track from zero, which stands in the middle when a value goes both ways', () => {
  const both = slider();
  expect(both.filled()).toEqual([0.5, 0.5]);
  both.type(both.range, '50');
  expect(both.filled()).toEqual([0.5, 0.75]);
  both.type(both.range, '-100');
  expect(both.filled()).toEqual([0, 0.5]);
  expect(both.onChange.mock.calls).toEqual([[50], [-100]]);
  const oneWay = slider({ min: 1, max: 101 });
  oneWay.handle.setValue(51);
  expect(oneWay.filled()).toEqual([0, 0.5]);
  expect(oneWay.onChange).not.toHaveBeenCalled();
});

it('takes a typed number within its limits, and leaves the box as it is typed until the person goes on', () => {
  const { handle, number, range, onChange, type, send } = slider({ unit: '%' });
  expect(number.getAttribute('aria-label')).toBe('Turn (%)');
  handle.setValue(30);
  type(number, ''); // cleared, or "-" on the way to "-10"
  expect([onChange.mock.calls.length, range.value]).toEqual([0, '30']);
  type(number, '150');
  expect([number.value, range.value]).toEqual(['150', '100']);
  type(number, '1500');
  expect(onChange.mock.calls).toEqual([[100]]);
  send(number, 'blur');
  expect(number.value).toBe('100');
});

it('goes by ten with Shift, and by its whole steps without a long tail of digits', () => {
  const { handle, element = handle.element, number, range, onChange, send } = slider({ step: 0.1 }) as ReturnType<typeof slider> & { element?: HTMLElement };
  handle.setValue(0.30000000000000004);
  expect(number.value).toBe('0.3');
  const press = (key: string, target: HTMLInputElement, shiftKey = true) => send(element, 'keydown', { key, shiftKey }, target).defaultPrevented;
  expect([press('ArrowRight', range), press('ArrowUp', number), press('ArrowDown', range), press('ArrowLeft', range)]).toEqual([true, true, true, true]);
  expect(onChange.mock.calls.flat()).toEqual([10.3, 20.3, 10.3, 0.3]);
  // Those are the browser's: one step, the cursor in the number box, the way on to the next control.
  expect([press('ArrowUp', range, false), press('ArrowLeft', number), press('Tab', range)]).toEqual([false, false, false]);
  expect(onChange).toHaveBeenCalledTimes(4);
});

it('goes back to zero on a double-click, but not in the number box, where that selects the number', () => {
  const { handle, number, range, onChange, send, elements } = slider({ unit: '°' });
  handle.setValue(-30);
  // Also beside the number, on the box's edge or its unit.
  for (const target of [number, elements.find((element) => element.className === 'tool-number')]) {
    send(handle.element, 'dblclick', {}, target);
    expect(range.value).toBe('-30');
  }
  send(handle.element, 'dblclick', {}, range);
  expect([range.value, number.value]).toEqual(['0', '0']);
  expect(onChange.mock.calls).toEqual([[0]]);
});

it('reads a large picture from a smaller copy, and a small one as it is', () => {
  fakePage();
  const sizeOf = (width: number, height: number, side?: number) => {
    const pixels = bitmapToPixels(fakeBitmap(width, height), side);
    return [pixels.width, pixels.height];
  };
  expect([sizeOf(300, 60, 100), sizeOf(3, 900, 100), sizeOf(80, 60, 100), sizeOf(80, 60)]).toEqual([[100, 20], [1, 100], [80, 60], [80, 60]]);
});

it('takes its colours and sizes from the tokens', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const css = read('./controls.css');
  const known = new Set([...read('../styles/tokens.css').matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]).concat('--from', '--to'));
  expect([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]).filter((name) => !known.has(name))).toEqual([]);
  expect([...css.matchAll(/#[0-9a-f]{3,8}\b|\brgba?\(|[\d.]+px\b/gi)].map((match) => match[0]).filter((size) => size !== '1px')).toEqual([]);
  // The foot stays in view: only the settings above it scroll.
  expect(css).toMatch(/\.tool-settings \{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
  expect(css).toMatch(/\.tool-foot \{[^}]*flex-shrink: 0;/);
  // Clear of a tablet's home bar, once: the tools row under a phone's panel clears it already.
  expect(css).toMatch(/\.tool-foot \{[^}]*padding-block: var\(--space-12\) var\(--inset-bottom\);/);
  expect(css).toContain("[data-layout='narrow'] .tool-foot { padding-block-end: 0; }");
  // Larger letters never run into the track or the number, and the number's box grows with its digits.
  expect(css).toMatch(/\.tool-slider \{ display: flex; flex-wrap: wrap;/);
  expect(css).toMatch(/\[data-layout='narrow'\] \.tool-slider-name \{[^}]*min-width: max-content;/);
  expect(css).toMatch(/\.tool-number input \{\s*width: max\([\d.]+rem, [\d.]+ch\);/);
  // The focus ring goes round the thumb, one rule per browser: each drops a list with a name it doesn't know.
  for (const thumb of ['-webkit-slider-thumb', '-moz-range-thumb']) {
    expect(css).toMatch(new RegExp(`\\}\\s*\\.tool-track input:focus-visible::${thumb} \\{ outline: 0`));
  }
});
