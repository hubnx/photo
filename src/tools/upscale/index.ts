import '../controls.css';
import './upscale.css';
import { modelsAreBundled } from '@hubnx/picture-models';
import { CircleAlert, TriangleAlert, createElement, type IconNode } from 'lucide';
import type { Editor, Tool } from '../../core/types';
import {
  DEFAULT_UPSCALE_FACTOR,
  DOWNLOAD_SIZE_TEXT,
  UPSCALE_FACTORS,
  formatUpscaleSize,
  memoryWarning,
  type UpscaleFactor,
} from './model';
import { createUpscaleSession } from './runner';

function iconElement(node: IconNode, className: string): SVGElement {
  return createElement(node, {
    width: 16,
    height: 16,
    'stroke-width': 2,
    'aria-hidden': 'true',
    focusable: 'false',
    class: className,
  });
}

// Remembered for the page session so reopening the panel after the first run omits the download notice.
let downloadedInSession = false;
let nextLabelId = 1;

export interface UpscaleToolOptions {
  /** Overrides session download state (used by tests for clean isolation). */
  initialDownloaded?: boolean;
}

/** Creates the Upscale tool panel instance. */
export function createUpscaleTool(options: UpscaleToolOptions = {}): Tool {
  let hasDownloaded = options.initialDownloaded ?? downloadedInSession;

  return {
    id: 'upscale',
    name: 'Upscale',
    icon: 'ImageUpscale',
    group: 'jobs',
    open(panel: HTMLElement, editor: Editor): () => void {
      let factor: UpscaleFactor = DEFAULT_UPSCALE_FACTOR;
      let lastBitmap: ImageBitmap | null = editor.picture()?.bitmap ?? null;

      const root = document.createElement('div');
      root.className = 'upscale-panel tool-panel';

      const content = document.createElement('div');
      content.className = 'upscale-content tool-settings';

      const intro = document.createElement('p');
      intro.className = 'upscale-intro';
      intro.textContent = 'Make a picture sharper and larger.';

      const emptyNote = document.createElement('p');
      emptyNote.className = 'upscale-empty';
      emptyNote.textContent = 'Open a picture to upscale it.';

      // Scale segmented control (2× · 4×)
      const scaleGroup = document.createElement('div');
      scaleGroup.className = 'upscale-group';

      const scaleLabelId = `upscale-scale-label-${nextLabelId++}`;
      const scaleLabel = document.createElement('p');
      scaleLabel.id = scaleLabelId;
      scaleLabel.className = 'upscale-label';
      scaleLabel.textContent = 'Scale';

      const segmented = document.createElement('div');
      segmented.className = 'upscale-segmented';
      segmented.setAttribute('role', 'radiogroup');
      segmented.setAttribute('aria-labelledby', scaleLabelId);

      const segmentButtons = new Map<UpscaleFactor, HTMLButtonElement>();
      for (const candidate of UPSCALE_FACTORS) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'upscale-segment';
        button.dataset.factor = String(candidate);
        button.setAttribute('role', 'radio');
        button.textContent = `${candidate}×`;
        segmentButtons.set(candidate, button);
        segmented.append(button);
      }

      scaleGroup.append(scaleLabel, segmented);

      // Output size row
      const sizeRow = document.createElement('div');
      sizeRow.className = 'upscale-size';

      const sizeLabel = document.createElement('span');
      sizeLabel.className = 'upscale-size-label';
      sizeLabel.textContent = 'New size';

      const sizeValue = document.createElement('span');
      sizeValue.className = 'upscale-size-value';

      sizeRow.append(sizeLabel, sizeValue);

      // Memory warning (> 64 megapixels)
      const warningBox = document.createElement('div');
      warningBox.className = 'upscale-warning';
      warningBox.setAttribute('role', 'status');
      warningBox.setAttribute('aria-live', 'polite');
      warningBox.hidden = true;

      const warningRow = document.createElement('div');
      warningRow.className = 'upscale-warning-row';
      const warningText = document.createElement('p');
      warningText.className = 'upscale-warning-text';
      warningRow.append(iconElement(TriangleAlert, 'upscale-warning-icon'), warningText);

      const warningUse2xButton = document.createElement('button');
      warningUse2xButton.type = 'button';
      warningUse2xButton.className = 'button upscale-warning-action';
      warningUse2xButton.textContent = 'Use 2× instead';
      warningUse2xButton.hidden = true;

      warningBox.append(warningRow, warningUse2xButton);

      // Error box
      const errorBox = document.createElement('div');
      errorBox.className = 'upscale-error';
      errorBox.setAttribute('role', 'alert');
      errorBox.hidden = true;

      const errorRow = document.createElement('div');
      errorRow.className = 'upscale-error-row';
      const errorText = document.createElement('p');
      errorText.className = 'upscale-error-text';
      errorRow.append(iconElement(CircleAlert, 'upscale-error-icon'), errorText);

      const errorUse2xButton = document.createElement('button');
      errorUse2xButton.type = 'button';
      errorUse2xButton.className = 'button button-secondary upscale-error-action';
      errorUse2xButton.textContent = 'Use 2× instead';
      errorUse2xButton.hidden = true;

      errorBox.append(errorRow, errorUse2xButton);

      content.append(intro, emptyNote, scaleGroup, sizeRow, warningBox, errorBox);

      // Foot: download size line, progress bar, main Upscale button + Cancel
      const foot = document.createElement('div');
      foot.className = 'upscale-foot tool-foot';

      const downloadNote = document.createElement('p');
      downloadNote.className = 'upscale-download-note';
      downloadNote.textContent = DOWNLOAD_SIZE_TEXT;

      const progressBar = document.createElement('div');
      progressBar.className = 'upscale-progress';
      progressBar.setAttribute('role', 'progressbar');
      progressBar.setAttribute('aria-label', 'Upscale progress');
      progressBar.setAttribute('aria-valuemin', '0');
      progressBar.setAttribute('aria-valuemax', '100');
      progressBar.hidden = true;

      const progressFill = document.createElement('div');
      progressFill.className = 'upscale-progress-fill';
      progressBar.append(progressFill);

      const actions = document.createElement('div');
      actions.className = 'upscale-actions';

      const submitButton = document.createElement('button');
      submitButton.type = 'button';
      submitButton.className = 'button button-main upscale-submit';
      submitButton.textContent = 'Upscale';

      const cancelButton = document.createElement('button');
      cancelButton.type = 'button';
      cancelButton.className = 'button button-secondary upscale-cancel';
      cancelButton.textContent = 'Cancel';
      cancelButton.hidden = true;

      actions.append(submitButton, cancelButton);
      foot.append(downloadNote, progressBar, actions);
      root.append(content, foot);
      panel.replaceChildren(root);

      const session = createUpscaleSession(editor, {
        initialDownloaded: hasDownloaded,
        onDownloaded() {
          hasDownloaded = true;
          if (options.initialDownloaded === undefined) {
            downloadedInSession = true;
          }
        },
        onStateChange() {
          render();
        },
      });

      function setFactor(nextFactor: UpscaleFactor, moveFocus = false): void {
        if (session.state().running) return;
        factor = nextFactor;
        session.clearError();
        session.markWaiting();
        render();
        if (moveFocus) {
          segmentButtons.get(nextFactor)?.focus();
        }
      }

      function render(): void {
        const picture = editor.picture();
        const state = session.state();

        intro.hidden = state.hasDownloaded;
        emptyNote.hidden = picture !== null;
        downloadNote.hidden = modelsAreBundled() || state.hasDownloaded;

        for (const candidate of UPSCALE_FACTORS) {
          const button = segmentButtons.get(candidate)!;
          const selected = factor === candidate;
          button.setAttribute('aria-checked', String(selected));
          button.tabIndex = selected ? 0 : -1;
          button.disabled = state.running;
        }

        if (picture) {
          const { width, height } = picture.bitmap;
          sizeRow.hidden = false;
          sizeValue.textContent = formatUpscaleSize(width, height, factor);

          const warning = memoryWarning(width, height, factor);
          if (warning) {
            warningBox.hidden = false;
            warningText.textContent = warning.message;
            warningUse2xButton.hidden = !warning.offer2x;
            warningUse2xButton.disabled = state.running;
          } else {
            warningBox.hidden = true;
            warningText.textContent = '';
            warningUse2xButton.hidden = true;
          }
        } else {
          sizeRow.hidden = true;
          sizeValue.textContent = '';
          warningBox.hidden = true;
          warningText.textContent = '';
          warningUse2xButton.hidden = true;
        }

        if (state.error && !state.running) {
          errorBox.hidden = false;
          errorText.textContent = state.error.message;
          errorUse2xButton.hidden = !state.error.offer2x;
        } else {
          errorBox.hidden = true;
          errorText.textContent = '';
          errorUse2xButton.hidden = true;
        }

        if (state.running && state.progress) {
          progressBar.hidden = false;
          if (state.progress.ratio !== null) {
            const percent = Math.round(state.progress.ratio * 100);
            progressBar.dataset.indeterminate = 'false';
            progressBar.setAttribute('aria-valuenow', String(percent));
            progressFill.style.width = `${percent}%`;
          } else {
            progressBar.dataset.indeterminate = 'true';
            progressBar.removeAttribute('aria-valuenow');
            progressFill.style.width = '';
          }

          submitButton.disabled = true;
          submitButton.textContent = state.progress.message;
          submitButton.classList.add('button-main');
          submitButton.classList.remove('button-secondary');
          submitButton.dataset.primary = 'false';

          cancelButton.hidden = false;
          cancelButton.disabled = false;
        } else {
          progressBar.hidden = true;
          progressBar.removeAttribute('aria-valuenow');
          progressFill.style.width = '';

          const canRun = picture !== null;
          const justCompleted = canRun && state.completedBitmap === picture.bitmap;
          const isWaiting = canRun && !justCompleted;
          submitButton.disabled = !canRun;
          submitButton.textContent = 'Upscale';
          submitButton.classList.toggle('button-main', !justCompleted);
          submitButton.classList.toggle('button-secondary', justCompleted);
          submitButton.dataset.primary = isWaiting ? 'true' : 'false';

          cancelButton.hidden = true;
        }
      }

      const onSegmentClick = (candidate: UpscaleFactor) => () => {
        setFactor(candidate);
      };

      const onSegmentedKeyDown = (event: KeyboardEvent) => {
        if (session.state().running) return;
        if (
          event.key === 'ArrowRight' ||
          event.key === 'ArrowDown' ||
          event.key === 'ArrowLeft' ||
          event.key === 'ArrowUp'
        ) {
          event.preventDefault();
          const currentIndex = UPSCALE_FACTORS.indexOf(factor);
          const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
          const nextIndex = (currentIndex + step + UPSCALE_FACTORS.length) % UPSCALE_FACTORS.length;
          const nextFactor = UPSCALE_FACTORS[nextIndex] ?? DEFAULT_UPSCALE_FACTOR;
          setFactor(nextFactor, true);
        }
      };

      const onUse2xClick = () => setFactor(2, true);
      const onSubmitClick = () => {
        void session.run(factor);
      };
      const onCancelClick = () => {
        session.cancel();
      };

      const segmentListeners: Array<[HTMLButtonElement, () => void]> = [];
      for (const candidate of UPSCALE_FACTORS) {
        const button = segmentButtons.get(candidate)!;
        const handler = onSegmentClick(candidate);
        button.addEventListener('click', handler);
        segmentListeners.push([button, handler]);
      }

      segmented.addEventListener('keydown', onSegmentedKeyDown);
      warningUse2xButton.addEventListener('click', onUse2xClick);
      errorUse2xButton.addEventListener('click', onUse2xClick);
      submitButton.addEventListener('click', onSubmitClick);
      cancelButton.addEventListener('click', onCancelClick);

      const stopEditor = editor.onChange(() => {
        const nextBitmap = editor.picture()?.bitmap ?? null;
        if (nextBitmap !== lastBitmap) {
          lastBitmap = nextBitmap;
          session.clearError();
        }
        render();
      });

      render();

      return () => {
        stopEditor();
        session.dispose();
        for (const [button, handler] of segmentListeners) {
          button.removeEventListener('click', handler);
        }
        segmented.removeEventListener('keydown', onSegmentedKeyDown);
        warningUse2xButton.removeEventListener('click', onUse2xClick);
        errorUse2xButton.removeEventListener('click', onUse2xClick);
        submitButton.removeEventListener('click', onSubmitClick);
        cancelButton.removeEventListener('click', onCancelClick);
        panel.replaceChildren();
      };
    },
  };
}

export const upscaleTool: Tool = createUpscaleTool();
