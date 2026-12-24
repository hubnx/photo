import type { Point, Selection } from '@hubnx/picture-models';

export type Click = Point & { mode: 'include' | 'exclude' };
export type Result = Awaited<ReturnType<Selection['select']>>;
export type Clicks = { points: readonly Click[]; result: Result | null };

export function emptyClicks(): Clicks {
  return { points: [], result: null };
}

function hasInclude(points: readonly Click[]): boolean {
  return points.some(point => point.mode === 'include');
}

export function editClicks(state: Clicks, edit: Click | 'back' | 'clear'): Clicks {
  if (edit === 'clear') return state.points.length ? emptyClicks() : state;
  if (edit === 'back') {
    if (!state.points.length) return state;
    const points = state.points.slice(0, -1);
    return hasInclude(points) ? { points, result: null } : emptyClicks();
  }

  const previous = state.points.find(point => point.x === edit.x && point.y === edit.y);
  if (previous?.mode === edit.mode) return state;

  const points = state.points.filter(point => point !== previous);
  if (edit.mode === 'exclude' && !hasInclude(points)) return state;
  points.push({ ...edit });
  return { points, result: null };
}

export function selectionRequest(state: Clicks): Parameters<Selection['select']>[0] | null {
  if (!state.points.length) return null;
  const request: Record<Click['mode'], Point[]> = { include: [], exclude: [] };
  for (const { x, y, mode } of state.points) request[mode].push({ x, y });
  return request;
}

// Keep state.points when sending. Back or clear and reselect can recreate the same coordinates.
export function acceptSelection(state: Clicks, sent: readonly Click[], result: Result): Clicks {
  if (sent !== state.points || !sent.length) return state;
  return { points: sent, result };
}
