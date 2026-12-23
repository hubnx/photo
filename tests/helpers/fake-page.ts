import { vi } from 'vitest';

/** A picture for tests: its pixels are there to look at. */
export type FakeBitmap = ImageBitmap & { data: Uint8ClampedArray };
export const fakeBitmap = (width: number, height: number, data = new Uint8ClampedArray(width * height * 4)): FakeBitmap =>
  ({ width, height, data, close() {} }) as FakeBitmap;

/** A canvas that keeps its pixels and draws single pixels, without smoothing, turned or moved as setTransform says. */
export class FakeCanvas extends EventTarget {
  data = new Uint8ClampedArray(0);
  drawn = vi.fn();
  constructor(public width = 300, public height = 150) { super(); }
  getContext(): object | null {
    // As in a browser, a new size clears it.
    const pixels = () => (this.data.length === this.width * this.height * 4 ? this.data : (this.data = new Uint8ClampedArray(this.width * this.height * 4)));
    let [a, b, c, d, e, f] = [1, 0, 0, 1, 0, 0];
    return {
      setTransform(...matrix: [number, number, number, number, number, number]) { [a, b, c, d, e, f] = matrix; },
      fillRect() {}, clearRect() {},
      drawImage: (bitmap: FakeBitmap, ...box: number[]) => {
        this.drawn(...box);
        const [sx, sy, sw, sh, dx, dy, dw, dh] = (box.length === 8 ? box
          : [0, 0, bitmap.width, bitmap.height, ...box, bitmap.width, bitmap.height]) as [number, number, number, number, number, number, number, number];
        const data = pixels();
        for (let i = 0; i < data.length / 4; i++) {
          const [px, py] = [(i % this.width) + 0.5 - e, Math.floor(i / this.width) + 0.5 - f];
          const x = Math.floor(sx + (((d * px - c * py) / (a * d - b * c) - dx) / dw) * sw);
          const y = Math.floor(sy + (((a * py - b * px) / (a * d - b * c) - dy) / dh) * sh);
          if (x < 0 || y < 0 || x >= bitmap.width || y >= bitmap.height) continue;
          const from = (y * bitmap.width + x) * 4;
          for (let c = 0; c < 4; c++) data[i * 4 + c] = bitmap.data[from + c]!;
        }
      },
      getImageData: (_x: number, top: number, width: number, height: number) =>
        ({ width, height, data: pixels().slice(top * width * 4, (top + height) * width * 4) }),
      putImageData: (image: { data: Uint8ClampedArray }, _x: number, top: number) => { pixels().set(image.data, top * this.width * 4); },
    };
  }
  transferToImageBitmap(): ImageBitmap | null { return fakeBitmap(this.width, this.height, this.data); }
}

export type FakeElement = HTMLElement & HTMLButtonElement & HTMLInputElement & { data: Uint8ClampedArray; drawn: ReturnType<typeof vi.fn> };

/** Stands in for the page and its window until the test's vi.unstubAllGlobals(). `elements` lists all it has made. */
export function fakePage() {
  const elements: FakeElement[] = [];
  const createElement = (tag = 'div'): FakeElement => {
    const attributes = new Map<string, string>();
    const children: unknown[] = [];
    const element = Object.assign(new FakeCanvas(), {
      tagName: tag.toUpperCase(), className: '', textContent: '', value: '', hidden: false, disabled: false, dataset: {}, children,
      style: { setProperty(name: string, value: string) { Object.assign(this, { [name]: value }); } },
      setAttribute: (name: string, value: string) => { attributes.set(name, value); },
      getAttribute: (name: string) => attributes.get(name) ?? null,
      append: (...items: unknown[]) => { children.push(...items); },
      appendChild: (item: unknown) => { children.push(item); },
      replaceChildren: (...items: unknown[]) => { children.splice(0, children.length, ...items); },
      contains: (other: unknown) => other === element || children.some((child) => (child as Partial<Node>).contains?.(other as Node)),
      getBoundingClientRect: () => ({ width: 40, height: 30 }),
      remove: vi.fn(),
    }) as unknown as FakeElement;
    elements.push(element);
    return element;
  };
  const win = Object.assign(new EventTarget(), {
    devicePixelRatio: 1,
    setTimeout: (run: () => void, ms: number) => setTimeout(run, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    requestAnimationFrame: (run: () => void) => setTimeout(run, 16),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  });
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', { createElement, createElementNS: (_space: string, tag: string) => createElement(tag) });
  vi.stubGlobal('OffscreenCanvas', FakeCanvas);
  vi.stubGlobal('ImageData', class { constructor(public data: Uint8ClampedArray, public width: number, public height: number) {} });
  /** Sends an event as if it had come up from `target`. */
  const send = (to: EventTarget, type: string, details: object = {}, target: unknown = to) => {
    const event = new Event(type, { cancelable: true });
    for (const [name, value] of Object.entries({ target, ...details })) Object.defineProperty(event, name, { value });
    to.dispatchEvent(event);
    return event;
  };
  return { elements, createElement, win, send };
}
