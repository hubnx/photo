import '../controls.css';
import './remove-background.css';
import { Check, CircleAlert, createElement, Images, type IconNode } from 'lucide';
import type { Progress } from '@hubnx/picture-models';
import { count } from '../../core/count';
import { phone } from '../../core/phone';
import { saveFile, savePictures } from '../../core/save-file';
import type { Editor, Tool } from '../../core/types';
import {
  BATCH_ZIP_NAME,
  describeError,
  FIRST_RUN_NOTICE,
  formatBatchStatus,
  formatPhoneBatchStatus,
  STEP_NAME,
  ZipError,
  type ErrorDescription,
} from './messages';
import {
  isCommittingRemoveBackground,
  runBatchRemoveBackground,
  runRemoveBackground,
  type BatchRunResult,
} from './runner';
import {
  customBackdropColor,
  hasMaskFor,
  hasModelDownloaded,
  setCustomBackdropColor,
  type BackdropKind,
} from './state';

const BACKDROP_OPTIONS: ReadonlyArray<{ kind: BackdropKind; label: string }> = [
  { kind: 'checks', label: 'Checks' },
  { kind: 'black', label: 'Black' },
  { kind: 'white', label: 'White' },
  { kind: 'color', label: 'Color' },
];

function createPanelIcon(node: IconNode, size = 16): SVGElement {
  return createElement(node, {
    width: size,
    height: size,
    'stroke-width': 2,
    'aria-hidden': 'true',
    focusable: 'false',
  });
}

