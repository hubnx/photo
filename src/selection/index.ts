export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export type Mask = { width: number; height: number; values: Uint8ClampedArray };
export type Rect = { x: number; y: number; width: number; height: number };
export type Point = { x: number; y: number };
export type MagicWandOptions = {
  tolerance: number;
  contiguous?: boolean;
  sampleAll?: boolean;
  composite?: Pixels;
};

const INF = 1e15;
const blank = (width: number, height: number): Mask => ({ width, height, values: new Uint8ClampedArray(width * height) });
const copy = ({ width, height, values }: Mask): Mask => ({ width, height, values: new Uint8ClampedArray(values) });

export function rectangle(width: number, height: number, rect: Rect): Mask {
  const mask = blank(width, height);
  const x0 = Math.max(0, rect.x), x1 = Math.min(width, rect.x + rect.width);
  const y0 = Math.max(0, rect.y), y1 = Math.min(height, rect.y + rect.height);
  if (x1 <= x0 || y1 <= y0) return mask;
  const xStart = Math.floor(x0), xEnd = Math.ceil(x1);
  const yStart = Math.floor(y0), yEnd = Math.ceil(y1);
  const integerX = x0 === xStart && x1 === xEnd;
  for (let y = yStart; y < yEnd; y++) {
    const cy = Math.min(y + 1, y1) - Math.max(y, y0);
    const row = y * width;
    if (cy === 1 && integerX) { mask.values.fill(255, row + xStart, row + xEnd); continue; }
    for (let x = xStart; x < xEnd; x++) {
      mask.values[row + x] = Math.round(255 * (Math.min(x + 1, x1) - Math.max(x, x0)) * cy);
    }
  }
  return mask;
}

export function ellipse(width: number, height: number, rect: Rect): Mask {
  const mask = blank(width, height);
  const rx = rect.width / 2, ry = rect.height / 2;
  if (rx <= 0 || ry <= 0) return mask;
  const cx = rect.x + rx, cy = rect.y + ry;
  const xStart = Math.max(0, Math.floor(rect.x)), xEnd = Math.min(width, Math.ceil(rect.x + rect.width));
  const yStart = Math.max(0, Math.floor(rect.y)), yEnd = Math.min(height, Math.ceil(rect.y + rect.height));
  const invRx = 1 / rx, invRy = 1 / ry;
  // 16 vertical sub-scanlines with analytical horizontal chords keep thin and 1 px ellipses within 2% of pi*rx*ry.
  const subSamples = 16;
  const spanLeft = new Float64Array(subSamples);
  const spanRight = new Float64Array(subSamples);
  for (let y = yStart; y < yEnd; y++) {
    const minDy = y <= cy && cy <= y + 1 ? 0 : Math.min(Math.abs(y - cy), Math.abs(y + 1 - cy));
    const maxDy = Math.max(Math.abs(y - cy), Math.abs(y + 1 - cy));
    const minDy2 = (minDy * invRy) ** 2, maxDy2 = (maxDy * invRy) ** 2;
    if (minDy2 >= 1) continue;
    let spansReady = false;
    const row = y * width;
    for (let x = xStart; x < xEnd; x++) {
      const maxDx = Math.max(Math.abs(x - cx), Math.abs(x + 1 - cx));
      if ((maxDx * invRx) ** 2 + maxDy2 <= 1) { mask.values[row + x] = 255; continue; }
      const minDx = x <= cx && cx <= x + 1 ? 0 : Math.min(Math.abs(x - cx), Math.abs(x + 1 - cx));
      if ((minDx * invRx) ** 2 + minDy2 >= 1) continue;
      if (!spansReady) {
        for (let s = 0; s < subSamples; s++) {
          const ny = (y + (s + 0.5) / subSamples - cy) * invRy;
          const ny2 = ny * ny;
          if (ny2 < 1) {
            const half = rx * Math.sqrt(1 - ny2);
            spanLeft[s] = cx - half;
            spanRight[s] = cx + half;
          } else {
            spanLeft[s] = 0;
            spanRight[s] = 0;
          }
        }
        spansReady = true;
      }
      let cover = 0;
      for (let s = 0; s < subSamples; s++) {
        const overlap = Math.min(x + 1, spanRight[s]!) - Math.max(x, spanLeft[s]!);
        if (overlap > 0) cover += overlap;
      }
      if (cover > 0) mask.values[row + x] = Math.round((cover / subSamples) * 255);
    }
  }
  return mask;
}

