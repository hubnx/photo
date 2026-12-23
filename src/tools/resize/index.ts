import '../controls.css';
import './resize.css';
import type { Editor, Tool } from '../../core/types';
import {
  ANCHORS, anchorOffset, canvasStepName, editTargetSize, fromPixels, lockedPixels,
  resampleSteps, resizeStepName, sideError,
  type AnchorId, type PixelSize, type ResizeAxis, type ResizeMode, type ResizeUnit,
} from './math';

let nextId = 1;

export function resampleBitmap(bitmap: ImageBitmap, width: number, height: number): ImageBitmap {
  let source: CanvasImageSource = bitmap;
  let canvas: OffscreenCanvas | null = null;
  for (const step of resampleSteps(bitmap.width, bitmap.height, width, height)) {
    const next = new OffscreenCanvas(step.width, step.height);
    const context = next.getContext('2d');
    if (!context) throw new Error('resize: no 2D canvas');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, step.width, step.height);
    if (canvas) { canvas.width = 0; canvas.height = 0; }
    canvas = next;
    source = next;
  }
  return canvas!.transferToImageBitmap();
}

export function resizeCanvasBitmap(
  bitmap: ImageBitmap, width: number, height: number, anchor: AnchorId,
): ImageBitmap {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('resize: no 2D canvas');
  const { x, y } = anchorOffset(bitmap.width, bitmap.height, width, height, anchor);
  context.drawImage(bitmap, x, y);
  return canvas.transferToImageBitmap();
}

function wireRadios<T extends string>(
  group: Element, onPick: (value: T) => void, move?: (key: string, current: number) => number | null,
) {
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
  for (const button of buttons) button.addEventListener('click', () => onPick(button.dataset.value as T));
  group.addEventListener('keydown', (event) => {
    const key = (event as KeyboardEvent).key;
    const current = buttons.findIndex((button) => button.getAttribute('aria-checked') === 'true');
    const next = move ? move(key, current)
      : key === 'ArrowRight' || key === 'ArrowDown' ? (current + 1) % buttons.length
      : key === 'ArrowLeft' || key === 'ArrowUp' ? (current - 1 + buttons.length) % buttons.length : null;
    if (next === null) return;
    event.preventDefault();
    onPick(buttons[next]!.dataset.value as T);
    buttons[next]!.focus();
  });
  return (selected: T, disabled: boolean) => {
    for (const button of buttons) {
      const active = button.dataset.value === selected;
      button.setAttribute('aria-checked', String(active));
      button.tabIndex = active ? 0 : -1;
      button.disabled = disabled;
    }
  };
}

const fieldHtml = (axis: string, label: string, id: number) =>
  `<div class="resize-group" data-field="${axis}"><div class="resize-field-head">` +
  `<label class="resize-label" for="resize-${axis}-${id}">${label}</label>` +
  `<span class="resize-field-error" id="resize-${axis}-err-${id}" role="alert" hidden></span></div>` +
  `<div class="resize-field"><input id="resize-${axis}-${id}" type="number" inputmode="decimal">` +
  `<span class="resize-unit" aria-hidden="true"></span></div></div>`;

const ANCHOR_DELTA: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

