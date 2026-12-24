import type { Rect } from '../selection';

export type AlignEdge = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';
export type Axis = 'horizontal' | 'vertical';
export type Spacing = 'gaps' | 'centres';

function bounds(boxes: readonly Rect[]): Rect {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const box of boxes) {
    x = Math.min(x, box.x);
    y = Math.min(y, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x, y, width: right - x, height: bottom - y };
}

export function alignBoxes(boxes: readonly Rect[], edge: AlignEdge, to?: Rect): Rect[] {
  if (!boxes.length) return [];
  const { x, y, width, height } = to ?? bounds(boxes);
  return boxes.map(box => {
    switch (edge) {
      case 'left': return { ...box, x };
      case 'centre': return { ...box, x: x + Math.floor((width - box.width) / 2) };
      case 'right': return { ...box, x: x + width - box.width };
      case 'top': return { ...box, y };
      case 'middle': return { ...box, y: y + Math.floor((height - box.height) / 2) };
      case 'bottom': return { ...box, y: y + height - box.height };
    }
  });
}

export function distributeBoxes(boxes: readonly Rect[], axis: Axis, spacing: Spacing): Rect[] {
  const result = boxes.map(box => ({ ...box }));
  if (result.length < 3) return result;

  const start = axis === 'horizontal' ? 'x' : 'y';
  const size = axis === 'horizontal' ? 'width' : 'height';
  // Both arrays share the copies so result keeps the caller's order.
  const ordered = [...result].sort((a, b) => a[start] - b[start]);
  const intervals = ordered.length - 1;
  const first = ordered[0]!;
  const last = ordered[intervals]!;

  if (spacing === 'gaps') {
    const span = last[start] + last[size] - first[start];
    const occupied = ordered.reduce((sum, box) => sum + box[size], 0);
    const gap = (span - occupied) / intervals;
    let position = first[start] + first[size] + gap;
    for (let i = 1; i < intervals; i++) {
      const box = ordered[i]!;
      box[start] = Math.round(position);
      position += box[size] + gap;
    }
  } else {
    const firstCentre = first[start] + first[size] / 2;
    const lastCentre = last[start] + last[size] / 2;
    const step = (lastCentre - firstCentre) / intervals;
    for (let i = 1; i < intervals; i++) {
      const box = ordered[i]!;
      box[start] = Math.round(firstCentre + i * step - box[size] / 2);
    }
  }
  return result;
}
