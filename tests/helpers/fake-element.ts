import { vi } from 'vitest';

/** An element for tests, which run without a page. It gives one fake for each selector asked for, the same one each time. */
export function fakeElement(): HTMLElement {
  const found = new Map<string, HTMLElement>();
  return Object.assign(new EventTarget(), {
    textContent: '', dataset: {}, style: {},
    querySelector(selector: string) {
      if (!found.has(selector)) found.set(selector, fakeElement());
      return found.get(selector);
    },
    querySelectorAll: () => [],
    getContext: () => ({ scale() {}, fillRect() {} }),
    setAttribute() {}, removeAttribute() {}, append() {}, replaceChildren() {}, remove() {},
    click: vi.fn(),
  }) as unknown as HTMLElement;
}
