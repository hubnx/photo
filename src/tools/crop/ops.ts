/** A picture's size in its own pixels. */
export interface Size { width: number; height: number }

/** A frame on the turned picture: its middle, counted from the picture's, and half its width and height. */
export interface Frame { x: number; y: number; halfWidth: number; halfHeight: number }

/** The sides a drag moves: "n", "se", or "move" for the whole frame. */
export type Handle = 'n' | 'e' | 's' | 'w' | 'nw' | 'ne' | 'sw' | 'se' | 'move';

/** Where a canvas puts a picture's pixel (x, y): (a·x + c·y + e, b·x + d·y + f), as setTransform takes it. */
export type Matrix = [a: number, b: number, c: number, d: number, e: number, f: number];
export interface Result extends Size { matrix: Matrix }

export type Turn = 'left' | 'right' | 'flip-across' | 'flip-down';

const MIDDLE: Frame = { x: 0, y: 0, halfWidth: 0, halfHeight: 0 };
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** The largest frame of a shape, width over height, on the picture as it lies. */
export function largestFrame({ width, height }: Size, ratio = width / height): Frame {
  // Cut to a shape, a picture has whole pixels and so is up to one off it: then all of it is that shape.
  if (Math.abs(width - height * ratio) < 1 || Math.abs(height - width / ratio) < 1) ratio = width / height;
  const halfHeight = Math.min(width / ratio, height) / 2;
  return { x: 0, y: 0, halfWidth: halfHeight * ratio, halfHeight };
}

/** An edge the frame stays inside of: the way out to it, how far the frame reaches that way, and how far it may. */
interface Edge { x: number; y: number; half: number; most: number }

function edges({ halfWidth, halfHeight }: Frame, { width, height }: Size, degrees: number): Edge[] {
  const cos = Math.cos(radians(degrees));
  const sin = Math.sin(radians(degrees));
  // A turned picture's outermost pixels are half clear.
  const clear = degrees === 0 ? 0 : 1;
  const pair = (x: number, y: number, half: number, side: number): Edge[] =>
    [{ x, y, half, most: Math.max(0.5, side) }, { x: -x, y: -y, half, most: Math.max(0.5, side) }];
  return [
    // The frame stays on the picture's own place on the stage, where it can be seen and dragged…
    pair(1, 0, halfWidth, width / 2),
    pair(0, 1, halfHeight, height / 2),
    // …and on the turned picture, so that no corner comes out empty.
    pair(cos, sin, halfWidth * cos + halfHeight * Math.abs(sin), width / 2 - clear),
    pair(-sin, cos, halfWidth * Math.abs(sin) + halfHeight * cos, height / 2 - clear),
  ].flat();
}

/** How much of the way to each edge the frame takes: over 1 it is outside. Each changes evenly with the frame. */
const reach = (frame: Frame, size: Size, degrees: number): number[] =>
  edges(frame, size, degrees).map(({ x, y, half, most }) => (x * frame.x + y * frame.y + half) / most);

/** Goes from a frame that is inside towards another, as far as the picture allows. Two of one shape keep that shape. */
function towards(from: Frame, to: Frame, size: Size, degrees: number): Frame {
  const start = reach(from, size, degrees);
  // (The least bit over is a rounding, not a step outside: a frame at an edge can still go along it.)
  const parts = reach(to, size, degrees).map((end, i) => (end > 1 + 1e-9 ? (1 - start[i]!) / (end - start[i]!) : 1));
  const part = Math.max(0, Math.min(...parts));
  const mix = (a: number, b: number) => a + (b - a) * part;
  return {
    x: mix(from.x, to.x), y: mix(from.y, to.y),
    halfWidth: mix(from.halfWidth, to.halfWidth), halfHeight: mix(from.halfHeight, to.halfHeight),
  };
}

/** The frame the person set, drawn in towards the middle where the turned picture leaves less room. */
export const fitFrame = (wanted: Frame, size: Size, degrees: number): Frame => towards(MIDDLE, wanted, size, degrees);

