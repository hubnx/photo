import { applyTable, type Levels } from '../../adjust';
import type { Tool } from '../../core/types';
import { bitmapToPixels, createFoot, createSlider, make } from '../controls';
import { changeBitmap, openPreview, type Change } from '../preview';
import { autoLight, lightStep, lightTable, type Sliders } from './ops';

const SLIDERS: [keyof Sliders, string][] = [['brightness', 'Brightness'], ['contrast', 'Contrast'], ['exposure', 'Exposure']];
/** Auto looks at a copy no longer than this: enough to find the darkest and the brightest parts. */
const AUTO_SIDE = 1024;
const NO_ROOM_FOR_AUTO = 'This browser has too little memory left for Auto. Close other tabs, then press it again.';

export const lightTool: Tool = {
  id: 'light', name: 'Light', icon: 'sun', group: 'adjust',
  open(panel, editor, view) {
    const values: Sliders = { brightness: 0, contrast: 0, exposure: 0 };
    let auto = false;
    let found: { bitmap: ImageBitmap; levels: Levels | null } | null = null;
    let change: Change | null = null;

    const root = make('div', 'tool-panel');
    const settings = make('div', 'tool-settings');
    const autoButton = make('button', 'button button-secondary tool-toggle', 'Auto');
    autoButton.type = 'button';
    autoButton.addEventListener('click', () => { auto = !auto; update(); });
    const note = make('p', 'tool-note');
    note.setAttribute('role', 'status');
    const sliders = SLIDERS.map(([key, label]) => createSlider({
      id: `light-${key}`, label, min: -100, max: 100, onChange(value) { values[key] = value; update(); },
    }));
    settings.append(autoButton, note, ...sliders.map((slider) => slider.element));
    const preview = openPreview(editor, view);
    const foot = createFoot(preview.button, { reset, apply });
    root.append(settings, foot.element);
    panel.replaceChildren(root);

    /** Auto's stretch for this picture, worked out once. */
    function levelsOf(bitmap: ImageBitmap): Levels | null {
      if (found?.bitmap !== bitmap) found = { bitmap, levels: autoLight(bitmapToPixels(bitmap, AUTO_SIDE)) };
      return found.levels;
    }

    function update(): void {
      const bitmap = editor.picture()?.bitmap;
      let levels: Levels | null = null;
      let failed = false;
      try {
        if (bitmap && auto) levels = levelsOf(bitmap);
      } catch (error) {
        console.error('light.auto_failed', error);
        auto = false; // the sliders go on without it
        failed = true;
      }
      const table = lightTable(levels, values);
      change = bitmap && table.some((to, from) => to !== from) ? (pixels) => applyTable(pixels, table) : null;
      preview.show(change);
      autoButton.disabled = !bitmap;
      autoButton.setAttribute('aria-pressed', String(auto));
      for (const slider of sliders) slider.setDisabled(!bitmap);
      note.textContent = !bitmap ? 'Open a picture to change its light.'
        : auto && !levels ? 'Auto has nothing to change: this picture already runs from black to white.' : '';
      note.hidden = note.textContent === '';
      foot.enable({ apply: change !== null, reset: Boolean(bitmap) && (auto || Object.values(values).some(Boolean)) });
      foot.showError(failed ? NO_ROOM_FOR_AUTO : null);
    }

    function reset(): void {
      auto = false;
      SLIDERS.forEach(([key], i) => { values[key] = 0; sliders[i]!.setValue(0); });
      update();
    }

    /** False when the browser has no room for the change; true also when none waits. */
    function apply(): boolean {
      const bitmap = editor.picture()?.bitmap;
      if (!bitmap || !change) return true;
      try {
        const step = lightStep(auto && levelsOf(bitmap) !== null, values);
        const result = changeBitmap(bitmap, change);
        reset(); // the picture has it now
        editor.commit(step, result);
        return true;
      } catch (error) {
        console.error('light.apply_failed', error);
        foot.showError('This picture is too large for this browser to change. Resize it first, then try again.');
        return false;
      }
    }

    // Undo and Redo leave the sliders where they are; another picture starts from zero.
    const stop = editor.onChange((what) => {
      if (what === 'open') reset();
      else if (what !== 'busy' && what !== 'backdrop') update();
    });
    update();

    const close = () => {
      apply(); // Undo takes it back in one press; lost, it would have to be set again
      stop();
      preview.close();
    };
    return Object.assign(close, { finish: apply });
  },
};
