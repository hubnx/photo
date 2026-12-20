import { PictureModelsError, upscale, type Progress } from '@hubnx/picture-models';
import type { Editor } from '../../core/types';
import {
  formatUpscaleError,
  formatUpscaleProgress,
  initialUpscaleBusyMessage,
  isCancellationError,
  upscaleStepName,
  type UpscaleErrorMessage,
  type UpscaleFactor,
  type UpscaleProgressView,
} from './model';

export interface UpscaleSessionState {
  running: boolean;
  hasDownloaded: boolean;
  progress: UpscaleProgressView | null;
  error: UpscaleErrorMessage | null;
  /** The bitmap produced by the most recent successful upscale, so the UI knows Download is next. */
  completedBitmap: ImageBitmap | null;
}

export interface UpscaleSessionOptions {
  /** Shared across panel re-opens in the same page session so the download note hides after first run. */
  initialDownloaded?: boolean;
  onDownloaded?: () => void;
  onStateChange?: (state: Readonly<UpscaleSessionState>) => void;
}

export type UpscaleRunResult =
  | { status: 'committed'; bitmap: ImageBitmap }
  | { status: 'cancelled' }
  | { status: 'error'; error: UpscaleErrorMessage }
  | { status: 'ignored' };

export interface UpscaleSession {
  state(): Readonly<UpscaleSessionState>;
  run(factor: UpscaleFactor): Promise<UpscaleRunResult>;
  cancel(): void;
  clearError(): void;
  markWaiting(): void;
  dispose(): void;
}

/** Coordinates an upscale job between @hubnx/picture-models and Editor (busy status, cancel, commit, errors). */
export function createUpscaleSession(
  editor: Editor,
  options: UpscaleSessionOptions = {},
): UpscaleSession {
  let activeController: AbortController | null = null;
  let activeSourceBitmap: ImageBitmap | null = null;
  let disposed = false;

  const current: UpscaleSessionState = {
    running: false,
    hasDownloaded: Boolean(options.initialDownloaded),
    progress: null,
    error: null,
    completedBitmap: null,
  };

  function emit(): void {
    options.onStateChange?.({ ...current });
  }

  function markDownloaded(): void {
    if (current.hasDownloaded) return;
    current.hasDownloaded = true;
    options.onDownloaded?.();
  }

  function cancelActive(): void {
    if (!activeController) return;
    const controller = activeController;
    activeController = null;
    activeSourceBitmap = null;
    controller.abort();
    current.running = false;
    current.progress = null;
    editor.setBusy(null);
    emit();
  }

  const stopEditor = editor.onChange(() => {
    const picture = editor.picture();
    if (activeController && picture?.bitmap !== activeSourceBitmap) {
      // Picture changed or closed while upscaling: cancel so a stale bitmap never overwrites it.
      cancelActive();
      return;
    }
    if (current.completedBitmap && picture?.bitmap !== current.completedBitmap) {
      current.completedBitmap = null;
      emit();
    }
  });

  async function run(factor: UpscaleFactor): Promise<UpscaleRunResult> {
    if (disposed || activeController) return { status: 'ignored' };

    const picture = editor.picture();
    if (!picture) return { status: 'ignored' };

    const sourceBitmap = picture.bitmap;
    const controller = new AbortController();
    activeController = controller;
    activeSourceBitmap = sourceBitmap;

    const initialProgress: UpscaleProgressView = {
      message: initialUpscaleBusyMessage(factor),
      ratio: null,
    };
    current.running = true;
    current.error = null;
    current.progress = initialProgress;
    editor.setBusy(initialProgress.message);
    emit();

    try {
      const { upscaled } = await upscale(
        sourceBitmap,
        { factor },
        {
          signal: controller.signal,
          onProgress(progress: Progress) {
            if (disposed || activeController !== controller || controller.signal.aborted) return;
            if (progress.stage === 'preparing' || progress.stage === 'running') {
              markDownloaded();
            }
            const view = formatUpscaleProgress(progress, factor);
            current.progress = view;
            editor.setBusy(view.message);
            emit();
          },
        },
      );

      // Check the picture is still the one we started from right before committing.
      if (
        disposed ||
        activeController !== controller ||
        controller.signal.aborted ||
        editor.picture()?.bitmap !== sourceBitmap
      ) {
        upscaled.close();
        if (activeController === controller) {
          activeController = null;
          activeSourceBitmap = null;
          current.running = false;
          current.progress = null;
          editor.setBusy(null);
          emit();
        }
        return { status: 'cancelled' };
      }

      const newlyDownloaded = !current.hasDownloaded;
      current.hasDownloaded = true;
      activeController = null;
      activeSourceBitmap = null;
      current.running = false;
      current.progress = null;
      current.completedBitmap = upscaled;
      // Commit before clearing the busy line so observers never see an idle state with the old picture.
      editor.commit(upscaleStepName(factor), upscaled);
      editor.setBusy(null);
      if (newlyDownloaded) options.onDownloaded?.();
      emit();
      return { status: 'committed', bitmap: upscaled };
    } catch (error) {
      const wasActive = activeController === controller;
      if (wasActive) {
        activeController = null;
        activeSourceBitmap = null;
        current.running = false;
        current.progress = null;
        editor.setBusy(null);
      }

      if (disposed || controller.signal.aborted || isCancellationError(error)) {
        if (wasActive) emit();
        return { status: 'cancelled' };
      }

      const code = error instanceof PictureModelsError ? error.code : 'unknown';
      console.error('tool.upscale_failed', { factor, code, error });

      const formatted = formatUpscaleError(error, factor);
      if (!formatted) {
        if (wasActive) emit();
        return { status: 'cancelled' };
      }

      current.error = formatted;
      emit();
      return { status: 'error', error: formatted };
    }
  }

  return {
    state: () => ({ ...current }),
    run,
    cancel: cancelActive,
    clearError() {
      if (!current.error) return;
      current.error = null;
      emit();
    },
    markWaiting() {
      if (!current.completedBitmap) return;
      current.completedBitmap = null;
      emit();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stopEditor();
      if (activeController) {
        activeController.abort();
        activeController = null;
        activeSourceBitmap = null;
        current.running = false;
        current.progress = null;
        editor.setBusy(null);
      }
    },
  };
}
