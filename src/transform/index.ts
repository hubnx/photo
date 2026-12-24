export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export type Point = { readonly x: number; readonly y: number };
export type Quad = readonly [Point, Point, Point, Point];
export type Guide = readonly [Point, Point];
export type Size = { readonly width: number; readonly height: number };
/** Row-major 3×3 projective transformation matrix. */
export type Matrix3 = readonly [
  number, number, number,
  number, number, number,
  number, number, number,
];

const EPSILON = 1e-12;

export function transformPoint(matrix: Matrix3, point: Point): Point {
  const gx = matrix[6] * point.x, hy = matrix[7] * point.y, k = matrix[8];
  const w = gx + hy + k;
  const wScale = Math.abs(gx) + Math.abs(hy) + Math.abs(k);
  if (!(Math.abs(w) > wScale * EPSILON)) throw new Error('Point maps to infinity');
  const x = (matrix[0] * point.x + matrix[1] * point.y + matrix[2]) / w;
  const y = (matrix[3] * point.x + matrix[4] * point.y + matrix[5]) / w;
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Point maps to infinity');
  return { x, y };
}

function solve6(rows: number[][]): [number, number, number, number, number, number] {
  let maxEntry = 0;
  for (let row = 0; row < 6; row++) {
    const line = rows[row]!;
    for (let col = 0; col < 6; col++) {
      const abs = Math.abs(line[col]!);
      if (abs > maxEntry) maxEntry = abs;
    }
  }
  const pivotTolerance = maxEntry * EPSILON;
  for (let col = 0; col < 6; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(rows[col]![col]!);
    for (let row = col + 1; row < 6; row++) {
      const value = Math.abs(rows[row]![col]!);
      if (value > maxAbs) { maxAbs = value; pivotRow = row; }
    }
    if (!(maxAbs > pivotTolerance)) throw new Error('Degenerate homography: points are collinear');
    if (pivotRow !== col) [rows[col], rows[pivotRow]] = [rows[pivotRow]!, rows[col]!];
    const pivot = rows[col]!;
    const invPivot = 1 / pivot[col]!;
    for (let row = col + 1; row < 6; row++) {
      const target = rows[row]!;
      const factor = target[col]! * invPivot;
      if (factor === 0) continue;
      for (let k = col + 1; k < 7; k++) target[k]! -= factor * pivot[k]!;
    }
  }
  const solution: [number, number, number, number, number, number] = [0, 0, 0, 0, 0, 0];
  for (let row = 5; row >= 0; row--) {
    const line = rows[row]!;
    let sum = line[6]!;
    for (let k = row + 1; k < 6; k++) sum -= line[k]! * solution[k]!;
    solution[row] = sum / line[row]!;
  }
  return solution;
}

function pow2Exp(value: number): number {
  return Math.min(1023, Math.floor(Math.log2(value)));
}

