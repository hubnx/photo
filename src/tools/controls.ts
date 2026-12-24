import './controls.css';
import type { Pixels } from '../adjust';
import { pictureWord } from '../core/phone';

/** Says that a canvas as large as the picture didn't fit. */
export const TOO_LARGE = `This picture is too large for this ${pictureWord('browser')} to change. Resize it first, then try again.`;

/** An element with its class and its words. */
export function make<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  return element;
}

/** A bitmap's pixels, taken from a smaller copy when a side is longer than `maxSide`. */
export function bitmapToPixels(bitmap: ImageBitmap, maxSide = Infinity): Pixels {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const context = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('controls: no 2D canvas');
  context.drawImage(bitmap, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

export interface SliderOptions {
  id: string;
  label: string;
  min: number;
  max: number;
  step?: number;
  /** Shown after the number, such as "°". */
  unit?: string;
  onChange(value: number): void;
}

export interface Slider {
  element: HTMLElement;
  /** Moves the slider without calling onChange. */
  setValue(value: number): void;
  setDisabled(disabled: boolean): void;
}

/** A name, a number box and a track that fills from zero (docs/ui.md §5). A double-click goes back to zero. */
export function createSlider({ id, label, min, max, step = 1, unit = '', onChange }: SliderOptions): Slider {
  const element = make('div', 'tool-slider');
  const name = make('label', 'tool-slider-name', label);
  name.htmlFor = id;
  const box = make('span', 'tool-number');
  const number = make('input', '');
  number.type = 'number';
  number.setAttribute('aria-label', unit ? `${label} (${unit})` : label);
  box.append(number, unit);
  const track = make('span', 'tool-track');
  const fill = make('span', 'tool-fill');
  const range = make('input', '');
  range.type = 'range';
  range.id = id;
  for (const input of [number, range]) Object.assign(input, { min: String(min), max: String(max), step: String(step) });
  track.append(fill, range);
  element.append(name, box, track);

  let value = 0;
  const within = (at: number) => Math.min(max, Math.max(min, at));
  const along = (at: number) => (within(at) - min) / (max - min);

  function setValue(next: number, typing = false): void {
    // Whole steps, without the last digits a decimal step adds, and never -0.
    value = Number((Math.round(within(next) / step) * step).toFixed(2)) || 0;
    range.value = String(value);
    if (!typing) number.value = String(value);
    fill.style.setProperty('--from', String(Math.min(along(0), along(value))));
    fill.style.setProperty('--to', String(Math.max(along(0), along(value))));
  }
  function change(next: number, typing = false): void {
    const before = value;
    setValue(next, typing);
    if (value !== before) onChange(value);
  }

  range.addEventListener('input', () => change(Number(range.value)));
  // What is being typed stays as it is until the box is left: "-" on the way to "-10", or 150 where 100 is the most.
  number.addEventListener('input', () => { if (number.value !== '') change(Number(number.value), true); });
  number.addEventListener('blur', () => setValue(value));
  element.addEventListener('keydown', (event) => {
    // The browser's own arrows go by one step. In the number box, left and right move the cursor.
    if (!event.shiftKey) return;
    const sideways = event.target === range;
    const more = event.key === 'ArrowUp' || (sideways && event.key === 'ArrowRight');
    if (!more && event.key !== 'ArrowDown' && !(sideways && event.key === 'ArrowLeft')) return;
    event.preventDefault();
    change(value + (more ? 10 : -10));
  });
  element.addEventListener('dblclick', (event) => { if (!box.contains(event.target as Node)) change(0); });

  setValue(0);
  return {
    element,
    setValue: (next) => setValue(next),
    setDisabled: (disabled) => { range.disabled = number.disabled = disabled; },
  };
}

export interface Foot {
  element: HTMLElement;
  /** Says which of its buttons can be pressed. */
  enable(can: { apply: boolean; reset: boolean }): void;
  showError(message: string | null): void;
}

/** The foot of a tool's panel, always in view: what went wrong, the button for the original, Reset and Apply. */
export function createFoot(original: HTMLButtonElement, on: { reset(): void; apply(): void }): Foot {
  const element = make('div', 'tool-foot');
  const error = make('p', 'tool-error');
  error.setAttribute('role', 'alert');
  const buttons = make('div', 'tool-buttons');
  const reset = make('button', 'button button-secondary', 'Reset');
  const apply = make('button', 'button button-main', 'Apply');
  reset.type = apply.type = 'button';
  reset.addEventListener('click', on.reset);
  apply.addEventListener('click', on.apply);
  buttons.append(original, reset, apply);
  element.append(error, buttons);
  const showError = (message: string | null) => {
    error.textContent = message;
    error.hidden = message === null;
  };
  showError(null);
  return {
    element,
    enable(can) { apply.disabled = !can.apply; reset.disabled = !can.reset; },
    showError,
  };
}
