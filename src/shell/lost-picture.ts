// Looks after the open picture, and tells when the browser has lost it (core/lost.ts).

import { isLost, onLost, remember } from '../core/lost';
import type { Editor } from '../core/types';

export function watchPicture(editor: Editor, signal: AbortSignal, tell: () => void): void {
  let current: ImageBitmap | null = null;
  let told = false;

  const stopListening = onLost((bitmap) => {
    if (bitmap !== current) return; // a step back, a batch's picture, or one that a job has replaced by now
    told = true;
    tell();
  });

  /** Tells once of each picture. Whoever saves or copies it is told again, and a job may have what it needs already. */
  function lookAfter(): void {
    if (current && !told && !signal.aborted && !document.hidden && !editor.busy()) isLost(current);
  }

  const stopEditor = editor.onChange((change) => {
    const before = current;
    current = editor.picture()?.bitmap ?? null;
    if (current !== before) told = false;
    if (current && current !== before) remember(current, change === 'commit' ? before : null);
    if (change !== 'backdrop') setTimeout(lookAfter); // once a tool has said how its job ended
  });
  signal.addEventListener('abort', () => { stopListening(); stopEditor(); });

  // Back in sight is when a phone has most often done it, and the page may hear of it a moment later.
  document.addEventListener('visibilitychange', () => { lookAfter(); setTimeout(lookAfter, 1000); }, { signal });
  // Whoever sees an empty stage presses. Not as the finger comes down: a message must not take away the button under it.
  document.addEventListener('click', lookAfter, { capture: true, signal });
}
