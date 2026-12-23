import './crop.css';
import { isPixelated } from '../../core/draw';
import type { Tool } from '../../core/types';
import { createIcon } from '../../shell/icon';
import { createFoot, createSlider, make, TOO_LARGE } from '../controls';
import { watchOriginal } from '../preview';
import {
  cropResult, dragFrame, drawResult, fitFrame, frameBox, largestFrame, turnFrame, turnMatrix, turnResult, typeFrame,
  wholeFrame,
  type Frame, type Handle, type Result, type Size, type Turn,
} from './ops';

/** The shapes on offer. A pair of numbers stands upright or lies, as the picture does; pressed again it turns. */
const SHAPES: { name: string; pair?: [number, number] }[] = [
  { name: 'Free' }, { name: 'Original' }, { name: 'Square' },
  { name: '16:9', pair: [16, 9] }, { name: '4:3', pair: [4, 3] }, { name: '3:2', pair: [3, 2] },
];
const NUMBERS = [['left', 'Left'], ['top', 'Top'], ['width', 'Width'], ['height', 'Height']] as const;
const TURNS: [Turn, string, string][] = [
  ['left', 'Rotate left', 'rotate-ccw'], ['right', 'Rotate right', 'rotate-cw'],
  ['flip-across', 'Flip horizontal', 'flip-horizontal-2'], ['flip-down', 'Flip vertical', 'flip-vertical-2'],
];
// The corners last, so that on a small frame they lie over the sides.
const HANDLES: Handle[] = ['n', 'e', 's', 'w', 'nw', 'ne', 'sw', 'se'];
/** How far a press moves before it is a drag, in CSS pixels. */
const DRAG_PX = 4;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export const cropTool: Tool = {
  id: 'crop', name: 'Crop', icon: 'crop', group: 'canvas',
  open(panel, editor, view) {
    let shape = 0;
    let upright = false;
    let degrees = 0;
    // The frame as the person set it. What shows is this one, drawn in where the turned picture leaves less room.
    let wanted: Frame = { x: 0, y: 0, halfWidth: 0, halfHeight: 0 };
    let drag: { id: number; before: Frame; from: Frame; handle: Handle; x: number; y: number; moved: boolean } | null = null;
    let showsOriginal = false;
    let nextDraw = 0;

    // --- The panel ---
    const root = make('div', 'tool-panel');
    const settings = make('div', 'tool-settings');
    const shapes = make('div', 'crop-shapes');
    shapes.setAttribute('role', 'group');
    shapes.setAttribute('aria-label', 'Shape');
    const shapeButtons = SHAPES.map((_, i) => {
      const button = make('button', 'button button-secondary tool-toggle');
      button.type = 'button';
      button.addEventListener('click', () => pickShape(i));
      return button;
    });
    shapes.append(...shapeButtons);
    const straighten = createSlider({
      id: 'crop-straighten', label: 'Straighten', min: -45, max: 45, step: 0.1, unit: '°', onChange(value) { degrees = value; update(); },
    });
    const turns = make('div', 'crop-turns');
    const turnButtons = TURNS.map(([turn, name, icon]) => {
      const button = make('button', 'button button-secondary');
      button.type = 'button';
      button.setAttribute('aria-label', name);
      button.title = name;
      button.append(createIcon(icon), make('span', '', name));
      button.addEventListener('click', () => turnPicture(turn, name));
      return button;
    });
    turns.append(...turnButtons);
    const note = make('p', 'tool-note');
    note.setAttribute('role', 'status');
    const numbers = make('div', 'crop-numbers');
    numbers.setAttribute('role', 'group');
    numbers.setAttribute('aria-label', 'Position and size in pixels');
    const numberInputs = NUMBERS.map(([side, name]) => {
      const label = make('label', 'crop-number', name);
      const box = make('span', 'tool-number');
      const input = make('input', '');
      input.type = 'number';
      input.min = side === 'left' || side === 'top' ? '0' : '1';
      // Once the person goes on, not at each digit: 2 on the way to 250 would be a frame of two pixels.
      input.addEventListener('change', () => typeNumber(side, input.value));
      box.append(input);
      label.append(box);
      numbers.append(label);
      return input;
    });
    settings.append(note, shapes, straighten.element, turns, numbers);

    // --- Over the picture ---
    const stage = make('div', 'crop-view');
    const turned = make('canvas', 'crop-turned');
    turned.setAttribute('aria-hidden', 'true');
    const shade = make('div', 'crop-shade');
    const hole = make('div', 'crop-hole');
    shade.append(hole);
    const frame = make('div', 'crop-frame');
    frame.tabIndex = 0;
    frame.setAttribute('role', 'application');
    frame.append(...HANDLES.map((handle) => {
      const element = make('div', 'crop-handle');
      element.dataset.handle = handle;
      return element;
    }));
    stage.append(turned, shade, frame);
    view.overlay.append(stage);

    const original = watchOriginal(view, (shown) => {
      showsOriginal = shown;
      stage.style.opacity = shown ? '0' : ''; // never hidden: it has to stay under a finger for the finger's next events
    }, true);
    const foot = createFoot(original.button, { reset, apply });
    root.append(settings, foot.element);
    panel.replaceChildren(root);

    const sizeNow = (): Size | null => {
      const bitmap = editor.picture()?.bitmap;
      return bitmap ? { width: bitmap.width, height: bitmap.height } : null;
    };
    function ratioOf(size: Size): number | null {
      const { name, pair } = SHAPES[shape]!;
      if (pair) return upright ? pair[1] / pair[0] : pair[0] / pair[1];
      return name === 'Free' ? null : name === 'Square' ? 1 : size.width / size.height;
    }
    const boxOf = (size: Size, of = wanted) => frameBox(fitFrame(of, size, degrees), size, degrees);
    /** Whether something is cut off beyond what the angle takes. */
    function isCropped(size: Size): boolean {
      const [box, most] = [boxOf(size), boxOf(size, largestFrame(size))];
      return box.width < most.width || box.height < most.height;
    }

    function update(): void {
      original.turnOff();
      const size = sizeNow();
      const box = size && boxOf(size);
      const waits = size !== null && (degrees !== 0 || isCropped(size));
      note.textContent = box ? `${box.width} × ${box.height} px` : 'Open a picture to crop it.';
      SHAPES.forEach(({ name, pair }, i) => {
        const button = shapeButtons[i]!;
        button.textContent = pair && upright ? `${pair[1]}:${pair[0]}` : name;
        button.setAttribute('aria-pressed', String(i === shape));
        button.disabled = !size;
      });
      for (const button of turnButtons) button.disabled = !size;
      NUMBERS.forEach(([side], i) => {
        const input = numberInputs[i]!;
        input.value = input.defaultValue = box ? String(Math.round(box[side])) : '';
        input.disabled = !size;
      });
      straighten.setDisabled(!size);
      original.button.disabled = !waits;
      foot.enable({ apply: waits, reset: waits || shape !== 0 });
      foot.showError(null);
      if (box) frame.setAttribute('aria-label', `Crop frame, ${box.width} by ${box.height} pixels. Arrow keys move it, and with Alt they change its size.`);
      place();
    }

    /** Puts the frame where it lies on the stage. */
    function place(): void {
      const size = sizeNow();
      stage.hidden = !size;
      turned.hidden = degrees === 0;
      if (!size) return;
      const box = boxOf(size);
      const from = view.pictureToScreen({ x: box.left, y: box.top });
      const to = view.pictureToScreen({ x: box.left + box.width, y: box.top + box.height });
      for (const { style } of [hole, frame]) {
        style.left = `${from.x}px`;
        style.top = `${from.y}px`;
        style.width = `${to.x - from.x}px`;
        style.height = `${to.y - from.y}px`;
      }
      if (degrees !== 0) nextDraw ||= window.requestAnimationFrame(drawTurned);
    }

    /** Draws the turned picture over the stage's own, in the same place. */
    function drawTurned(): void {
      nextDraw = 0;
      const bitmap = editor.picture()?.bitmap;
      const context = turned.getContext('2d');
      if (!bitmap || !context) return;
      const density = window.devicePixelRatio || 1;
      const { width, height } = view.overlay.getBoundingClientRect();
      turned.width = Math.max(1, Math.round(width * density));
      turned.height = Math.max(1, Math.round(height * density));
      const start = view.pictureToScreen({ x: 0, y: 0 });
      const end = view.pictureToScreen({ x: bitmap.width, y: bitmap.height });
      const across = ((end.x - start.x) / bitmap.width) * density;
      const down = ((end.y - start.y) / bitmap.height) * density;
      const [a, b, c, d, e, f] = turnMatrix(bitmap, degrees);
      // The stage's own ground around it. Its clear parts show the canvas's background: the checks, or the backdrop.
      context.fillStyle = window.getComputedStyle(turned).getPropertyValue('--surface').trim();
      context.fillRect(0, 0, turned.width, turned.height);
      context.setTransform(across * a, down * b, across * c, down * d, across * e + start.x * density, down * f + start.y * density);
      context.clearRect(0, 0, bitmap.width, bitmap.height);
      context.imageSmoothingEnabled = !isPixelated(across);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0);
    }
    function syncBackdrop(): void {
      const backdrop = editor.backdrop();
      turned.style.background = backdrop.kind === 'colour' ? backdrop.colour : '';
    }

    // --- What the person does ---
    /** The whole picture again, lying straight, in no shape. */
    function reset(): void {
      const size = sizeNow();
      drag = null;
      shape = 0;
      degrees = 0;
      straighten.setValue(0);
      if (size) wanted = largestFrame(size);
      update();
    }
    function pickShape(next: number): void {
      const size = sizeNow();
      if (!size) return;
      if (next === shape && SHAPES[next]!.pair) upright = !upright;
      shape = next;
      const ratio = ratioOf(size);
      if (ratio !== null) wanted = largestFrame(size, ratio);
      update();
    }

    function typeNumber(side: typeof NUMBERS[number][0], typed: string): void {
      const size = sizeNow();
      if (size && typed !== '') wanted = typeFrame(fitFrame(wanted, size, degrees), side, Number(typed), ratioOf(size), size, degrees);
      update(); // the boxes then say what came of it
    }
    /** Takes a number still being typed: a shortcut, or a press on the frame, comes before its box says that it changed. */
    function takeTyped(): void {
      const i = numberInputs.findIndex((input) => input.value !== input.defaultValue);
      if (i >= 0) typeNumber(NUMBERS[i]![0], numberInputs[i]!.value);
    }

    /** Makes a result one step. False when the browser has no room for it. */
    function commit(step: string, result: Result): boolean {
      try {
        editor.commit(step, drawResult(editor.picture()!.bitmap, result));
        return true;
      } catch (error) {
        console.error('crop.apply_failed', error);
        foot.showError(TOO_LARGE);
        return false;
      }
    }
    function apply(): boolean {
      takeTyped();
      const size = sizeNow();
      if (!size || (degrees === 0 && !isCropped(size))) return true;
      const step = [isCropped(size) && 'Crop', degrees !== 0 && `Straighten ${degrees > 0 ? '+' : ''}${degrees}°`].filter(Boolean).join(', ');
      return commit(step, cropResult(fitFrame(wanted, size, degrees), size, degrees));
    }
    /** Turns the picture at once; the frame and the angle that wait turn with it. */
    function turnPicture(turn: Turn, name: string): void {
      const size = sizeNow();
      if (!size) return;
      const next = turnFrame(wholeFrame(wanted, size, degrees), degrees, turn);
      const chosen = { shape, upright: turn === 'left' || turn === 'right' ? !upright : upright };
      if (!commit(name, turnResult(size, turn))) return;
      ({ shape, upright } = chosen);
      wanted = next.frame;
      degrees = next.degrees;
      straighten.setValue(degrees);
      update();
    }

    const listening = new AbortController();
    const { signal } = listening;
    // On the window, so after the shell, which has by then taken the presses that move the picture.
    window.addEventListener('pointerdown', (event) => {
      if (drag) { // a second finger: a pinch, and what the first one did was its beginning
        wanted = drag.before;
        drag = null;
        update();
        return;
      }
      const size = sizeNow();
      if (!size || event.defaultPrevented || !event.isPrimary || event.button !== 0 || !frame.contains(event.target as Node)) return;
      takeTyped();
      const handle = ((event.target as HTMLElement).dataset.handle ?? 'move') as Handle;
      drag = { id: event.pointerId, before: wanted, from: fitFrame(wanted, size, degrees), handle, x: event.clientX, y: event.clientY, moved: false };
    }, { signal });
    window.addEventListener('pointermove', (event) => {
      const size = sizeNow();
      if (!size || event.pointerId !== drag?.id || showsOriginal) return;
      const by = { x: event.clientX - drag.x, y: event.clientY - drag.y };
      drag.moved ||= Math.hypot(by.x, by.y) >= DRAG_PX;
      if (!drag.moved) return;
      const [from, to] = [view.screenToPicture({ x: 0, y: 0 }), view.screenToPicture(by)];
      wanted = dragFrame(drag.from, drag.handle, to.x - from.x, to.y - from.y, ratioOf(size), size, degrees);
      update();
    }, { signal });
    for (const type of ['pointerup', 'pointercancel'] as const) {
      window.addEventListener(type, (event) => { if (event.pointerId === drag?.id) drag = null; }, { signal });
    }
    window.addEventListener('blur', () => { drag = null; }, { signal });
    frame.addEventListener('keydown', (event) => {
      const size = sizeNow();
      const way = ARROWS[event.key];
      if (!size || !way || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      const ratio = ratioOf(size);
      const handle = !event.altKey ? 'move' : ratio !== null ? 'se' : way[0] ? 'e' : 's';
      const far = event.shiftKey ? 10 : 1;
      wanted = dragFrame(fitFrame(wanted, size, degrees), handle, way[0] * far, way[1] * far, ratio, size, degrees);
      update();
    });

    const stops = [
      view.onViewChange(place),
      editor.onChange((what) => {
        if (what === 'backdrop' || what === 'open') syncBackdrop(); // another picture starts on the checks again
        // Also after an Undo: a frame that waited in the chosen shape would cut the picture again on leaving.
        if (what !== 'backdrop' && what !== 'busy') startPicture();
      }),
    ];
    function startPicture(): void {
      const size = sizeNow();
      upright = size !== null && size.height > size.width;
      reset();
    }
    syncBackdrop();
    startPicture();

    const close = () => {
      window.cancelAnimationFrame(nextDraw);
      for (const stop of stops) stop();
      listening.abort();
      original.close();
      stage.remove();
    };
    return Object.assign(close, { finish: apply });
  },
};
