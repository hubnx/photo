export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export type RGB = readonly [number, number, number];

export interface CubeLut {
  readonly title?: string;
  readonly size: number;
  readonly domainMin: RGB;
  readonly domainMax: RGB;
  readonly table: Float32Array;
}

export class CubeError extends Error {
  readonly line: number;

  constructor(message: string, line: number) {
    super(`Line ${line}: ${message}`);
    this.name = 'CubeError';
    this.line = line;
  }
}

function parseDomain(parts: string[], line: number, keyword: string): RGB {
  if (parts.length !== 4) {
    throw new CubeError(`${keyword} requires 3 numbers, got ${parts.length - 1}`, line);
  }
  const r = Number(parts[1]), g = Number(parts[2]), b = Number(parts[3]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    throw new CubeError(`Invalid number in ${keyword}`, line);
  }
  return [r, g, b];
}

/** Parses an Adobe 3D .cube LUT file. Table order has red varying fastest, then green, then blue. */
export function parseCube(text: string): CubeLut {
  // Strip an optional UTF-8 BOM so files saved on Windows still match the first keyword.
  const lines = (text.startsWith('\uFEFF') ? text.slice(1) : text).split(/\r?\n|\r/);
  let title: string | undefined;
  let size = 0;
  let domainMin: RGB = [0, 0, 0];
  let domainMax: RGB = [1, 1, 1];
  let domainLine = 1;
  let table: Float32Array | null = null;
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = i + 1;
    const trimmed = lines[i]!.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;

    const parts = trimmed.split(/\s+/);
    const keyword = parts[0]!;
    if (keyword === 'LUT_1D_SIZE') {
      throw new CubeError('1D LUTs (LUT_1D_SIZE) are not supported; expected a 3D LUT', line);
    }

    if (keyword === 'TITLE' || keyword === 'LUT_3D_SIZE' || keyword === 'DOMAIN_MIN' || keyword === 'DOMAIN_MAX') {
      if (offset > 0) throw new CubeError(`${keyword} must appear before table data`, line);
      if (keyword === 'TITLE') {
        const raw = trimmed.slice(5).trim();
        if (raw.startsWith('"')) {
          if (!raw.endsWith('"') || raw.length < 2) throw new CubeError('Unterminated TITLE string', line);
          title = raw.slice(1, -1);
        } else if (raw.length > 0) {
          title = raw;
        } else {
          throw new CubeError('Missing TITLE value', line);
        }
      } else if (keyword === 'LUT_3D_SIZE') {
        if (size > 0) throw new CubeError('Duplicate LUT_3D_SIZE', line);
        if (parts.length !== 2) throw new CubeError('LUT_3D_SIZE requires one integer', line);
        const parsed = Number(parts[1]);
        if (!Number.isInteger(parsed) || parsed < 2 || parsed > 256) {
          throw new CubeError(`Invalid LUT_3D_SIZE "${parts[1]}" (expected integer 2..256)`, line);
        }
        size = parsed;
        table = new Float32Array(size * size * size * 3);
      } else if (keyword === 'DOMAIN_MIN') {
        domainMin = parseDomain(parts, line, keyword);
        domainLine = line;
      } else {
        domainMax = parseDomain(parts, line, keyword);
        domainLine = line;
      }
      continue;
    }

    if (parts.length !== 3) throw new CubeError(`Expected 3 values per LUT entry, got ${parts.length}`, line);
    const [r, g, b] = parts.map(decimal);
    if (r === undefined || g === undefined || b === undefined) {
      throw new CubeError('Invalid number in LUT entry', line);
    }
    if (!table) throw new CubeError('LUT_3D_SIZE must appear before table data', line);
    if (offset >= table.length) throw new CubeError(`Too many LUT entries (expected ${size * size * size})`, line);
    table[offset++] = r;
    table[offset++] = g;
    table[offset++] = b;
  }

  if (!table) throw new CubeError('Missing LUT_3D_SIZE', lines.length);
  if (offset !== table.length) {
    throw new CubeError(`Expected ${size * size * size} LUT entries, got ${offset / 3}`, lines.length);
  }
  for (let channel = 0; channel < 3; channel++) {
    if (domainMin[channel]! >= domainMax[channel]!) {
      throw new CubeError('DOMAIN_MIN must be less than DOMAIN_MAX for every channel', domainLine);
    }
  }

  return title === undefined
    ? { size, domainMin, domainMax, table }
    : { title, size, domainMin, domainMax, table };
}