export function lasso(width: number, height: number, points: readonly Point[]): Mask {
  const mask = blank(width, height);
  const count = points.length;
  if (count < 3) return mask;
  let minX = width, minY = height, maxX = 0, maxY = 0;
  for (const { x, y } of points) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const xStart = Math.max(0, Math.floor(minX)), xEnd = Math.min(width, Math.ceil(maxX));
  const yStart = Math.max(0, Math.floor(minY)), yEnd = Math.min(height, Math.ceil(maxY));
  if (xEnd <= xStart || yEnd <= yStart) return mask;
  // 8 vertical sub-scanlines with analytical horizontal coverage anti-alias edges while keeping squares exact.
  const subSamples = 8;
  const crossings = new Float64Array(count);
  const rowCover = new Float32Array(width);
  for (let y = yStart; y < yEnd; y++) {
    for (let s = 0; s < subSamples; s++) {
      const sy = y + (s + 0.5) / subSamples;
      let hits = 0;
      for (let i = 0, prev = count - 1; i < count; prev = i++) {
        const a = points[prev]!, b = points[i]!;
        if ((a.y <= sy && b.y > sy) || (b.y <= sy && a.y > sy)) {
          crossings[hits++] = a.x + ((sy - a.y) / (b.y - a.y)) * (b.x - a.x);
        }
      }
      for (let i = 1; i < hits; i++) {
        const value = crossings[i]!;
        let j = i - 1;
        while (j >= 0 && crossings[j]! > value) { crossings[j + 1] = crossings[j]!; j--; }
        crossings[j + 1] = value;
      }
      for (let i = 0; i + 1 < hits; i += 2) {
        const left = Math.max(0, crossings[i]!), right = Math.min(width, crossings[i + 1]!);
        if (right <= left) continue;
        const leftPx = Math.floor(left), rightPx = Math.floor(right);
        if (leftPx === rightPx) {
          rowCover[leftPx]! += right - left;
        } else {
          rowCover[leftPx]! += leftPx + 1 - left;
          for (let x = leftPx + 1; x < rightPx; x++) rowCover[x]! += 1;
          if (rightPx < width) rowCover[rightPx]! += right - rightPx;
        }
      }
    }
    for (let x = xStart, row = y * width; x < xEnd; x++) {
      const cover = rowCover[x]!;
      if (cover > 0) { mask.values[row + x] = Math.round((cover / subSamples) * 255); rowCover[x] = 0; }
    }
  }
  return mask;
}

export function magicWand(image: Pixels, point: Point, options: MagicWandOptions): Mask {
  const { tolerance, contiguous = true, sampleAll = false, composite } = options;
  const { width, height, data } = sampleAll && composite ? composite : image;
  const mask = blank(width, height);
  const startX = Math.floor(point.x), startY = Math.floor(point.y);
  if (startX < 0 || startX >= width || startY < 0 || startY >= height) return mask;
  const base = (startY * width + startX) * 4;
  const r0 = data[base]!, g0 = data[base + 1]!, b0 = data[base + 2]!, a0 = data[base + 3]!;
  const matches = (index: number) => {
    const o = index * 4;
    return Math.abs(data[o]! - r0) <= tolerance && Math.abs(data[o + 1]! - g0) <= tolerance
      && Math.abs(data[o + 2]! - b0) <= tolerance && Math.abs(data[o + 3]! - a0) <= tolerance;
  };
  if (!contiguous) {
    for (let i = 0; i < mask.values.length; i++) if (matches(i)) mask.values[i] = 255;
    return mask;
  }
  const stack = [startY * width + startX];
  const scanRow = (y: number, left: number, right: number) => {
    if (y < 0 || y >= height) return;
    let inSpan = false;
    for (let x = left, row = y * width; x <= right; x++) {
      const idx = row + x;
      if (mask.values[idx] === 0 && matches(idx)) { if (!inSpan) { stack.push(idx); inSpan = true; } }
      else inSpan = false;
    }
  };
  while (stack.length > 0) {
    const seed = stack.pop()!;
    if (mask.values[seed] !== 0) continue;
    const y = Math.floor(seed / width), row = y * width;
    let left = seed - row, right = left;
    while (left > 0 && mask.values[row + left - 1] === 0 && matches(row + left - 1)) left--;
    while (right + 1 < width && mask.values[row + right + 1] === 0 && matches(row + right + 1)) right++;
    mask.values.fill(255, row + left, row + right + 1);
    scanRow(y - 1, left, right);
    scanRow(y + 1, left, right);
  }
  return mask;
}

function boxPass(
  src: Float32Array, dst: Float32Array,
  lines: number, length: number, lineStride: number, step: number, radius: number,
) {
  const scale = 1 / (2 * radius + 1), last = length - 1;
  for (let line = 0; line < lines; line++) {
    const base = line * lineStride;
    let sum = src[base]! * (radius + 1);
    for (let i = 1; i <= radius; i++) sum += src[base + Math.min(i, last) * step]!;
    for (let i = 0; i < length; i++) {
      dst[base + i * step] = sum * scale;
      sum += src[base + Math.min(i + radius + 1, last) * step]! - src[base + Math.max(i - radius, 0) * step]!;
    }
  }
}

