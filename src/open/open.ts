import type { Editor } from '../core/types';
import { OpenError } from './error';
import { sniffFormat, type Format } from './format';
import { checkHeaderSize, sizeWarning } from './size';

export { OpenError };

async function decode(file: File, format: Format): Promise<ImageBitmap> {
  if (format === 'psd') {
    const { openPsd } = await import('./psd');
    return openPsd(file);
  }

  try {
    // The browser takes the first frame of an animated image.
    return await createImageBitmap(file);
  } catch (cause) {
    if (format === 'heic') {
      throw new OpenError(
        'heic',
        "This browser can't open HEIC pictures. Open this page in Safari, or upload the picture from your iPhone, which sends a JPEG.",
        { cause },
      );
    }
    throw cause;
  }
}

const latestOpen = new WeakMap<Editor, number>();
type OnError = (error: OpenError, file: File) => void;

async function openFirst(files: File[], editor: Editor, mode: 'normal' | 'anyway' | 'transfer', onError?: OnError) {
  const sequence = (latestOpen.get(editor) ?? 0) + 1;
  latestOpen.set(editor, sequence);
  let file: File | undefined;
  try {
    for (file of files) {
      let header = new Uint8Array(await file.slice(0, 3).arrayBuffer());
      if (sniffFormat(header) !== 'jpg') header = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
      if (sequence !== latestOpen.get(editor)) return;
      const format = sniffFormat(header, file.size);
      if (!format) continue;

      const warning = await checkHeaderSize(file, format, header);
      if (warning && mode !== 'anyway') throw warning;
      if (sequence !== latestOpen.get(editor)) return;

      const bitmap = await decode(file, format);
      if (sequence !== latestOpen.get(editor)) return bitmap.close();
      const decodedWarning = mode !== 'anyway' && sizeWarning(bitmap);
      if (decodedWarning) {
        bitmap.close();
        throw decodedWarning;
      }
      editor.open({ bitmap, name: file.name });
      return;
    }

    if (mode === 'transfer') return;
    throw new OpenError('unsupported', "Photo can't open this kind of file. Try PNG, JPG, WebP, AVIF, GIF, BMP or PSD.");
  } catch (cause) {
    if (sequence !== latestOpen.get(editor)) return;
    const error = cause instanceof OpenError ? cause : new OpenError(
      'broken',
      "Photo couldn't read this picture. It may be damaged or incomplete. Try another copy or export it as a PNG.",
      { cause },
    );
    if (mode !== 'transfer' || !file) throw error;
    console.error('open.transfer_failed', error);
    onError?.(error, file);
  }
}

export function openFile(file: File, editor: Editor): Promise<void> {
  return openFirst([file], editor, 'normal');
}

/** Retry after the person accepts the large picture warning. */
export function openFileAnyway(file: File, editor: Editor): Promise<void> {
  return openFirst([file], editor, 'anyway');
}

/** Opens a picture dropped on, or pasted into, the target. Returns a function that stops listening. */
export function attachDropAndPaste(
  target: HTMLElement,
  editor: Editor,
  onError?: OnError,
): () => void {
  const receive = (files?: FileList) => {
    if (!files?.length) return;
    // Drag and clipboard data are only available during the event.
    void openFirst(Array.from(files), editor, 'transfer', onError);
  };
  const onDragOver = (event: DragEvent) => event.preventDefault();
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    receive(event.dataTransfer?.files);
  };
  const onPaste = (event: ClipboardEvent) => receive(event.clipboardData?.files);
  target.addEventListener('dragover', onDragOver);
  target.addEventListener('drop', onDrop);
  document.addEventListener('paste', onPaste);
  return () => {
    target.removeEventListener('dragover', onDragOver);
    target.removeEventListener('drop', onDrop);
    document.removeEventListener('paste', onPaste);
  };
}