/** Creates an identity 3D LUT of the given grid size (2..256). */
export function identityLut(size: number): CubeLut {
  if (!Number.isInteger(size) || size < 2 || size > 256) {
    throw new RangeError(`LUT size must be an integer between 2 and 256, got ${size}`);
  }
  const table = new Float32Array(size * size * size * 3);
  const step = 1 / (size - 1);
  let offset = 0;
  for (let blue = 0; blue < size; blue++) {
    const bv = blue * step;
    for (let green = 0; green < size; green++) {
      const gv = green * step;
      for (let red = 0; red < size; red++) {
        table[offset++] = red * step;
        table[offset++] = gv;
        table[offset++] = bv;
      }
    }
  }
  return { size, domainMin: [0, 0, 0], domainMax: [1, 1, 1], table };
}

/** Applies a 3D LUT with trilinear interpolation in one pass, leaving alpha unchanged. */
export function applyLut({ width, height, data }: Pixels, lut: CubeLut, strength = 1): Pixels {
  if (strength === 0) return { width, height, data: new Uint8ClampedArray(data) };

  const { size, domainMin, domainMax, table } = lut;
  const maxIndex = size - 1;
  const greenStride = size * 3;
  const blueStride = size * greenStride;
  const rScale = maxIndex / (255 * (domainMax[0] - domainMin[0]));
  const gScale = maxIndex / (255 * (domainMax[1] - domainMin[1]));
  const bScale = maxIndex / (255 * (domainMax[2] - domainMin[2]));
  const rOffset = -domainMin[0] * 255 * rScale;
  const gOffset = -domainMin[1] * 255 * gScale;
  const bOffset = -domainMin[2] * 255 * bScale;
  const keep = 1 - strength;
  const result = new Uint8ClampedArray(data.length);

  for (let i = 0; i < data.length; i += 4) {
    const rByte = data[i]!, gByte = data[i + 1]!, bByte = data[i + 2]!;
    const rc = Math.min(maxIndex, Math.max(0, rByte * rScale + rOffset));
    const gc = Math.min(maxIndex, Math.max(0, gByte * gScale + gOffset));
    const bc = Math.min(maxIndex, Math.max(0, bByte * bScale + bOffset));

    const r0 = rc | 0, g0 = gc | 0, b0 = bc | 0;
    const r1 = r0 < maxIndex ? r0 + 1 : maxIndex;
    const g1 = g0 < maxIndex ? g0 + 1 : maxIndex;
    const b1 = b0 < maxIndex ? b0 + 1 : maxIndex;

    const fr = rc - r0, fg = gc - g0, fb = bc - b0;
    const ir = 1 - fr, ig = 1 - fg, ib = 1 - fb;
    const g0b0 = ig * ib, g1b0 = fg * ib, g0b1 = ig * fb, g1b1 = fg * fb;
    const w000 = ir * g0b0, w100 = fr * g0b0, w010 = ir * g1b0, w110 = fr * g1b0;
    const w001 = ir * g0b1, w101 = fr * g0b1, w011 = ir * g1b1, w111 = fr * g1b1;

    const b0Index = b0 * blueStride, b1Index = b1 * blueStride;
    const g0Index = g0 * greenStride, g1Index = g1 * greenStride;
    const r0Index = r0 * 3, r1Index = r1 * 3;
    const c000 = b0Index + g0Index + r0Index, c100 = b0Index + g0Index + r1Index;
    const c010 = b0Index + g1Index + r0Index, c110 = b0Index + g1Index + r1Index;
    const c001 = b1Index + g0Index + r0Index, c101 = b1Index + g0Index + r1Index;
    const c011 = b1Index + g1Index + r0Index, c111 = b1Index + g1Index + r1Index;

    // Clamp LUT outputs to [0, 255] before blending so intermediate strengths lie between original and full look.
    for (let ch = 0; ch < 3; ch++) {
      const value =
        table[c000 + ch]! * w000 + table[c100 + ch]! * w100 + table[c010 + ch]! * w010 + table[c110 + ch]! * w110 +
        table[c001 + ch]! * w001 + table[c101 + ch]! * w101 + table[c011 + ch]! * w011 + table[c111 + ch]! * w111;
      const mapped = value <= 0 ? 0 : value >= 1 ? 255 : value * 255;
      result[i + ch] = data[i + ch]! * keep + mapped * strength;
    }
    result[i + 3] = data[i + 3]!;
  }

  return { width, height, data: result };
}

/** A plain decimal that stays finite as a 32-bit float ("0x1" and "1e39" are not), else undefined. */
function decimal(text: string | undefined): number | undefined {
  if (text === undefined || !/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(text)) return undefined;
  const value = Math.fround(Number(text));
  return Number.isFinite(value) ? value : undefined;
}