export function feather(mask: Mask, radius: number): Mask {
  const { width, height, values } = mask;
  if (radius <= 0 || values.length === 0) return copy(mask);
  // Three box passes approximate a Gaussian in O(width * height) regardless of radius.
  let lower = Math.floor(Math.sqrt(4 * radius * radius + 1));
  if (lower % 2 === 0) lower--;
  const rawCount = Math.round((3 * lower * lower + 12 * lower + 9 - 12 * radius * radius) / (4 * lower + 4));
  const lowerCount = Math.max(0, Math.min(lower === 1 ? 2 : 3, rawCount));
  const src = new Float32Array(values), tmp = new Float32Array(values.length);
  for (let pass = 0; pass < 3; pass++) {
    const boxRadius = ((pass < lowerCount ? lower : lower + 2) - 1) / 2;
    if (boxRadius === 0) continue;
    boxPass(src, tmp, height, width, width, 1, boxRadius);
    boxPass(tmp, src, width, height, 1, width, boxRadius);
  }
  return { width, height, values: new Uint8ClampedArray(src) };
}

// Felzenszwalb-Huttenlocher 1D squared Euclidean distance transform in O(n).
// When srcVal and outVal are given, also carries the nearest seed's coverage value.
function dt1d(
  f: Float64Array, n: number, v: Int32Array, z: Float64Array, out: Float64Array,
  srcVal?: Uint8ClampedArray, outVal?: Uint8ClampedArray,
) {
  let k = -1;
  for (let q = 0; q < n; q++) {
    const fq = f[q]!;
    if (fq >= INF) continue;
    let s = -Infinity;
    while (k >= 0) {
      const r = v[k]!;
      s = ((fq + q * q) - (f[r]! + r * r)) / (2 * (q - r));
      // Keep zero-width parabolas when carrying coverage so multi-way distance ties retain every tied seed.
      if (srcVal ? s >= z[k]! : s > z[k]!) break;
      k--;
    }
    v[++k] = q;
    z[k] = k === 0 ? -Infinity : s;
    z[k + 1] = Infinity;
  }
  if (k < 0) { out.fill(INF, 0, n); return; }
  for (let q = 0, j = 0; q < n; q++) {
    while (z[j + 1]! < q) j++;
    const r = v[j]!, d = q - r;
    out[q] = d * d + f[r]!;
    if (srcVal && outVal) {
      let val = srcVal[r]!;
      while (j < k && z[j + 1] === q) {
        j++;
        if (srcVal[v[j]!]! > val) val = srcVal[v[j]!]!;
      }
      outVal[q] = val;
    }
  }
}

function morph(mask: Mask, px: number, mode: 'grow' | 'shrink'): Mask {
  const { width, height, values } = mask;
  if (px <= 0 || values.length === 0) return copy(mask);
  const maxDim = Math.max(width, height);
  const f = new Float64Array(maxDim), out = new Float64Array(maxDim);
  const v = new Int32Array(maxDim), z = new Float64Array(maxDim + 1);
  const grid = new Float64Array(values.length);
  const isGrow = mode === 'grow';
  const gridVal = isGrow ? new Uint8ClampedArray(values.length) : undefined;
  const valIn = isGrow ? new Uint8ClampedArray(maxDim) : undefined;
  const valOut = isGrow ? new Uint8ClampedArray(maxDim) : undefined;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const val = values[row + x]!;
      f[x] = ((val > 0) === isGrow) ? 0 : INF;
      if (valIn) valIn[x] = val;
    }
    dt1d(f, width, v, z, out, valIn, valOut);
    grid.set(out.subarray(0, width), row);
    if (gridVal && valOut) gridVal.set(valOut.subarray(0, width), row);
  }
  const result = blank(width, height), limit = px * px;
  for (let x = 0; x < width; x++) {
    // Outside the canvas is unselected, so pixels within px of any image edge cannot survive shrink.
    if (!isGrow && (x + 1 <= px || width - x <= px)) continue;
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      f[y] = grid[idx]!;
      if (valIn && gridVal) valIn[y] = gridVal[idx]!;
    }
    dt1d(f, height, v, z, out, valIn, valOut);
    for (let y = 0; y < height; y++) {
      const idx = y * width + x;
      if (isGrow) {
        if (out[y]! <= limit) result.values[idx] = values[idx]! > 0 ? values[idx]! : valOut![y]!;
      } else if (out[y]! > limit && y + 1 > px && height - y > px) {
        result.values[idx] = values[idx]!;
      }
    }
  }
  return result;
}

export const grow = (mask: Mask, px: number): Mask => morph(mask, px, 'grow');
export const shrink = (mask: Mask, px: number): Mask => morph(mask, px, 'shrink');

export function invert(mask: Mask): Mask {
  const result = blank(mask.width, mask.height);
  for (let i = 0; i < mask.values.length; i++) result.values[i] = 255 - mask.values[i]!;
  return result;
}

function combine(a: Mask, b: Mask, op: (x: number, y: number) => number): Mask {
  const result = blank(a.width, a.height);
  for (let i = 0; i < a.values.length; i++) result.values[i] = op(a.values[i]!, b.values[i]!);
  return result;
}

export const add = (a: Mask, b: Mask): Mask => combine(a, b, (x, y) => x + y);
export const subtract = (a: Mask, b: Mask): Mask => combine(a, b, (x, y) => x - y);
export const intersect = (a: Mask, b: Mask): Mask => combine(a, b, Math.min);

export function bounds({ width, height, values }: Mask): Rect | null {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0, row = y * width; x < width; x++) {
      if (values[row + x]! === 0) continue;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}