/** The frame moved to the place nearest to (x, y) that is still inside: along an edge it slides. */
function moveFrame(from: Frame, x: number, y: number, size: Size, degrees: number): Frame {
  const sides = edges(from, size, degrees).map((edge) => ({ ...edge, most: edge.most - edge.half }));
  const isInside = (at: { x: number; y: number }) => sides.every((side) => side.x * at.x + side.y * at.y <= side.most + 1e-6);
  const places = [{ x, y }];
  // Where that is outside, the nearest place is straight in from it on one of the sides, or where two sides meet.
  sides.forEach((a, i) => {
    const over = a.x * x + a.y * y - a.most;
    places.push({ x: x - a.x * over, y: y - a.y * over });
    for (const b of sides.slice(i + 1)) {
      const cross = a.x * b.y - a.y * b.x;
      if (Math.abs(cross) > 1e-9) places.push({ x: (a.most * b.y - b.most * a.y) / cross, y: (a.x * b.most - b.x * a.most) / cross });
    }
  });
  const far = (at: { x: number; y: number }) => Math.hypot(at.x - x, at.y - y);
  const nearest = places.filter(isInside).sort((a, b) => far(a) - far(b))[0];
  return { ...from, ...nearest };
}

/** The frame once one of its handles has been dragged by (dx, dy). The opposite side stays; `ratio` keeps the shape. */
export function dragFrame(from: Frame, handle: Handle, dx: number, dy: number, ratio: number | null, size: Size, degrees: number): Frame {
  if (handle === 'move') return moveFrame(from, from.x + dx, from.y + dy, size, degrees);
  from = wholeFrame(from, size, degrees);
  const go = (start: Frame, change: Partial<Frame>) => towards(start, { ...start, ...change }, size, degrees);
  const right = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
  const down = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  // One pixel is the least.
  const wide = (halfWidth: number) => ({ halfWidth, x: from.x + right * (halfWidth - from.halfWidth) });
  const tall = (halfHeight: number) => ({ halfHeight, y: from.y + down * (halfHeight - from.halfHeight) });
  if (ratio === null) {
    const across = go(from, wide(Math.max(0.5, from.halfWidth + (right * dx) / 2)));
    return go(across, tall(Math.max(0.5, from.halfHeight + (down * dy) / 2)));
  }
  // The longer of the two ways counts, both as a change of the width.
  const [byWidth, byHeight] = [right * dx, down * dy * ratio];
  const more = Math.abs(byWidth) > Math.abs(byHeight) ? byWidth : byHeight;
  const halfWidth = Math.max(0.5, 0.5 * ratio, from.halfWidth + more / 2);
  return go(from, { ...wide(halfWidth), ...tall(halfWidth / ratio) });
}

/** The frame's edges on the turned picture, in its pixels: whole ones, as they are cut, while the picture lies straight. */
export function frameBox({ x, y, halfWidth, halfHeight }: Frame, picture: Size, degrees: number) {
  const along = (middle: number, half: number, side: number) => {
    if (degrees === 0) {
      // The length by itself, so that a move never changes it; a half goes up in it and down in the start, so that a
      // side on a whole pixel stays there while the opposite one is dragged.
      const length = Math.max(1, Math.round(2 * half));
      return { start: Math.max(0, Math.min(side - length, Math.ceil(middle - half - 0.5))), length };
    }
    const length = Math.max(1, Math.floor(2 * half + 1e-6));
    return { start: middle - length / 2, length };
  };
  const across = along(picture.width / 2 + x, halfWidth, picture.width);
  const down = along(picture.height / 2 + y, halfHeight, picture.height);
  return { left: across.start, top: down.start, width: across.length, height: down.length };
}

/** The frame with its edges on the whole pixels that are cut. On a turned picture it stays as it is. */
export function wholeFrame(frame: Frame, picture: Size, degrees: number): Frame {
  if (degrees !== 0) return frame;
  const { left, top, width, height } = frameBox(frame, picture, degrees);
  return { x: left + (width - picture.width) / 2, y: top + (height - picture.height) / 2, halfWidth: width / 2, halfHeight: height / 2 };
}

