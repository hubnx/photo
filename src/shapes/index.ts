import type { Point, Rect } from '../selection';

type Segment = {
  from: Point;
  to: Point;
  thickness: number;
} & (
  | { kind: 'line' }
  | { kind: 'arrow'; headLength: number; headWidth: number }
);

/** Geometry is in picture pixels. Only this data needs to survive an edit. */
export type Shape = {
  fill?: string;
  stroke?: { color: string; width: number };
} & (
  | { kind: 'rectangle'; box: Rect }
  | { kind: 'roundedRectangle'; box: Rect; radius: number }
  | { kind: 'ellipse'; box: Rect }
  | { kind: 'polygon'; points: [Point, Point, Point, ...Point[]] }
  | Segment
);

function outlineSegment(path: Path2D, shape: Segment) {
  const { from, to, thickness } = shape;
  const dx = to.x - from.x, dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return;

  const unitX = dx / length, unitY = dy / length;
  function offset(point: Point, distance: number): [number, number] {
    return [point.x - unitY * distance, point.y + unitX * distance];
  }

  const headLength = shape.kind === 'arrow' ? Math.min(shape.headLength, length) : 0;
  const base = { x: to.x - unitX * headLength, y: to.y - unitY * headLength };
  const halfThickness = thickness / 2;
  path.moveTo(...offset(from, -halfThickness));
  path.lineTo(...offset(base, -halfThickness));
  if (shape.kind === 'arrow') {
    path.lineTo(...offset(base, -shape.headWidth / 2));
    path.lineTo(to.x, to.y);
    path.lineTo(...offset(base, shape.headWidth / 2));
  }
  path.lineTo(...offset(base, halfThickness));
  path.lineTo(...offset(from, halfThickness));
  path.closePath();
}

export function shapePath(shape: Shape): Path2D {
  const path = new Path2D();
  if ('box' in shape) {
    const { x, y, width, height } = shape.box;
    if (shape.kind === 'rectangle') {
      path.rect(x, y, width, height);
    } else if (shape.kind === 'roundedRectangle') {
      path.roundRect(x, y, width, height, Math.min(shape.radius, width / 2, height / 2));
    } else {
      path.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
    }
  } else if (shape.kind === 'polygon') {
    const [first, ...rest] = shape.points;
    path.moveTo(first.x, first.y);
    for (const point of rest) path.lineTo(point.x, point.y);
    path.closePath();
  } else {
    outlineSegment(path, shape);
  }
  return path;
}

export function renderShape(shape: Shape, width: number, height: number): ImageData {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('shapes: no 2D canvas');
  const path = shapePath(shape);
  if (shape.fill !== undefined) {
    context.fillStyle = shape.fill;
    context.fill(path);
  }
  if (shape.stroke) {
    context.strokeStyle = shape.stroke.color;
    context.lineWidth = shape.stroke.width;
    context.stroke(path);
  }
  return context.getImageData(0, 0, width, height);
}
