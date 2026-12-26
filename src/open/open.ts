import { phone } from '../core/phone';
import type { Editor } from '../core/types';
import { isQuestion, OpenError } from './error';
import { sniffFormat, type Format } from './format';
import { checkHeaderSize, sizeWarning } from './size';

export { isQuestion, OpenError };

/** What the person has said Open anyway to. */
export interface Accepted {
  /** The picture whose changes may be lost. One edited since then is asked about again. */
  losing?: ImageBitmap;
  tooLarge?: boolean;
}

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
        phone
          ? "This phone can't open HEIC pictures. Save the picture as a JPEG in the app it came from, then open that one."
          : "This browser can't open HEIC pictures. Open this page in Safari, or upload the picture from your iPhone, which sends a JPEG.",
        { cause },
      );
    }
    throw cause;
  }
}

/** In what order each editor's opens began, and which one it now waits for: the newest, however slow its file. */
const opens = new WeakMap<Editor, { begun: number; latest: number }>();
type OnError = (error: OpenError, file: File) => void;

async function openFirst(
  files: (File | Promise<File>)[],
  editor: Editor,
  accepted: Accepted,
  finishChange?: () => void,
  transfer?: { onError?: OnError; onPicture?: () => void },
) {
  const ask = (tooLarge?: OpenError) => {
    finishChange?.(); // made now, a change that waits in a tool counts among those that would be lost
    if (editor.isUnsaved() && editor.picture()?.bitmap !== accepted.losing) {
      throw new OpenError('unsaved', "Your changes to this picture aren't downloaded yet. Opening another one loses them.");
    }
    if (tooLarge && !accepted.tooLarge) throw tooLarge;
  };
  const order = opens.get(editor) ?? { begun: 0, latest: 0 };
  opens.set(editor, order);
  const mine = ++order.begun;
  const isSuperseded = () => order.latest > mine;
  // A dropped or pasted file counts once it is known to be a picture: another kind leaves the one that is loading alone.
  if (!transfer) order.latest = mine;
  let file: File | undefined;
  try {
    for (const next of files) {
      file = await next;
      let header = new Uint8Array(await file.slice(0, 3).arrayBuffer());
      if (sniffFormat(header) !== 'jpg') header = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
      if (isSuperseded()) return;
      const format = sniffFormat(header, file.size);
      if (!format) continue;
      order.latest = mine;
      transfer?.onPicture?.();

      const tooLarge = await checkHeaderSize(file, format, header);
      if (isSuperseded()) return;
      ask(tooLarge);

      const bitmap = await decode(file, format);
      if (isSuperseded()) return bitmap.close();
      try {
        // Again: the person may have gone on editing meanwhile, and a header can come without a size.
        ask(sizeWarning(bitmap));
      } catch (question) {
        bitmap.close();
        throw question;
      }
      editor.open({ bitmap, name: file.name, file });
      return;
    }

    if (transfer) return;
    throw new OpenError('unsupported', "Photo can't open this kind of file. Try PNG, JPG, WebP, AVIF, GIF, BMP or PSD.");
  } catch (cause) {
    if (isSuperseded()) return;
    const error = cause instanceof OpenError ? cause : new OpenError(
      'broken',
      "Photo couldn't read this picture. It may be damaged or incomplete. Try another copy or export it as a PNG.",
      { cause },
    );
    if (!transfer || !file) throw error;
    if (!isQuestion(error)) console.error('open.transfer_failed', error);
    transfer.onError?.(error, file);
  }
}

/**
 * The picture may still be on its way: it takes its place among the others now, not when it comes. Until then the one
 * that is open can be changed, so `finishChange` is called again right before it would give way.
 */
export function openFile(
  file: File | Promise<File>, editor: Editor, accepted: Accepted = {}, finishChange?: () => void,
): Promise<void> {
  return openFirst([file], editor, accepted, finishChange);
}

/**
 * Opens a picture dropped on, or pasted into, the target; `onPicture` hears of it before it is read in full.
 * Returns a function that stops listening.
 */
export function attachDropAndPaste(
  target: HTMLElement,
  editor: Editor,
  onError?: OnError,
  onPicture?: () => void,
  finishChange?: () => void,
): () => void {
  const receive = (files?: FileList) => {
    if (!files?.length) return;
    // Drag and clipboard data are only available during the event.
    void openFirst(Array.from(files), editor, {}, finishChange, { onError, onPicture });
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
