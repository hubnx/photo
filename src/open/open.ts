import type { Editor } from '../core/types';

// Opening a picture. The shell calls these two; part 4 (docs/release-1.md) adds PSD, HEIC's note and the start card's errors.

/** Opens one file as the editor's picture. Formats beyond what the browser decodes come in part 4. */
export async function openFile(file: File, editor: Editor): Promise<void> {
  const bitmap = await createImageBitmap(file);
  editor.open({ bitmap, name: file.name });
}

/** Opens a picture dropped on, or pasted into, the target. Returns a function that stops listening. */
export function attachDropAndPaste(target: HTMLElement, editor: Editor): () => void {
  const pictureIn = (files: FileList | null | undefined) =>
    Array.from(files ?? []).find((file) => file.type.startsWith('image/'));
  const onDragOver = (event: DragEvent) => event.preventDefault();
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    const file = pictureIn(event.dataTransfer?.files);
    if (file) void openFile(file, editor);
  };
  const onPaste = (event: ClipboardEvent) => {
    const file = pictureIn(event.clipboardData?.files);
    if (file) void openFile(file, editor);
  };
  target.addEventListener('dragover', onDragOver);
  target.addEventListener('drop', onDrop);
  document.addEventListener('paste', onPaste);
  return () => {
    target.removeEventListener('dragover', onDragOver);
    target.removeEventListener('drop', onDrop);
    document.removeEventListener('paste', onPaste);
  };
}
