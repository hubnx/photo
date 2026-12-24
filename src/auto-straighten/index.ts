import type { Pixels } from '../adjust';
import type { Rect } from '../selection';

function luminanceGrid({ width, height, data }: Pixels) {
  const stride = Math.ceil(Math.max(width, height) / 256);
  // Sobel assumes equally spaced centers. Partial boxes would skew the edge angle.
  const columns = Math.floor(width / stride), rows = Math.floor(height / stride);
  const divisor = 10000 * stride * stride;
  const values = new Float64Array(columns * rows);
  let cell = 0;
  for (let y = 0; y + stride <= height; y += stride) {
    for (let x = 0; x + stride <= width; x += stride) {
      let sum = 0;
      for (let row = y; row < y + stride; row++) {
        let i = (row * width + x) * 4;
        for (let column = x; column < x + stride; column++, i += 4) {
          sum += 2126 * data[i]! + 7152 * data[i + 1]! + 722 * data[i + 2]!;
        }
      }
      values[cell++] = sum / divisor;
    }
  }
  return { width: columns, height: rows, values };
}

function sobel(image: Pixels) {
  const { width, height, values } = luminanceGrid(image);
  const edges = [];
  let maximum = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const top = i - width, bottom = i + width;
      const left = values[top - 1]! + 2 * values[i - 1]! + values[bottom - 1]!;
      const right = values[top + 1]! + 2 * values[i + 1]! + values[bottom + 1]!;
      const above = values[top - 1]! + 2 * values[top]! + values[top + 1]!;
      const below = values[bottom - 1]! + 2 * values[bottom]! + values[bottom + 1]!;
      const gx = right - left, gy = below - above;
      const magnitude = Math.hypot(gx, gy);
      if (magnitude <= 12) continue;
      maximum = Math.max(maximum, magnitude);
      edges.push({ x: x - width / 2, y: y - height / 2, gx, gy, magnitude });
    }
  }
  return { edges, maximum, width, height };
}

const angleStep = 0.5;

/** Clockwise degrees to apply to the picture, opposite to the measured tilt. */
export function detectStraightenAngle(image: Pixels, { maxAngle = 15 } = {}): number {
  if (image.width < 3 || image.height < 3) return 0;
  const { edges, maximum, width, height } = sobel(image);
  if (edges.length === 0) return 0;

  const center = Math.ceil(maxAngle / angleStep);
  // Signed distances run up to half the diagonal, in two-pixel bins.
  const radius = Math.ceil(Math.hypot(width, height) / 4);
  const distances = 2 * radius + 1;
  const votes = Array.from({ length: 2 * center + 1 }, () => new Float64Array(2 * distances));
  for (const { x, y, gx, gy, magnitude } of edges) {
    if (magnitude <= maximum * 0.15) continue;
    // Fold the tangent into (-45°, 45°] so both axes support the same correction.
    const tangent = Math.atan2(-gx, gy) * 180 / Math.PI;
    const tilt = tangent - 90 * Math.ceil((tangent - 45) / 90);
    if (Math.abs(tilt) > maxAngle) continue;
    const theta = center + Math.round(tilt / angleStep);
    // Project onto the unit gradient, keeping the same normal for either contrast direction.
    const vertical = Math.abs(gx) > Math.abs(gy);
    const rho = (x * gx + y * gy) / magnitude * Math.sign(vertical ? gx : gy);
    const distance = radius + Math.round(rho / 2);
    votes[theta]![vertical ? distances + distance : distance]! += magnitude;
  }

  // Squaring rewards collinear edges before combining horizontal and vertical evidence.
  const scores = votes.map(row => row.reduce((sum, vote) => sum + vote * vote, 0));
  const peak = Math.max(...scores);
  if (peak === 0) return 0;
  const winner = scores.indexOf(peak);
  let offset = 0;
  if (winner > 0 && winner < scores.length - 1) {
    const left = scores[winner - 1]!, right = scores[winner + 1]!;
    const curvature = 2 * peak - left - right;
    if (curvature > 0) offset = (right - left) / (2 * curvature);
  }
  const correction = (center - winner - offset) * angleStep;
  return Math.max(-maxAngle, Math.min(maxAngle, correction));
}

/** Maximum-area free-aspect crop, centered in the original canvas coordinates. */
export function largestInscribedRect(width: number, height: number, angleDegrees: number): Rect {
  let angle = Math.abs(angleDegrees % 180);
  if (angle > 90) angle = 180 - angle;
  if (angle === 0) return { x: 0, y: 0, width, height };

  let w = height, h = width;
  if (angle !== 90) {
    const radians = angle * Math.PI / 180;
    const s = Math.sin(radians), c = Math.cos(radians);
    const landscape = width >= height;
    const long = Math.max(width, height), short = Math.min(width, height);
    // The short-side constraint alone also covers a square at 45° where cos(2a) vanishes.
    if (short <= 2 * s * c * long + 1e-9) {
      const half = short / 2;
      w = half / (landscape ? s : c);
      h = half / (landscape ? c : s);
    } else {
      const cosDouble = c * c - s * s;
      w = (width * c - height * s) / cosDouble;
      h = (height * c - width * s) / cosDouble;
    }
  }

  // Match parity so rounding the origin never pushes a corner outside the picture.
  w = Math.floor(w + 1e-9);
  h = Math.floor(h + 1e-9);
  if (w > 0 && (width - w) % 2 !== 0) w--;
  if (h > 0 && (height - h) % 2 !== 0) h--;
  return { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h };
}