export const resizeTool: Tool = {
  id: 'resize', name: 'Resize', icon: 'Scaling', group: 'canvas',
  open(panel: HTMLElement, editor: Editor): () => void {
    const id = nextId++;
    let mode: ResizeMode = 'resize', unit: ResizeUnit = 'px', locked = true;
    let anchor: AnchorId = 'center', lastBitmap: ImageBitmap | null = null, runError: string | null = null;
    let target: PixelSize | null = null;

    panel.innerHTML = `<form class="resize-panel tool-panel" novalidate><div class="resize-content tool-settings">
      <p class="resize-empty">Open a picture to resize it.</p>
      <div class="resize-row"><div class="resize-segmented" role="radiogroup" aria-label="Resize mode" data-group="mode">
        <button type="button" class="resize-segment" role="radio" data-value="resize">Resize</button>
        <button type="button" class="resize-segment" role="radio" data-value="canvas">Canvas size</button>
      </div>
      <div class="resize-segmented" role="radiogroup" aria-label="Units" data-group="unit">
        <button type="button" class="resize-segment" role="radio" data-value="px" aria-label="Pixels">px</button>
        <button type="button" class="resize-segment" role="radio" data-value="%" aria-label="Percent">%</button>
      </div></div>
      <div class="resize-row">${fieldHtml('width', 'Width', id)}${fieldHtml('height', 'Height', id)}</div>
      <label class="resize-lock"><input type="checkbox" checked><span>Keep proportions</span></label>
      <div class="resize-preview"><span class="resize-label">New size</span><span data-preview></span></div>
      <div class="resize-group" data-anchor-wrap>
        <p class="resize-label" id="resize-anchor-${id}">Anchor</p>
        <div class="resize-anchor-grid" role="radiogroup" aria-labelledby="resize-anchor-${id}">
          ${ANCHORS.map((a) => `<button type="button" class="resize-anchor" role="radio" data-value="${a.id}" aria-label="${a.label}" title="${a.label}"></button>`).join('')}
        </div>
      </div>
    </div><div class="resize-foot tool-foot">
      <p class="resize-error" role="alert" hidden></p>
      <button type="submit" class="button button-main resize-submit"></button>
    </div></form>`;

    const q = <T extends Element>(sel: string) => panel.querySelector<T>(sel)!;
    const form = q<HTMLFormElement>('form');
    const emptyNote = q<HTMLElement>('.resize-empty');
    const unitGroup = q<HTMLElement>('[data-group="unit"]');
    const lockLabel = q<HTMLElement>('.resize-lock');
    const lockInput = q<HTMLInputElement>('.resize-lock input');
    const previewRow = q<HTMLElement>('.resize-preview');
    const previewValue = q<HTMLElement>('[data-preview]');
    const anchorWrap = q<HTMLElement>('[data-anchor-wrap]');
    const errorNote = q<HTMLElement>('.resize-error');
    const submitButton = q<HTMLButtonElement>('.resize-submit');

    const getField = (axis: 'width' | 'height', label: string) => {
      const wrap = q<HTMLElement>(`[data-field="${axis}"]`);
      return {
        label, input: wrap.querySelector<HTMLInputElement>('input')!,
        box: wrap.querySelector<HTMLElement>('.resize-field')!,
        unitEl: wrap.querySelector<HTMLElement>('.resize-unit')!,
        errorEl: wrap.querySelector<HTMLElement>('.resize-field-error')!,
      };
    };
    const widthField = getField('width', 'Width'), heightField = getField('height', 'Height');
    const activeUnit = (): ResizeUnit => (mode === 'resize' ? unit : 'px');

    const syncMode = wireRadios<ResizeMode>(q('[data-group="mode"]'), (next) => {
      if (next !== mode) { mode = next; runError = null; resetInputs(); render(); }
    });
    const syncUnit = wireRadios<ResizeUnit>(unitGroup, (next) => {
      if (next === unit) return;
      unit = next;
      const bitmap = editor.picture()?.bitmap;
      if (bitmap) writeFields(bitmap);
      runError = null;
      render();
    });
    const syncAnchor = wireRadios<AnchorId>(q('.resize-anchor-grid'), (next) => { anchor = next; render(); },
      (key, current) => {
        const move = ANCHOR_DELTA[key];
        return move ? ((Math.floor(current / 3) + move[1] + 3) % 3) * 3 + ((current % 3) + move[0] + 3) % 3 : null;
      });

    const onSideInput = (edited: typeof widthField, other: typeof widthField, axis: ResizeAxis) => () => {
      runError = null;
      const bitmap = editor.picture()?.bitmap;
      if (bitmap && target) {
        const result = editTargetSize(target, bitmap, {
          axis, rawValue: edited.input.value, unit: activeUnit(), locked: mode === 'resize' && locked,
        });
        target = result.target;
        if (result.updatedOther) {
          const otherAxis: ResizeAxis = axis === 'width' ? 'height' : 'width';
          other.input.value = String(fromPixels(target[otherAxis], bitmap[otherAxis], activeUnit()));
        }
      }
      render();
    };
    widthField.input.addEventListener('input', onSideInput(widthField, heightField, 'width'));
    heightField.input.addEventListener('input', onSideInput(heightField, widthField, 'height'));
    lockInput.addEventListener('change', () => {
      locked = lockInput.checked;
      const bitmap = editor.picture()?.bitmap;
      if (mode === 'resize' && locked && bitmap && target && target.width > 0) {
        target = { width: target.width, height: lockedPixels(target.width, bitmap.width, bitmap.height) };
        heightField.input.value = String(fromPixels(target.height, bitmap.height, activeUnit()));
      }
      render();
    });

    function writeFields(bitmap: ImageBitmap): void {
      if (!target) return;
      const u = activeUnit();
      widthField.input.value = String(fromPixels(target.width, bitmap.width, u));
      heightField.input.value = String(fromPixels(target.height, bitmap.height, u));
    }

    function resetInputs(): void {
      const bitmap = editor.picture()?.bitmap;
      target = bitmap ? { width: bitmap.width, height: bitmap.height } : null;
      if (bitmap) writeFields(bitmap);
      else { widthField.input.value = ''; heightField.input.value = ''; }
    }

    function syncField(field: typeof widthField, u: ResizeUnit, disabled: boolean, err: string | null) {
      field.unitEl.textContent = u;
      field.input.step = u === 'px' ? '1' : 'any';
      field.input.disabled = disabled;
      field.input.setAttribute('aria-label', `${field.label} in ${u === 'px' ? 'pixels' : 'percent'}`);
      field.errorEl.hidden = err === null;
      field.errorEl.textContent = err ?? '';
      if (err) {
        field.box.dataset.invalid = 'true';
        field.input.setAttribute('aria-invalid', 'true');
        field.input.setAttribute('aria-describedby', field.errorEl.id);
      } else {
        delete field.box.dataset.invalid;
        field.input.removeAttribute('aria-invalid');
        field.input.removeAttribute('aria-describedby');
      }
    }

    function render(): void {
      const bitmap = editor.picture()?.bitmap ?? null, noPicture = bitmap === null, isResize = mode === 'resize';
      emptyNote.hidden = !noPicture;
      syncMode(mode, noPicture);
      unitGroup.hidden = !isResize;
      syncUnit(unit, noPicture);
      lockLabel.hidden = !isResize;
      lockInput.checked = locked;
      lockInput.disabled = noPicture;
      anchorWrap.hidden = isResize;
      syncAnchor(anchor, noPicture);

      const wErr = target ? sideError(target.width) : null, hErr = target ? sideError(target.height) : null;
      syncField(widthField, activeUnit(), noPicture, wErr);
      syncField(heightField, activeUnit(), noPicture, hErr);

      const showPreview = Boolean(target && isResize && unit === '%' && !wErr && !hErr);
      previewRow.hidden = !showPreview;
      previewValue.textContent = showPreview && target ? `${target.width} \u00d7 ${target.height} px` : '';
      errorNote.hidden = runError === null;
      errorNote.textContent = runError ?? '';

      const changed = Boolean(bitmap && target && !wErr && !hErr && (target.width !== bitmap.width || target.height !== bitmap.height));
      submitButton.textContent = isResize ? 'Resize' : 'Resize canvas';
      submitButton.disabled = !changed;
      submitButton.dataset.primary = changed ? 'true' : 'false';
    }

    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const bitmap = editor.picture()?.bitmap;
      if (!bitmap || !target || sideError(target.width) || sideError(target.height)) return;
      if (target.width === bitmap.width && target.height === bitmap.height) return;
      runError = null;
      try {
        const next = mode === 'resize'
          ? resampleBitmap(bitmap, target.width, target.height)
          : resizeCanvasBitmap(bitmap, target.width, target.height, anchor);
        editor.commit(mode === 'resize' ? resizeStepName(target.width, target.height) : canvasStepName(target.width, target.height), next);
      } catch (error) {
        console.error('resize.apply_failed', error);
        runError = 'Could not resize to this size. Try a smaller size.';
        render();
      }
    });

    const syncFromEditor = () => {
      const next = editor.picture()?.bitmap ?? null;
      if (next !== lastBitmap) { lastBitmap = next; runError = null; resetInputs(); }
      render();
    };
    const stopEditor = editor.onChange(syncFromEditor);
    syncFromEditor();
    return () => { stopEditor(); panel.replaceChildren(); };
  },
};
