// A phone short of memory ends the browser's graphics process, most often while the app is out of sight. Every picture the page holds is
// empty from then on: drawing it does nothing, a file made of it is blank, and nobody tells the page.

const SIDE = 32;

/** Draws the picture very small and looks whether anything shows. 'unknown': this browser can't tell now, or the picture is closed. */
export function look(bitmap: ImageBitmap): 'shows' | 'empty' | 'unknown' {
  try {
    // A new canvas each time, for an older one is lost with the pictures. One dot beside the picture tells that this one draws.
    const context = new OffscreenCanvas(SIDE + 1, SIDE).getContext('2d', { willReadFrequently: true })!;
    const dot = SIDE * 4 + 3;
    context.fillRect(SIDE, 0, 1, 1);
    // Single pixels first, which costs least; where they are all clear, averages, so that a small thing between them counts too.
    for (const isAveraged of [false, true]) {
      context.imageSmoothingEnabled = isAveraged;
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, SIDE, SIDE);
      const { data } = context.getImageData(0, 0, SIDE + 1, SIDE);
      if (!data[dot]) return 'unknown';
      for (let at = 3; at < data.length; at += 4) if (at !== dot && data[at]) return 'shows';
    }
    return 'empty';
  } catch {
    return 'unknown';
  }
}

const shown = new WeakSet<ImageBitmap>();
/** Made from a picture that was lost already. */
const madeEmpty = new WeakSet<ImageBitmap>();
const listeners = new Set<(bitmap: ImageBitmap) => void>();

/** Only a picture that has shown can be told to be lost: one that never did, such as an all clear one, is left alone. */
function isEmptied(bitmap: ImageBitmap): boolean {
  if (madeEmpty.has(bitmap)) return true;
  const seen = look(bitmap);
  if (seen === 'shows') shown.add(bitmap);
  return seen === 'empty' && shown.has(bitmap);
}

/** To be called with each picture as it comes, and with the one it was made from. */
export function remember(bitmap: ImageBitmap, madeFrom?: ImageBitmap | null): void {
  isEmptied(bitmap);
  if (!shown.has(bitmap) && madeFrom && isEmptied(madeFrom) && look(bitmap) === 'empty') madeEmpty.add(bitmap);
}

/** Whether the browser has lost this picture. If so, whoever listens hears which. */
export function isLost(bitmap: ImageBitmap): boolean {
  const isIt = isEmptied(bitmap);
  if (isIt) listeners.forEach((listener) => listener(bitmap));
  return isIt;
}

export function onLost(listener: (bitmap: ImageBitmap) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