/** The frame once one of its numbers has been typed: where it starts, or how large it is from there; `ratio` keeps the shape. */
export function typeFrame(
  from: Frame, side: 'left' | 'top' | 'width' | 'height', value: number, ratio: number | null, picture: Size, degrees: number,
): Frame {
  const box = frameBox(from, picture, degrees);
  // Whole pixels, and none farther than the picture's corners are from each other: a longer number says no more than that.
  const far = Math.hypot(picture.width, picture.height);
  value = Math.round(Math.max(-far, Math.min(far, value)));
  // Straight there, as far as there is room: the other number stays, where a drag would slide along the edge.
  if (side === 'left') return towards(from, { ...from, x: from.x + value - box.left }, picture, degrees);
  if (side === 'top') return towards(from, { ...from, y: from.y + value - box.top }, picture, degrees);
  const across = side === 'width';
  // The side that was typed starts where its box says. The other one keeps the frame's own start: on a turned picture its
  // box is rounded inside the frame, and from there each number would move the frame a bit.
  const left = across ? box.left - picture.width / 2 : from.x - from.halfWidth;
  const top = across ? from.y - from.halfHeight : box.top - picture.height / 2;
  const sized = (width: number, height: number): Frame =>
    ({ x: left + width / 2, y: top + height / 2, halfWidth: width / 2, halfHeight: height / 2 });
  if (ratio === null) {
    const typed = Math.max(1, value);
    return towards(from, across ? sized(typed, 2 * from.halfHeight) : sized(2 * from.halfWidth, typed), picture, degrees);
  }
  // One pixel is the least, of the other side too.
  const width = Math.max(1, ratio, across ? value : value * ratio);
  // A locked shape grows from its corner, so that it is that shape also where the picture ends first.
  return towards(sized(0, 0), sized(width, width / ratio), picture, degrees);
}

/** Turns the picture about its middle, clockwise. */
export function turnMatrix({ width, height }: Size, degrees: number): Matrix {
  const cos = Math.cos(radians(degrees));
  const sin = Math.sin(radians(degrees));
  return [cos, sin, -sin, cos, (width - cos * width + sin * height) / 2, (height - sin * width - cos * height) / 2];
}

/** What Apply makes: the turned picture inside the frame. */
export function cropResult(frame: Frame, picture: Size, degrees: number): Result {
  const { left, top, width, height } = frameBox(frame, picture, degrees);
  const [a, b, c, d, e, f] = turnMatrix(picture, degrees);
  return { width, height, matrix: [a, b, c, d, e - left, f - top] };
}

/** A quarter turn, or a mirror image. */
export function turnResult({ width, height }: Size, turn: Turn): Result {
  switch (turn) {
    case 'left': return { width: height, height: width, matrix: [0, -1, 1, 0, 0, width] };
    case 'right': return { width: height, height: width, matrix: [0, 1, -1, 0, height, 0] };
    case 'flip-across': return { width, height, matrix: [-1, 0, 0, 1, width, 0] };
    case 'flip-down': return { width, height, matrix: [1, 0, 0, -1, 0, height] };
  }
}

/** The same frame and angle once the picture under them has been turned. */
export function turnFrame({ x, y, halfWidth, halfHeight }: Frame, degrees: number, turn: Turn): { frame: Frame; degrees: number } {
  switch (turn) {
    case 'left': return { frame: { x: y, y: -x, halfWidth: halfHeight, halfHeight: halfWidth }, degrees };
    case 'right': return { frame: { x: -y, y: x, halfWidth: halfHeight, halfHeight: halfWidth }, degrees };
    case 'flip-across': return { frame: { x: -x, y, halfWidth, halfHeight }, degrees: -degrees };
    case 'flip-down': return { frame: { x, y: -y, halfWidth, halfHeight }, degrees: -degrees };
  }
}

/** Draws a result on a canvas of its own. */
export function drawResult(bitmap: ImageBitmap, { width, height, matrix }: Result): ImageBitmap {
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('crop: no 2D canvas');
  context.imageSmoothingQuality = 'high';
  context.setTransform(...matrix);
  context.drawImage(bitmap, 0, 0);
  // Safari gives null, whatever its type says, for a canvas over its size limit.
  const result = canvas.transferToImageBitmap() as ImageBitmap | null;
  if (!result) throw new Error('crop: the canvas is too large');
  return result;
}
