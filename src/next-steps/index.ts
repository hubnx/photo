import type { Rect } from '../selection';

export type Action = { id: string; enabled: boolean };
export type Placement = {
  ids: string[];
  box: Rect;
  side: 'below' | 'above' | 'right' | 'left';
};

/** The caller projects the selection and measures the bar in screen coordinates. */
export function nextSteps(
  selection: Rect | null,
  actions: readonly Action[],
  options: {
    enabled: boolean;
    available: Rect;
    bar: Pick<Rect, 'width' | 'height'>;
    gap: number;
  },
): Placement | null {
  if (!options.enabled || !selection) return null;

  const { available, bar, gap } = options;
  const regionRight = available.x + available.width;
  const regionBottom = available.y + available.height;
  const left = Math.max(selection.x, available.x);
  const top = Math.max(selection.y, available.y);
  const right = Math.min(selection.x + selection.width, regionRight);
  const bottom = Math.min(selection.y + selection.height, regionBottom);
  if (left >= right || top >= bottom) return null;

  const ids: string[] = [];
  for (const action of actions) {
    if (action.enabled) ids.push(action.id);
    if (ids.length === 3) break;
  }
  if (!ids.length) return null;

  const { width, height } = bar;
  // Subtract sizes first so an exact fit preserves a fractional origin.
  const maxX = available.x + (available.width - width);
  const maxY = available.y + (available.height - height);
  // Only the coordinate parallel to the selection edge can slide without changing the gap.
  const centeredX = Math.max(available.x, Math.min((left + right - width) / 2, maxX));
  const centeredY = Math.max(available.y, Math.min((top + bottom - height) / 2, maxY));
  const candidates = [
    { side: 'below', x: centeredX, y: bottom + gap },
    { side: 'above', x: centeredX, y: top - gap - height },
    { side: 'right', x: right + gap, y: centeredY },
    { side: 'left', x: left - gap - width, y: centeredY },
  ] as const;

  for (const { side, x, y } of candidates) {
    if (x >= available.x && x <= maxX && y >= available.y && y <= maxY) {
      return { ids, box: { x, y, width, height }, side };
    }
  }
  return null;
}
