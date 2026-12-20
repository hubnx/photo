import { describe, expect, it } from 'vitest';
import { computeTiles, tileOrigins, UPSCALE_TILE_OVERLAP, UPSCALE_TILE_SIDE } from './tiling';

function assertExactCoverage(width: number, height: number): void {
  const tiles = computeTiles(width, height);
  const hits = new Uint16Array(width * height);

  for (const tile of tiles) {
    // Source tile sits strictly inside the picture.
    expect(tile.sourceX).toBeGreaterThanOrEqual(0);
    expect(tile.sourceY).toBeGreaterThanOrEqual(0);
    expect(tile.sourceX + UPSCALE_TILE_SIDE).toBeLessThanOrEqual(width);
    expect(tile.sourceY + UPSCALE_TILE_SIDE).toBeLessThanOrEqual(height);

    // Kept region sits inside the 128×128 tile and has positive area.
    expect(tile.keepLeft).toBeGreaterThanOrEqual(0);
    expect(tile.keepTop).toBeGreaterThanOrEqual(0);
    expect(tile.keepRight).toBeLessThanOrEqual(UPSCALE_TILE_SIDE);
    expect(tile.keepBottom).toBeLessThanOrEqual(UPSCALE_TILE_SIDE);
    expect(tile.copyWidth).toBeGreaterThan(0);
    expect(tile.copyHeight).toBeGreaterThan(0);

    // Outer picture edges are never trimmed; interior seams always drop at least `overlap`.
    if (tile.destX === 0) {
      expect(tile.keepLeft).toBe(0);
    } else {
      expect(tile.keepLeft).toBeGreaterThanOrEqual(UPSCALE_TILE_OVERLAP);
    }
    if (tile.destY === 0) {
      expect(tile.keepTop).toBe(0);
    } else {
      expect(tile.keepTop).toBeGreaterThanOrEqual(UPSCALE_TILE_OVERLAP);
    }
    if (tile.destX + tile.copyWidth === width) {
      expect(tile.keepRight).toBe(UPSCALE_TILE_SIDE);
    } else {
      expect(UPSCALE_TILE_SIDE - tile.keepRight).toBeGreaterThanOrEqual(UPSCALE_TILE_OVERLAP);
    }
    if (tile.destY + tile.copyHeight === height) {
      expect(tile.keepBottom).toBe(UPSCALE_TILE_SIDE);
    } else {
      expect(UPSCALE_TILE_SIDE - tile.keepBottom).toBeGreaterThanOrEqual(UPSCALE_TILE_OVERLAP);
    }

    // Mark every pixel written by this tile.
    for (let row = 0; row < tile.copyHeight; row++) {
      for (let column = 0; column < tile.copyWidth; column++) {
        const x = tile.destX + column;
        const y = tile.destY + row;
        hits[y * width + x] = (hits[y * width + x] ?? 0) + 1;
      }
    }
  }

  // Every pixel in the picture is covered exactly once (no gaps, no overlapping writes).
  let mismatchedPixels = 0;
  for (let index = 0; index < hits.length; index++) {
    if (hits[index] !== 1) mismatchedPixels++;
  }
  expect(mismatchedPixels).toBe(0);
}

describe('upscale tiling', () => {
  it('uses a single uncropped tile for an exact 128×128 picture', () => {
    const tiles = computeTiles(128, 128);
    expect(tiles).toHaveLength(1);
    expect(tiles[0]).toEqual({
      sourceX: 0,
      sourceY: 0,
      keepLeft: 0,
      keepTop: 0,
      keepRight: 128,
      keepBottom: 128,
      destX: 0,
      destY: 0,
      copyWidth: 128,
      copyHeight: 128,
    });
  });

  it('produces 16 overlapping tiles for Gate 0’s 360×450 picture with exact coverage', () => {
    expect(tileOrigins(360)).toHaveLength(4);
    expect(tileOrigins(450)).toHaveLength(4);
    expect(computeTiles(360, 450)).toHaveLength(16);
    assertExactCoverage(360, 450);
  });

  it('covers non-multiple and boundary sizes cleanly with trimmed interior seams', () => {
    for (const [width, height] of [
      [129, 129],
      [200, 150],
      [240, 240],
      [241, 241],
      [512, 333],
      [640, 480],
    ] as const) {
      assertExactCoverage(width, height);
    }
  });

  it('rejects pictures smaller than one 128×128 tile', () => {
    expect(() => computeTiles(127, 200)).toThrow(RangeError);
    expect(() => computeTiles(200, 64)).toThrow(RangeError);
  });
});
