import type { Mask, Point } from '@hubnx/picture-models';
import type { Pixels } from '../adjust';

/** Integer coordinates are pixel centres. Pressure and hardness range from 0 to 1. */
export type Sample = Point & { pressure?: number };
export type Brush = { size: number; spacing?: number; hardness?: number };
export type Dab = Point & { pressure: number; radius: number; hardness: number };

// Allocate coverage in blocks so a thin diagonal doesn't need a second picture-sized buffer.
const blockSize = 1024;
type Coverage = { source: Uint8ClampedArray; blocks: Float32Array[] };
type Stroke = ReturnType<typeof createStroke>;

/** Size is the diameter in pixels. Pressure scales the diameter, spacing uses the full size. */
export function createStroke({ size, spacing = 0.15, hardness = 1 }: Brush) {
  const step = size * spacing;
  if (step <= 0) throw new RangeError('Brush size and spacing must be positive');
  const tolerance = step * 1e-9;
  let previous: Required<Sample> | undefined;
  let leftover = 0;
  let buffer: Coverage | undefined;

  function coverage(target: Mask | Pixels): Coverage {
    return buffer ??= {
      source: 'values' in target ? target.values : target.data,
      blocks: new Array(Math.ceil(target.width * target.height / blockSize)),
    };
  }

  function dab(x: number, y: number, pressure: number): Dab {
    return { x, y, pressure, radius: size * pressure / 2, hardness };
  }

  function add({ x, y, pressure = 1 }: Sample): Dab[] {
    const start = previous;
    previous = { x, y, pressure };
    if (!start) {
      // The batch returned by end() still needs the previous stroke's coverage.
      buffer = undefined;
      return [dab(x, y, pressure)];
    }

    const dx = x - start.x, dy = y - start.y;
    const length = Math.hypot(dx, dy);
    const distance = leftover + length;
    const count = Math.floor((distance + tolerance) / step);
    const remainder = distance - count * step;
    // Even a tiny interpolation error can drop a pixel on the hard edge.
    const atEndpoint = count > 0 && remainder <= tolerance;
    const interiorCount = atEndpoint ? count - 1 : count;
    const result: Dab[] = [];
    for (let i = 1; i <= interiorCount; i++) {
      const t = (i * step - leftover) / length;
      const dabPressure = start.pressure + t * (pressure - start.pressure);
      result.push(dab(start.x + t * dx, start.y + t * dy, dabPressure));
    }
    if (atEndpoint) result.push(dab(x, y, pressure));
    leftover = atEndpoint ? 0 : remainder;
    return result;
  }

  // A short tail doesn't get an extra dab, which would darken the tip.
  function end(): Dab[] {
    const tail = previous && leftover > step / 2 + tolerance
      ? [dab(previous.x, previous.y, previous.pressure)] : [];
    previous = undefined;
    leftover = 0;
    return tail;
  }

  return { add, end, coverage };
}

export function dabs(samples: readonly Sample[], brush: Brush): Dab[] {
  const stroke = createStroke(brush);
  const result = samples.flatMap(stroke.add);
  result.push(...stroke.end());
  return result;
}

/** Flow fills a fraction of the remaining coverage per dab. Opacity scales the whole stroke. */
type Strength = { opacity: number; flow: number };
type MaskOptions = Strength & { mode: 'add' | 'erase' };
type Rectangle = Point & { width: number; height: number };

// Blend from the original bytes to avoid rounding between dabs.
function paint(
  { width, height }: Pick<Mask, 'width' | 'height'>,
  blocks: Float32Array[],
  dabs: readonly Dab[],
  { opacity, flow }: Strength,
  blend: (pixel: number, amount: number) => boolean,
): Rectangle | null {
  if (!opacity || !flow) return null;
  let left = width, top = height, right = -1, bottom = -1;

  for (const { x, y, radius, hardness } of dabs) {
    if (!radius) continue;
    const radiusSquared = radius * radius;
    const core = radius * hardness;
    const coreSquared = core * core;
    const first = Math.max(0, Math.ceil(x - radius));
    const last = Math.min(width - 1, Math.floor(x + radius));
    const end = Math.min(height - 1, Math.floor(y + radius));
    for (let row = Math.max(0, Math.ceil(y - radius)); row <= end; row++) {
      const dySquared = (row - y) ** 2;
      const rowStart = row * width;
      for (let column = first; column <= last; column++) {
        const squared = (column - x) ** 2 + dySquared;
        if (squared > radiusSquared) continue;
        let strength = flow;
        if (squared > coreSquared) {
          const t = (radius - Math.sqrt(squared)) / (radius - core);
          strength *= t * t * (3 - 2 * t);
        }

        const pixel = rowStart + column;
        const block = blocks[Math.floor(pixel / blockSize)] ??= new Float32Array(blockSize);
        const offset = pixel % blockSize;
        const before = block[offset]!;
        if (before === 1 || !strength) continue;
        block[offset] = before + (1 - before) * strength;
        if (!blend(pixel, opacity * block[offset]!)) continue;
        left = Math.min(left, column);
        right = Math.max(right, column);
        top = Math.min(top, row);
        bottom = Math.max(bottom, row);
      }
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** Pass the previous result and the same stroke for each batch, including end(). */
export function paintMask(mask: Mask, dabs: readonly Dab[], options: MaskOptions, stroke: Stroke) {
  const { source, blocks } = stroke.coverage(mask);
  const values = mask.values.slice();
  const target = options.mode === 'add' ? 255 : 0;
  const changed = paint(mask, blocks, dabs, options, (pixel, amount) => {
    const original = source[pixel]!;
    values[pixel] = original + (target - original) * amount;
    return values[pixel] !== mask.values[pixel];
  });
  return { mask: { width: mask.width, height: mask.height, values }, changed };
}

type Colour = readonly [red: number, green: number, blue: number];
type ImageOptions = Strength & ({ mode: 'paint'; colour: Colour } | { mode: 'erase'; colour?: Colour });

/** Pass the previous result and the same stroke for each batch, including end(). */
export function paintImage(image: Pixels, dabs: readonly Dab[], options: ImageOptions, stroke: Stroke) {
  const { source, blocks } = stroke.coverage(image);
  const data = image.data.slice();
  const changed = paint(image, blocks, dabs, options, (pixel, amount) => {
    const index = pixel * 4;
    const alpha = source[index + 3]!;
    const kept = alpha * (1 - amount);
    if (options.mode === 'erase') {
      data[index + 3] = kept;
      return data[index + 3] !== image.data[index + 3];
    }

    // Source over, converted back to straight RGBA for ImageData.
    const added = 255 * amount;
    const total = added + kept;
    data[index + 3] = total;
    if (!data[index + 3]) return false;
    let different = data[index + 3] !== image.data[index + 3];
    for (let channel = 0; channel < 3; channel++) {
      const original = source[index + channel]!;
      data[index + channel] = (options.colour[channel]! * added + original * kept) / total;
      if (data[index + channel] !== image.data[index + channel]) different = true;
    }
    return different;
  });
  return { image: { width: image.width, height: image.height, data }, changed };
}
