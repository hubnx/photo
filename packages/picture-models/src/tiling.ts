// Pure tiling maths for Real-ESRGAN general-x4v3 (fixed 128×128 input, 4× output).
// Every interior seam drops at least `overlap` input pixels from both neighbouring tiles, and the kept regions
// partition the picture cleanly so every pixel is written once with no gaps and no visible tile seams.

export const UPSCALE_TILE_SIDE = 128;
export const UPSCALE_TILE_OVERLAP = 8;
export const UPSCALE_MODEL_FACTOR = 4;

export interface TileSlice {
  /** Top-left origin of the 128×128 input tile in input picture pixels. */
  readonly sourceX: number;
  readonly sourceY: number;
  /** Kept sub-rectangle inside the input tile (in input pixels, [keepLeft, keepRight) × [keepTop, keepBottom)). */
  readonly keepLeft: number;
  readonly keepTop: number;
  readonly keepRight: number;
  readonly keepBottom: number;
  /** Top-left destination in input picture pixels (= sourceX + keepLeft, sourceY + keepTop). */
  readonly destX: number;
  readonly destY: number;
  /** Width and height of the kept region in input pixels. */
  readonly copyWidth: number;
  readonly copyHeight: number;
}

export interface TileOptions {
  tileSide?: number;
  overlap?: number;
}

interface AxisSegment {
  origin: number;
  keepStart: number;
  keepEnd: number;
}

/** Computes tile origins along one axis so the last tile sits flush with the far edge. */
export function tileOrigins(length: number, { tileSide = UPSCALE_TILE_SIDE, overlap = UPSCALE_TILE_OVERLAP }: TileOptions = {}): number[] {
  if (length < tileSide) {
    throw new RangeError(`picture-models.tiling: length ${length} is smaller than tile side ${tileSide}`);
  }
  const step = tileSide - 2 * overlap;
  if (step <= 0) {
    throw new RangeError(`picture-models.tiling: overlap ${overlap} leaves no interior step for tile side ${tileSide}`);
  }

  const origins: number[] = [];
  for (let origin = 0; origin + tileSide < length; origin += step) {
    origins.push(origin);
  }
  const lastOrigin = length - tileSide;
  if (origins.at(-1) !== lastOrigin) {
    origins.push(lastOrigin);
  }
  return origins;
}

function axisSegments(length: number, options: TileOptions): AxisSegment[] {
  const tileSide = options.tileSide ?? UPSCALE_TILE_SIDE;
  const origins = tileOrigins(length, options);

  // Split every overlap between adjacent tiles at their exact midpoint (in picture coordinates), so:
  // - every pixel in [0, length) belongs to exactly one tile
  // - every interior seam trims at least `overlap` pixels from both neighbouring tiles
  // - outer edges of the picture keep 0..tileSide with no trim
  const seams: number[] = [0];
  for (let index = 0; index < origins.length - 1; index++) {
    const currentOrigin = origins[index]!;
    const nextOrigin = origins[index + 1]!;
    seams.push(Math.floor((currentOrigin + tileSide + nextOrigin) / 2));
  }
  seams.push(length);

  return origins.map((origin, index) => ({
    origin,
    keepStart: seams[index]! - origin,
    keepEnd: seams[index + 1]! - origin,
  }));
}

/** Computes the exact list of overlapping tiles and trimmed destination slices covering width × height. */
export function computeTiles(width: number, height: number, options: TileOptions = {}): TileSlice[] {
  const horizontal = axisSegments(width, options);
  const vertical = axisSegments(height, options);
  const tiles: TileSlice[] = [];

  for (const row of vertical) {
    for (const column of horizontal) {
      tiles.push({
        sourceX: column.origin,
        sourceY: row.origin,
        keepLeft: column.keepStart,
        keepTop: row.keepStart,
        keepRight: column.keepEnd,
        keepBottom: row.keepEnd,
        destX: column.origin + column.keepStart,
        destY: row.origin + row.keepStart,
        copyWidth: column.keepEnd - column.keepStart,
        copyHeight: row.keepEnd - row.keepStart,
      });
    }
  }

  return tiles;
}