function openPanel(panel: HTMLElement, editor: Editor): () => void {
  let activeController: AbortController | null = null;
  let activeSingleBitmap: ImageBitmap | null = null;
  let showWorking = false;
  let pickingCustom = false;
  let observedBitmap: ImageBitmap | null = editor.picture()?.bitmap ?? null;
  let lastError: ErrorDescription | null = null;
  let lastBatchStatus: string | null = null;
  // In the phone app: cut-outs that may not be saved yet. A sheet closed by mistake would lose minutes of work.
  let unsaved: BatchRunResult | null = null;
  let shownMessage: HTMLElement | null = null;
  let isDisposed = false;

  const root = document.createElement('div');
  root.className = 'rb-panel tool-panel';

  // Guidance line when no picture is open
  const intro = document.createElement('p');
  intro.className = 'rb-intro';
  intro.textContent = 'Open a picture to remove its background, or process several at once below.';

  // Edge-checking backdrop section (§3, §5)
  const backdropSection = document.createElement('section');
  backdropSection.className = 'rb-section';

  const backdropHeading = document.createElement('p');
  backdropHeading.id = 'rb-backdrop-label';
  backdropHeading.className = 'rb-label';
  backdropHeading.textContent = 'Check edges on';

  const segmented = document.createElement('div');
  segmented.className = 'rb-segmented';
  segmented.setAttribute('role', 'radiogroup');
  segmented.setAttribute('aria-labelledby', 'rb-backdrop-label');

  const segmentButtons = new Map<BackdropKind, HTMLButtonElement>();
  const orderedKinds = BACKDROP_OPTIONS.map((option) => option.kind);

  function selectBackdropKind(kind: BackdropKind): void {
    pickingCustom = kind === 'color';
    if (kind === 'checks') {
      editor.setBackdrop({ kind: 'checks' });
    } else if (kind === 'black') {
      editor.setBackdrop({ kind: 'colour', colour: '#000000' });
    } else if (kind === 'white') {
      editor.setBackdrop({ kind: 'colour', colour: '#ffffff' });
    } else {
      editor.setBackdrop({ kind: 'colour', colour: customBackdropColor() });
    }
    syncBackdrop();
  }

  for (const option of BACKDROP_OPTIONS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'rb-segment';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', 'false');
    button.textContent = option.label;
    button.addEventListener('click', () => selectBackdropKind(option.kind));
    button.addEventListener('keydown', (event) => {
      const forward = event.key === 'ArrowRight' || event.key === 'ArrowDown';
      if (!forward && event.key !== 'ArrowLeft' && event.key !== 'ArrowUp') return;
      event.preventDefault();
      const index = orderedKinds.indexOf(option.kind);
      const step = forward ? 1 : -1;
      const nextKind = orderedKinds[(index + step + orderedKinds.length) % orderedKinds.length]!;
      selectBackdropKind(nextKind);
      segmentButtons.get(nextKind)?.focus();
    });
    segmentButtons.set(option.kind, button);
    segmented.append(button);
  }

  // Custom color row (shown only when "Color" is selected)
  const colorRow = document.createElement('div');
  colorRow.className = 'rb-color-row';
  colorRow.hidden = true;

  const colorLabel = document.createElement('label');
  colorLabel.className = 'rb-color-label';
  colorLabel.htmlFor = 'rb-backdrop-color';
  colorLabel.textContent = 'Backdrop color';

  const colorControls = document.createElement('div');
  colorControls.className = 'rb-color-controls';

  const colorValue = document.createElement('span');
  colorValue.className = 'rb-color-value';

  const colorInput = document.createElement('input');
  colorInput.id = 'rb-backdrop-color';
  colorInput.type = 'color';
  colorInput.className = 'rb-color-input';
  colorInput.setAttribute('aria-label', 'Backdrop color');
  colorInput.addEventListener('input', () => {
    pickingCustom = true;
    const colour = setCustomBackdropColor(colorInput.value);
    editor.setBackdrop({ kind: 'colour', colour });
    syncBackdrop();
  });

  colorControls.append(colorValue, colorInput);
  colorRow.append(colorLabel, colorControls);
  backdropSection.append(backdropHeading, segmented, colorRow);

  // Running progress box
  const progressBox = document.createElement('div');
  // Not a live region: the progressbar carries the value and the shell's busy line announces it.
  progressBox.className = 'rb-progress';
  progressBox.hidden = true;

  const progressText = document.createElement('p');
  progressText.className = 'rb-progress-text';

  const progressTrack = document.createElement('div');
  progressTrack.className = 'rb-progress-track';
  progressTrack.setAttribute('role', 'progressbar');
  progressTrack.setAttribute('aria-label', 'Background removal progress');
  progressTrack.setAttribute('aria-valuemin', '0');
  progressTrack.setAttribute('aria-valuemax', '100');

  const progressFill = document.createElement('div');
  progressFill.className = 'rb-progress-fill';
  progressTrack.append(progressFill);
  progressBox.append(progressText, progressTrack);

  // Error alert (§8: cause + fix, icon + text)
  const errorBox = document.createElement('div');
  errorBox.className = 'rb-error';
  errorBox.setAttribute('role', 'alert');
  errorBox.hidden = true;

  const errorCopy = document.createElement('p');
  errorCopy.className = 'rb-error-copy';
  const errorCause = document.createElement('span');
  errorCause.className = 'rb-error-cause';
  const errorFix = document.createElement('span');
  errorFix.className = 'rb-error-fix';
  errorCopy.append(errorCause, errorFix);
  errorBox.append(createPanelIcon(CircleAlert), errorCopy);

  // Batch confirmation status
  const statusBox = document.createElement('div');
  statusBox.className = 'rb-status';
  statusBox.setAttribute('role', 'status');
  statusBox.setAttribute('aria-live', 'polite');
  statusBox.hidden = true;

  const statusCopy = document.createElement('p');
  statusCopy.className = 'rb-status-copy';
  statusBox.append(createPanelIcon(Check), statusCopy);

  const saveAgainButton = document.createElement('button');
  saveAgainButton.type = 'button';
  saveAgainButton.className = 'button button-secondary rb-save-again';
  saveAgainButton.textContent = 'Save again';
  saveAgainButton.hidden = true;

  // Sticky foot: first-run download notice and main action / Cancel (§5)
  const foot = document.createElement('div');
  foot.className = 'rb-foot tool-foot';

  const sizeNotice = document.createElement('p');
  sizeNotice.className = 'rb-notice';
  sizeNotice.textContent = FIRST_RUN_NOTICE;

  const runButton = document.createElement('button');
  runButton.type = 'button';
  runButton.className = 'button button-main rb-run';
  runButton.textContent = STEP_NAME;

  const cancelButton = document.createElement('button');
  cancelButton.type = 'button';
  cancelButton.className = 'button button-secondary rb-cancel';
  cancelButton.textContent = 'Cancel';
  cancelButton.hidden = true;

  const divider = document.createElement('hr');
  divider.className = 'rb-divider';

  const batchButton = document.createElement('button');
  batchButton.type = 'button';
  batchButton.className = 'button button-secondary rb-batch';
  batchButton.append(createPanelIcon(Images));
  const batchLabel = document.createElement('span');
  batchLabel.textContent = 'Remove from several pictures…';
  batchButton.append(batchLabel);

  const batchInput = document.createElement('input');
  batchInput.type = 'file';
  batchInput.accept = 'image/*';
  batchInput.multiple = true;
  batchInput.hidden = true;
  batchInput.setAttribute('aria-label', 'Choose pictures to remove backgrounds from');

  const batchSection = document.createElement('div');
  batchSection.className = 'rb-batch-section';
  batchSection.append(divider, batchButton, batchInput);

  foot.append(sizeNotice, runButton, cancelButton);
  // Messages come first so a phone's short panel doesn't hide them behind the foot.
  const settings = document.createElement('div');
  settings.className = 'rb-settings tool-settings';
  settings.append(progressBox, errorBox, statusBox, saveAgainButton, intro, backdropSection, batchSection);
  root.append(settings, foot);
  panel.replaceChildren(root);

  function syncBackdrop(): void {
    const value = editor.backdrop();
    if (value.kind === 'checks') pickingCustom = false;
    const lower = value.kind === 'colour' ? value.colour.toLowerCase() : '';
    const activeKind: BackdropKind =
      value.kind === 'checks'
        ? 'checks'
        : pickingCustom
          ? 'color'
          : lower === '#000000'
            ? 'black'
            : lower === '#ffffff'
              ? 'white'
              : 'color';
    if (activeKind === 'color' && value.kind === 'colour') setCustomBackdropColor(value.colour);

    for (const [kind, button] of segmentButtons) {
      const active = activeKind === kind;
      button.setAttribute('aria-checked', String(active));
      button.tabIndex = active ? 0 : -1;
    }
    const isCustom = activeKind === 'color';
    colorRow.hidden = !isCustom;
    const shownColor = isCustom && value.kind === 'colour' ? value.colour : customBackdropColor();
    colorInput.value = shownColor;
    colorValue.textContent = shownColor;
  }

  function updateProgressVisual(text: string, progress?: Progress): void {
    progressText.textContent = text;
    if (
      progress?.stage === 'downloading' &&
      typeof progress.loadedBytes === 'number' &&
      typeof progress.totalBytes === 'number' &&
      progress.totalBytes > 0
    ) {
      const percent = Math.max(0, Math.min(100, Math.round((progress.loadedBytes / progress.totalBytes) * 100)));
      progressFill.dataset.indeterminate = 'false';
      progressFill.style.width = `${percent}%`;
      progressTrack.setAttribute('aria-valuenow', String(percent));
    } else {
      progressFill.dataset.indeterminate = 'true';
      progressFill.style.width = '';
      progressTrack.removeAttribute('aria-valuenow');
    }
  }

  function startWorking(
    controller: AbortController,
    initialText: string,
    singleBitmap: ImageBitmap | null = null,
  ): void {
    activeController = controller;
    activeSingleBitmap = singleBitmap;
    showWorking = false;
    updateProgressVisual(initialText);
    syncUi();
  }

  function showWorkingFor(controller: AbortController): void {
    if (isDisposed || activeController !== controller) return;
    showWorking = true;
    syncUi();
  }

  function finishWorking(controller: AbortController): void {
    if (activeController !== controller) return;
    activeController = null;
    activeSingleBitmap = null;
    showWorking = false;
    syncUi();
  }

  function syncUi(): void {
    if (isDisposed) return;
    const picture = editor.picture();

    // Clear stale panel errors and cancel any single-picture job once another picture is open.
    const nextBitmap = picture?.bitmap ?? null;
    if (nextBitmap !== observedBitmap) {
      observedBitmap = nextBitmap;
      lastError = null;
      if (
        activeSingleBitmap !== null &&
        nextBitmap !== activeSingleBitmap &&
        !isCommittingRemoveBackground(editor)
      ) {
        const stale = activeController;
        activeController = null;
        activeSingleBitmap = null;
        showWorking = false;
        stale?.abort();
      }
    }
    const isRunning = activeController !== null && showWorking;

    syncBackdrop();

    intro.hidden = picture !== null;
    sizeNotice.hidden = hasModelDownloaded() || isRunning || lastError !== null;

    const alreadyCutOut = picture !== null && hasMaskFor(picture.bitmap);
    const isPrimary = picture !== null && !alreadyCutOut && !isRunning;

    runButton.hidden = isRunning;
    runButton.disabled = picture === null || isRunning;
    runButton.classList.toggle('button-main', isPrimary);
    runButton.classList.toggle('button-secondary', !isPrimary);
    runButton.dataset.primary = String(isPrimary);

    cancelButton.hidden = !isRunning;
    cancelButton.disabled = !isRunning;

    progressBox.hidden = !isRunning;
    batchButton.disabled = isRunning;
    saveAgainButton.hidden = unsaved === null || isRunning;

    if (lastError) {
      // Writing the same words again would make the alert read them out again.
      if (errorCause.textContent !== lastError.cause) errorCause.textContent = lastError.cause;
      if (errorFix.textContent !== lastError.fix) errorFix.textContent = lastError.fix;
      errorBox.hidden = false;
    } else {
      errorBox.hidden = true;
    }

    if (lastBatchStatus && !isRunning && !lastError) {
      if (statusCopy.textContent !== lastBatchStatus) statusCopy.textContent = lastBatchStatus;
      statusBox.hidden = false;
    } else {
      statusBox.hidden = true;
    }

    // Messages sit at the settings' top: a new one comes into view when the person had scrolled down to the batch button.
    const message = [progressBox, errorBox, statusBox].find((box) => !box.hidden) ?? null;
    if (message && message !== shownMessage) message.scrollIntoView({ block: 'nearest' });
    shownMessage = message;
  }

  async function onRunClick(): Promise<void> {
    const picture = editor.picture();
    if (activeController || !picture) return;
    lastError = null;
    lastBatchStatus = null;

    const controller = new AbortController();
    startWorking(controller, 'Removing background…', picture.bitmap);

    try {
      await runRemoveBackground(editor, {
        signal: controller.signal,
        onBusy: () => showWorkingFor(controller),
        onProgress: (text, progress) => {
          if (isDisposed || activeController !== controller) return;
          updateProgressVisual(text, progress);
        },
      });
    } catch (error) {
      lastError = describeError(error);
    } finally {
      finishWorking(controller);
    }
  }

  function onCancelClick(): void {
    const controller = activeController;
    if (!controller) return;
    controller.abort();
    finishWorking(controller); // without waiting for a decode or a PNG that can't be stopped
  }

  function onBatchClick(): void {
    if (activeController) return;
    batchInput.click();
  }

  async function onBatchInputChange(): Promise<void> {
    const picked = Array.from(batchInput.files ?? []);
    batchInput.value = '';
    if (picked.length === 0 || activeController) return;

    lastError = null;
    lastBatchStatus = null;
    unsaved = null;

    const controller = new AbortController();
    startWorking(controller, `Picture 1 of ${picked.length}: Removing background…`);

    let result: BatchRunResult | null = null;
    try {
      result = await runBatchRemoveBackground(picked, editor, {
        signal: controller.signal,
        onBusy: () => showWorkingFor(controller),
        onProgress: (text, _batch, progress) => {
          if (isDisposed || activeController !== controller) return;
          updateProgressVisual(text, progress);
        },
      });
      if (result && !controller.signal.aborted) {
        if (phone) {
          unsaved = result;
          finishWorking(controller); // the phone's sheet may stay open for long
          await saveUnsaved();
          return;
        }
        const saved = await saveFile(result.zipBlob, BATCH_ZIP_NAME);
        if (!saved || controller.signal.aborted) return;
        count('remove-background');
        lastBatchStatus = formatBatchStatus(result.fileNames.length, result.leftOut);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      // With a result in hand, only its download can have failed.
      lastError = describeError(result ? new ZipError(error) : error, picked.length);
    } finally {
      finishWorking(controller);
    }
  }

  async function saveUnsaved(): Promise<void> {
    const batch = unsaved;
    if (!batch) return;
    const { pictures, fileNames, leftOut } = batch;
    lastError = null;
    lastBatchStatus = formatPhoneBatchStatus(fileNames.length, leftOut, false);
    saveAgainButton.disabled = true;
    syncUi();
    let saved = false;
    let failure: ErrorDescription | null = null;
    try {
      saved = await savePictures(pictures);
    } catch (error) {
      console.error('remove_background.save_failed', error);
      failure = describeError(new ZipError(error), pictures.length);
    }
    if (unsaved !== batch) return; // others were chosen meanwhile, or the panel is closed
    if (saved) {
      lastBatchStatus = formatPhoneBatchStatus(fileNames.length, leftOut, true);
      unsaved = null;
    }
    if (failure) lastError = failure;
    saveAgainButton.disabled = false;
    syncUi();
  }

  runButton.addEventListener('click', onRunClick);
  saveAgainButton.addEventListener('click', () => void saveUnsaved());
  cancelButton.addEventListener('click', onCancelClick);
  batchButton.addEventListener('click', onBatchClick);
  batchInput.addEventListener('change', onBatchInputChange);

  const stopEditor = editor.onChange(syncUi);
  syncUi();

  return () => {
    isDisposed = true;
    activeController?.abort();
    activeController = null;
    activeSingleBitmap = null;
    unsaved = null;
    stopEditor();
    runButton.removeEventListener('click', onRunClick);
    cancelButton.removeEventListener('click', onCancelClick);
    batchButton.removeEventListener('click', onBatchClick);
    batchInput.removeEventListener('change', onBatchInputChange);
    panel.replaceChildren();
  };
}

export const removeBackgroundTool: Tool = {
  id: 'remove-background',
  name: STEP_NAME,
  icon: 'eraser',
  group: 'jobs',
  open: openPanel,
};

export {
  currentMask,
  customBackdropColor,
  hasMaskFor,
  hasModelDownloaded,
  onMaskChange,
  setCustomBackdropColor,
  type BackdropKind,
} from './state';

export {
  BATCH_ZIP_NAME,
  describeError,
  DOWNLOAD_SIZE_MB,
  FIRST_RUN_NOTICE,
  formatMegabytes,
  formatProgress,
  STEP_NAME,
  type BatchPosition,
  type ErrorDescription,
} from './messages';

export {
  runBatchRemoveBackground,
  runRemoveBackground,
  type BatchRunOptions,
  type BatchRunResult,
  type SingleRunOptions,
  type SingleRunResult,
} from './runner';
