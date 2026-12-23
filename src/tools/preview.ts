import type { Pixels } from '../adjust';
import { drawPicture } from '../core/draw';
import type { Editor, View } from '../core/types';
import { createIcon } from '../shell/icon';
import { isEditableTarget } from '../shell/keyboard';
import { make } from './controls';

/** Gives new pixels for a part of the picture, whichever part it is. */
export type Change = (pixels: Pixels) => Pixels;

/** Long enough for a tap, or a pinch's first finger, not to flash the original. */
const HOLD_MS = 150;
/** Where the picture is also dragged: longer, so that a slow start of a drag isn't one. */
const STILL_MS = 300;
/** The most the preview works out at once, so that it follows a slider on a very large screen too. */
const PREVIEW_PIXELS = 4_000_000;
const STRIP_ROWS = 512;

const toImageData = ({ data, width, height }: Pixels) => new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height);

/** A changed copy of a bitmap, made strip by strip: a large picture's pixels all at once are more than a phone gives. */
export function changeBitmap(bitmap: ImageBitmap, change: Change): ImageBitmap {
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('preview: no 2D canvas');
  context.drawImage(bitmap, 0, 0);
  for (let top = 0; top < height; top += STRIP_ROWS) {
    const strip = context.getImageData(0, top, width, Math.min(STRIP_ROWS, height - top));
    context.putImageData(toImageData(change(strip)), 0, top);
  }
  // Safari gives null, whatever its type says, for a canvas over its size limit.
  const result = canvas.transferToImageBitmap() as ImageBitmap | null;
  if (!result) throw new Error('preview: the canvas is too large');
  return result;
}

/**
 * Says when to show the original: while the picture or \ is held down, or while the button is pressed in. With `drags`
 * a press on the picture may also be a drag: then it takes longer, a handle (data-handle) never shows it, and the tool
 * calls turnOff as the drag begins.
 */
export function watchOriginal(view: View, onSwitch: (original: boolean) => void, drags = false) {
  const listening = new AbortController();
  const { signal } = listening;
  const button = make('button', 'button button-icon tool-toggle');
  button.type = 'button';
  button.setAttribute('aria-label', 'Show the original');
  button.title = 'Show the original (or hold the picture)';
  button.append(createIcon('eye'));
  // What shows it: the button, the key with this code, or a finger or the mouse. Each is let go by itself alone.
  let pressed = false;
  let key: string | null = null;
  let held = false;
  let press: number | null = null; // the id of what is down on the picture, also before it holds
  let timer = 0;

  function sync(): void {
    button.setAttribute('aria-pressed', String(pressed));
    onSwitch(pressed || key !== null || held);
  }
  function endPress(): void {
    window.clearTimeout(timer);
    press = null;
    held = false;
    sync();
  }
  function letGo(): void {
    key = null;
    endPress();
  }

  button.addEventListener('click', () => { pressed = !pressed; letGo(); });
  // On the window, so after the shell, which has by then taken the presses that move the picture.
  window.addEventListener('pointerdown', (event) => {
    endPress(); // a second finger is a pinch
    if (event.defaultPrevented || !event.isPrimary || event.button !== 0 || !view.overlay.contains(event.target as Node)) return;
    if (drags && (event.target as HTMLElement).dataset.handle) return;
    press = event.pointerId;
    timer = window.setTimeout(() => { held = true; sync(); }, drags ? STILL_MS : HOLD_MS);
  }, { signal });
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(type, (event) => { if (event.pointerId === press) endPress(); }, { signal });
  }
  window.addEventListener('keydown', (event) => {
    if (event.key !== '\\' || event.repeat || isEditableTarget(event.target)) return;
    key = event.code; // its place on the keyboard: \ may need Shift or Alt, which can be let go first
    sync();
  }, { signal });
  window.addEventListener('keyup', (event) => {
    // A Mac doesn't tell of a key let go while ⌘ is down.
    if (event.code !== key && event.key !== 'Meta') return;
    key = null;
    sync();
  }, { signal });
  window.addEventListener('blur', letGo, { signal });
  window.addEventListener('contextmenu', (event) => {
    if (held) event.preventDefault(); // a long press on Android
    else letGo();
  }, { signal });

  sync();
  return { button, turnOff: () => { pressed = false; letGo(); }, close: () => { window.clearTimeout(timer); listening.abort(); } };
}

export interface Preview {
  /** Shows the picture as `change` makes it, or with null as it is. */
  show(change: Change | null): void;
  /** Shows the original while it is pressed in; for the panel's foot. */
  button: HTMLButtonElement;
  close(): void;
}

/** Shows a change over the picture before it is made. The original comes back while the picture is held down. */
export function openPreview(editor: Editor, view: View): Preview {
  const canvas = make('canvas', 'tool-preview');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  view.overlay.append(canvas);
  let change: Change | null = null;
  // The picture as the stage shows it, kept until that changes.
  let source: Pixels | null = null;
  let frame = 0;

  const original = watchOriginal(view, (shown) => {
    // Never hidden: under a finger, it has to stay for the finger's next events.
    canvas.style.opacity = shown ? '0' : '';
  });

  function readSource(context: CanvasRenderingContext2D, bitmap: ImageBitmap): Pixels {
    const { width, height } = view.overlay.getBoundingClientRect();
    const density = window.devicePixelRatio || 1;
    const most = Math.sqrt(PREVIEW_PIXELS / (width * height));
    const fits = density <= most;
    // The stage's own pixels, or as many as there may be: those rounded down, and then stretched over the stage.
    canvas.width = Math.max(1, fits ? Math.round(width * density) : Math.floor(width * most));
    canvas.height = Math.max(1, fits ? Math.round(height * density) : Math.floor(height * most));
    const across = fits ? density : canvas.width / width;
    const down = fits ? density : canvas.height / height;
    const start = view.pictureToScreen({ x: 0, y: 0 });
    const end = view.pictureToScreen({ x: bitmap.width, y: bitmap.height });
    const whole = {
      left: start.x * across, top: start.y * down, width: (end.x - start.x) * across, height: (end.y - start.y) * down,
    };
    drawPicture(canvas, context, bitmap, whole, ((end.x - start.x) / bitmap.width) * density);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  }

  function draw(): void {
    frame = 0;
    const bitmap = editor.picture()?.bitmap;
    const context = change && bitmap ? canvas.getContext('2d', { willReadFrequently: true }) : null;
    canvas.hidden = !context;
    original.button.disabled = !context;
    if (!change || !bitmap || !context) return;
    source ??= readSource(context, bitmap);
    context.putImageData(toImageData(change(source)), 0, 0);
  }
  const redraw = () => { frame ||= window.requestAnimationFrame(draw); };
  const readAgain = () => { source = null; redraw(); };
  function syncBackdrop(): void {
    const backdrop = editor.backdrop();
    canvas.style.background = backdrop.kind === 'colour' ? backdrop.colour : '';
  }

  const stops = [
    view.onViewChange(readAgain),
    editor.onChange((what) => {
      if (what === 'backdrop' || what === 'open') syncBackdrop(); // another picture starts on the checks again
      if (what !== 'backdrop' && what !== 'busy') readAgain();
    }),
  ];
  syncBackdrop();
  redraw();

  return {
    show(next) {
      change = next;
      original.turnOff();
      redraw();
    },
    button: original.button,
    close() {
      window.cancelAnimationFrame(frame);
      for (const stop of stops) stop();
      original.close();
      canvas.remove();
    },
  };
}