function invert(m: Matrix3): Matrix3 {
  for (let idx = 0; idx < 9; idx++) {
    if (!Number.isFinite(m[idx]!)) throw new Error('Perspective matrix is singular');
  }
  // Power-of-two row scaling avoids overflow/underflow without mantissa rounding, and checking
  // against the permanent rather than maxEntry^3 keeps large translations (e.g. -11,000 px) invertible.
  const r0 = Math.max(Math.abs(m[0]), Math.abs(m[1]), Math.abs(m[2]));
  const r1 = Math.max(Math.abs(m[3]), Math.abs(m[4]), Math.abs(m[5]));
  const r2 = Math.max(Math.abs(m[6]), Math.abs(m[7]), Math.abs(m[8]));
  if (r0 === 0 || r1 === 0 || r2 === 0) throw new Error('Perspective matrix is singular');
  const e0 = pow2Exp(r0), e1 = pow2Exp(r1), e2 = pow2Exp(r2);
  const p0 = 2 ** e0, p1 = 2 ** e1, p2 = 2 ** e2;
  const a = m[0] / p0, b = m[1] / p0, c = m[2] / p0;
  const d = m[3] / p1, e = m[4] / p1, f = m[5] / p1;
  const g = m[6] / p2, h = m[7] / p2, i = m[8] / p2;
  const c00 = e * i - f * h, c01 = f * g - d * i, c02 = d * h - e * g;
  const det = a * c00 + b * c01 + c * c02;
  const detScale =
    Math.abs(a * e * i) + Math.abs(a * f * h) +
    Math.abs(b * f * g) + Math.abs(b * d * i) +
    Math.abs(c * d * h) + Math.abs(c * e * g);
  if (!Number.isFinite(det) || !(Math.abs(det) > detScale * EPSILON)) {
    throw new Error('Perspective matrix is singular');
  }
  // Return the power-of-two-scaled homogeneous adjugate (no division by det) so exact matrices stay exact.
  const eMin = Math.min(e0, e1, e2);
  const inv0 = 2 ** (eMin - e0), inv1 = 2 ** (eMin - e1), inv2 = 2 ** (eMin - e2);
  if (inv0 === 0 || inv1 === 0 || inv2 === 0) throw new Error('Perspective matrix is singular');
  const result: Matrix3 = [
    c00 * inv0, (c * h - b * i) * inv1, (b * f - c * e) * inv2,
    c01 * inv0, (a * i - c * g) * inv1, (c * d - a * f) * inv2,
    c02 * inv0, (b * g - a * h) * inv1, (a * e - b * d) * inv2,
  ];
  for (let idx = 0; idx < 9; idx++) {
    if (!Number.isFinite(result[idx]!)) throw new Error('Perspective matrix is singular');
  }
  return result;
}

function normalize(m: Matrix3): Matrix3 {
  const s = Math.abs(m[8]) > EPSILON ? 1 / m[8] : 1;
  return [
    m[0] * s + 0, m[1] * s + 0, m[2] * s + 0,
    m[3] * s + 0, m[4] * s + 0, m[5] * s + 0,
    m[6] * s + 0, m[7] * s + 0, m[8] * s + 0,
  ];
}

const QUAD_TRIPLES: readonly (readonly [number, number, number])[] = [
  [0, 1, 2], [0, 1, 3], [0, 2, 3], [1, 2, 3],
];

function hasCollinearTriple(quad: Quad): boolean {
  for (const [i, j, k] of QUAD_TRIPLES) {
    const a = quad[i]!, b = quad[j]!, c = quad[k]!;
    const abx = b.x - a.x, aby = b.y - a.y;
    const acx = c.x - a.x, acy = c.y - a.y;
    const bcx = c.x - b.x, bcy = c.y - b.y;
    const maxEdgeSq = Math.max(abx * abx + aby * aby, acx * acx + acy * acy, bcx * bcx + bcy * bcy);
    const cross = Math.abs(abx * acy - aby * acx);
    if (!Number.isFinite(cross) || !Number.isFinite(maxEdgeSq) || !(cross > maxEdgeSq * EPSILON)) {
      return true;
    }
  }
  return false;
}

