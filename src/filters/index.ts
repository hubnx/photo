import type { Pixels } from '../adjust';

function copy({ width, height, data }: Pixels) {
  return { width, height, data: data.slice() };
}

function boxAverage(source: Float64Array, target: Float64Array, length: number, radius: number) {
  let start = 0;
  let end = Math.min(radius + 1, length);
  let sum = 0;
  for (let i = 0; i < end; i++) sum += source[i]!;

  for (let i = 0; i < length; i++) {
    target[i] = sum / (end - start);
    if (i >= radius) sum -= source[start++]!;
    if (end < length) sum += source[end++]!;
  }
}

/** Radius is the half-width in pixels of each of the three boxes. */
export function gaussianBlur(image: Pixels, radius: number) {
  return blur(image, radius);
}

type Sharpen = { amount: number; radius: number; threshold: number };

/** Amount is a multiplier on channel differences above the threshold in byte levels. */
export function unsharpMask(image: Pixels, { amount, radius, threshold }: Sharpen) {
  if (amount === 0) return copy(image);
  return blur(image, radius, { amount, threshold });
}

function blur(image: Pixels, radius: number, sharpen?: Pick<Sharpen, 'amount' | 'threshold'>) {
  radius = Math.round(radius);
  if (radius === 0) return copy(image);
  const { width, height, data } = image;
  const result = sharpen ? data.slice() : new Uint8ClampedArray(data.length);
  const line = new Float64Array(Math.max(width, height));
  const scratch = new Float64Array(line.length);

  // Separable passes commute, so finish all three while the line is in memory.
  function blurLine(plane: Float32Array, start: number, stride: number, length: number) {
    for (let i = 0; i < length; i++) line[i] = plane[start + i * stride]!;
    boxAverage(line, scratch, length, radius);
    boxAverage(scratch, line, length, radius);
    boxAverage(line, scratch, length, radius);
    for (let i = 0; i < length; i++) plane[start + i * stride] = scratch[i]!;
  }

  function blurPlane(plane: Float32Array) {
    for (let y = 0; y < height; y++) blurLine(plane, y * width, 1, width);
    for (let x = 0; x < width; x++) blurLine(plane, x, width, height);
  }

  // Keep unrounded alpha for division and reuse one plane for all three colors.
  const alpha = new Float32Array(width * height);
  const color = new Float32Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) alpha[i] = data[4 * i + 3]!;
  blurPlane(alpha);
  if (!sharpen) {
    for (let i = 0; i < alpha.length; i++) result[4 * i + 3] = alpha[i]!;
  }
  for (let channel = 0; channel < 3; channel++) {
    for (let i = 0; i < color.length; i++) {
      color[i] = data[4 * i + channel]! * data[4 * i + 3]!;
    }
    blurPlane(color);
    for (let i = 0; i < color.length; i++) {
      if (!result[4 * i + 3]) continue;
      const index = 4 * i + channel;
      const weight = alpha[i]!;
      if (sharpen) {
        // Compare at the same coverage, even when blurred alpha would round to zero.
        const source = data[index]!;
        const difference = (source * weight - color[i]!) / weight;
        if (Math.abs(difference) > sharpen.threshold) result[index] = source + sharpen.amount * difference;
      } else {
        result[index] = color[i]! / weight;
      }
    }
  }
  return { width, height, data: result };
}

type Noise = { amount: number; monochrome: boolean; seed: number };

/** Uniform noise with a maximum change of amount byte levels per channel. */
export function addNoise({ width, height, data }: Pixels, { amount, monochrome, seed }: Noise) {
  function sample() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return (seed / 0x80000000 - 1) * amount;
  }

  const result = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const noise = sample();
    result[i] = data[i]! + noise;
    result[i + 1] = data[i + 1]! + (monochrome ? noise : sample());
    result[i + 2] = data[i + 2]! + (monochrome ? noise : sample());
    result[i + 3] = data[i + 3]!;
  }
  return { width, height, data: result };
}

export function pixelate(image: Pixels, cellSize: number) {
  cellSize = Math.round(cellSize);
  if (cellSize <= 1) return copy(image);
  const { width, height, data } = image;
  const result = new Uint8ClampedArray(data.length);
  for (let top = 0; top < height; top += cellSize) {
    const bottom = Math.min(top + cellSize, height);
    for (let left = 0; left < width; left += cellSize) {
      const right = Math.min(left + cellSize, width);
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const i = (y * width + x) * 4;
          const weight = data[i + 3]!;
          red += data[i]! * weight;
          green += data[i + 1]! * weight;
          blue += data[i + 2]! * weight;
          alpha += weight;
        }
      }
      if (alpha === 0) continue;
      red /= alpha;
      green /= alpha;
      blue /= alpha;
      alpha /= (right - left) * (bottom - top);
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const i = (y * width + x) * 4;
          result[i] = red;
          result[i + 1] = green;
          result[i + 2] = blue;
          result[i + 3] = alpha;
        }
      }
    }
  }
  return { width, height, data: result };
}
