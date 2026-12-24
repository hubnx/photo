import { bounds, ellipse, rectangle, type Mask, type Point, type Rect } from '../selection';

export type Size = Pick<Rect, 'width' | 'height'>;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

export function selectionBox(picture: Size, requested: Rect): Rect {
  const width = clamp(requested.width, 1, picture.width);
  const height = clamp(requested.height, 1, picture.height);
  return {
    x: clamp(requested.x, 0, picture.width - width),
    y: clamp(requested.y, 0, picture.height - height),
    width,
    height,
  };
}

export function boxMask(picture: Size, requested: Rect, shape: 'rectangle' | 'ellipse'): Mask {
  const draw = shape === 'rectangle' ? rectangle : ellipse;
  return draw(picture.width, picture.height, selectionBox(picture, requested));
}

export function moveSelection(mask: Mask, delta: Point): Mask {
  const { width, height, values } = mask;
  const result = { width, height, values: new Uint8ClampedArray(width * height) };
  const source = bounds(mask);
  if (!source) return result;

  const destination = selectionBox(mask, {
    ...source,
    x: source.x + delta.x,
    y: source.y + delta.y,
  });
  for (let row = 0; row < source.height; row++) {
    const from = (source.y + row) * width + source.x;
    const to = (destination.y + row) * width + destination.x;
    result.values.set(values.subarray(from, from + source.width), to);
  }
  return result;
}