/** Computes the 3×3 homography mapping four source points to four destination points. */
export function homography(from: Quad, to: Quad): Matrix3 {
  // Reject any collinear triple up front: when from[1..3] are collinear the shifted system has an exact
  // rank-1 solution (a=b=d=e=0) whose floating-point roundoff would fool a determinant check on (a,b,d,e) alone.
  if (hasCollinearTriple(from)) throw new Error('Degenerate homography: source points are collinear');
  if (hasCollinearTriple(to)) throw new Error('Degenerate homography: destination points are collinear');
  // Shift the first pair to the origin and normalize spans so h2 = h5 = 0, h8 = 1 and system entries are O(1).
  const x0 = from[0].x, y0 = from[0].y, u0 = to[0].x, v0 = to[0].y;
  const fromScale = Math.max(
    Math.abs(from[1].x - x0), Math.abs(from[1].y - y0),
    Math.abs(from[2].x - x0), Math.abs(from[2].y - y0),
    Math.abs(from[3].x - x0), Math.abs(from[3].y - y0),
  );
  const toScale = Math.max(
    Math.abs(to[1].x - u0), Math.abs(to[1].y - v0),
    Math.abs(to[2].x - u0), Math.abs(to[2].y - v0),
    Math.abs(to[3].x - u0), Math.abs(to[3].y - v0),
  );
  const rows: number[][] = [];
  for (let i = 1; i < 4; i++) {
    const x = (from[i]!.x - x0) / fromScale, y = (from[i]!.y - y0) / fromScale;
    const u = (to[i]!.x - u0) / toScale, v = (to[i]!.y - v0) / toScale;
    rows.push([x, y, 0, 0, -u * x, -u * y, u], [0, 0, x, y, -v * x, -v * y, v]);
  }
  const [na, nb, nd, ne, ng, nh] = solve6(rows);
  const detScale = Math.abs(na * ne) + Math.abs(nb * nd);
  if (!(Math.abs(na * ne - nb * nd) > detScale * EPSILON)) {
    throw new Error('Degenerate homography: destination points are collinear');
  }
  const ratio = toScale / fromScale;
  const a = na * ratio, b = nb * ratio, d = nd * ratio, e = ne * ratio;
  const g = ng / fromScale, h = nh / fromScale;
  const m0 = a + u0 * g, m1 = b + u0 * h;
  const m3 = d + v0 * g, m4 = e + v0 * h;
  return normalize([
    m0, m1, u0 - m0 * x0 - m1 * y0,
    m3, m4, v0 - m3 * x0 - m4 * y0,
    g, h, 1 - g * x0 - h * y0,
  ]);
}

/** Warps an RGBA image with a forward source-to-destination matrix using bilinear sampling. */
export function warp(image: Pixels, matrix: Matrix3, size: Size): Pixels {
  const { width: srcWidth, height: srcHeight, data: src } = image;
  const { width: outWidth, height: outHeight } = size;
  const [a, b, c, d, e, f, g, h, k] = invert(matrix);
  const out = new Uint8ClampedArray(outWidth * outHeight * 4);
  const srcStride = srcWidth * 4, maxX = srcWidth - 1, maxY = srcHeight - 1;

  for (let dy = 0; dy < outHeight; dy++) {
    const py = dy + 0.5;
    const rowX = b * py + c, rowY = e * py + f, rowW = h * py + k;
    const rowXScale = Math.abs(b * py) + Math.abs(c);
    const rowYScale = Math.abs(e * py) + Math.abs(f);
    const rowWScale = Math.abs(h * py) + Math.abs(k);
    let dst = dy * outWidth * 4;

    for (let dx = 0; dx < outWidth; dx++, dst += 4) {
      const px = dx + 0.5;
      const ax = a * px, dxTerm = d * px, gx = g * px;
      const w = rowW + gx;
      const absW = Math.abs(w);
      if (!(absW > (rowWScale + Math.abs(gx)) * EPSILON)) continue;
      const u = (rowX + ax) / w;
      const v = (rowY + dxTerm) / w;
      // Shift both half-open bounds by the same roundoff margin so 0 stays in and srcWidth/srcHeight stays out across matrix scales.
      const uTol = Math.min(0.25, ((rowXScale + Math.abs(ax)) / absW + srcWidth) * EPSILON);
      const vTol = Math.min(0.25, ((rowYScale + Math.abs(dxTerm)) / absW + srcHeight) * EPSILON);
      if (!(u >= -uTol && u < srcWidth - uTol && v >= -vTol && v < srcHeight - vTol)) continue;

      const sx = u - 0.5, sy = v - 0.5;
      const x0 = Math.floor(sx), y0 = Math.floor(sy);
      const fx = sx - x0, fy = sy - y0;
      const cx0 = x0 < 0 ? 0 : x0, cy0 = y0 < 0 ? 0 : y0;
      const cx1 = x0 + 1 >= srcWidth ? maxX : x0 + 1;
      const cy1 = y0 + 1 >= srcHeight ? maxY : y0 + 1;

      const ix = 1 - fx, iy = 1 - fy;
      const w00 = ix * iy, w10 = fx * iy, w01 = ix * fy, w11 = fx * fy;
      const row0 = cy0 * srcStride, row1 = cy1 * srcStride;
      const i00 = row0 + cx0 * 4, i10 = row0 + cx1 * 4;
      const i01 = row1 + cx0 * 4, i11 = row1 + cx1 * 4;

      // Weight RGB by each sample's alpha so transparent neighbours do not bleed their hidden colour into edges.
      const a00 = w00 * src[i00 + 3]!;
      const a10 = w10 * src[i10 + 3]!;
      const a01 = w01 * src[i01 + 3]!;
      const a11 = w11 * src[i11 + 3]!;
      const alpha = a00 + a10 + a01 + a11;
      if (alpha === 0) continue;
      out[dst + 3] = alpha;
      if (out[dst + 3] === 0) continue;
      const invAlpha = 1 / alpha;
      out[dst] = (src[i00]! * a00 + src[i10]! * a10 + src[i01]! * a01 + src[i11]! * a11) * invAlpha;
      out[dst + 1] = (src[i00 + 1]! * a00 + src[i10 + 1]! * a10 + src[i01 + 1]! * a01 + src[i11 + 1]! * a11) * invAlpha;
      out[dst + 2] = (src[i00 + 2]! * a00 + src[i10 + 2]! * a10 + src[i01 + 2]! * a01 + src[i11 + 2]! * a11) * invAlpha;
    }
  }
  return { width: outWidth, height: outHeight, data: out };
}

/** Output rectangle size for four corners in clockwise order (top-left, top-right, bottom-right, bottom-left). */
export function cornersToRectangle(corners: Quad): Size {
  const [topLeft, topRight, bottomRight, bottomLeft] = corners;
  const top = Math.hypot(topRight.x - topLeft.x, topRight.y - topLeft.y);
  const bottom = Math.hypot(bottomRight.x - bottomLeft.x, bottomRight.y - bottomLeft.y);
  const left = Math.hypot(bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y);
  const right = Math.hypot(bottomRight.x - topRight.x, bottomRight.y - topRight.y);
  return {
    width: Math.max(1, Math.round((top + bottom) / 2)),
    height: Math.max(1, Math.round((left + right) / 2)),
  };
}

/** Matrix that makes two leaning vertical guides vertical while keeping the picture's centre and height. */
export function verticalsFromGuides(guideA: Guide, guideB: Guide, size: Size): Matrix3 {
  const dyA = guideA[1].y - guideA[0].y, dyB = guideB[1].y - guideB[0].y;
  if (Math.abs(dyA) < EPSILON || Math.abs(dyB) < EPSILON) {
    throw new Error('Vertical guides must have non-zero height');
  }
  const cy = size.height / 2;
  const slopeA = (guideA[1].x - guideA[0].x) / dyA;
  const slopeB = (guideB[1].x - guideB[0].x) / dyB;
  const midA = guideA[0].x + slopeA * (cy - guideA[0].y);
  const separation = (guideB[0].x - guideA[0].x) + slopeB * (cy - guideB[0].y) - slopeA * (cy - guideA[0].y);
  if (Math.abs(separation) < EPSILON) {
    throw new Error('Vertical guides cannot meet at the picture centre line');
  }
  // k = 1 / (vanishingY - cy); equals 0 for parallel guides with no special case.
  const k = (slopeA - slopeB) / separation;
  const delta = k * cy;
  // Match transformPoint's denominator margin at y = 0 and y = height so edge-meeting guides cannot slip past roundoff.
  if (!(Math.abs(delta) < 1 - 4 * EPSILON)) {
    throw new Error('Vertical guides intersect inside the picture height');
  }
  const shear = slopeA + k * midA;
  const scaleY = 1 - delta * delta;
  return normalize([
    1, -shear, shear * cy,
    0, scaleY - delta, cy * (1 + delta - scaleY),
    0, -k, 1 + delta,
  ]);
}
