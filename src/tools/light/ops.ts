import { channelEnds, exposureValue, histogram, levelsValue, table, type Levels, type Pixels } from '../../adjust';

/** Each from -100 to 100; at 0 it changes nothing. */
export interface Sliders { brightness: number; contrast: number; exposure: number }

/**
 * Auto's stretch: from the darkest part to black and from the brightest to white. One for all three channels, since one
 * for each would shift the colours. Null when the picture already runs from black to white, or is all one colour.
 */
export function autoLight({ data }: Pixels): Levels | null {
  // The clear pixels around a cut-out are stored as black, which nobody sees.
  const seen = data.filter((_, i) => data[i | 3] !== 0);
  const count = seen.length / 4;
  const { r, g, b } = histogram({ width: count, height: 1, data: seen });
  // Half a percent at each end is left out: a few stray pixels say nothing about the picture.
  const ends = [r, g, b].map((bins) => channelEnds(bins, Math.floor(count * 0.005)));
  const inBlack = Math.min(...ends.map(([darkest]) => darkest));
  const inWhite = Math.max(...ends.map(([, brightest]) => brightest));
  if ((inBlack === 0 && inWhite === 255) || ends.every(([darkest, brightest]) => darkest >= brightest)) return null;
  return { inBlack, inWhite, gamma: 1, outBlack: 0, outWhite: 255 };
}

/** From 0 to 1. More bends into an S that keeps black and white; less draws straight to the middle. */
function contrasted(value: number, contrast: number): number {
  const slope = 2 ** (contrast / 100);
  if (slope <= 1) return 0.5 + (value - 0.5) * slope;
  return value < 0.5 ? 0.5 * (2 * value) ** slope : 1 - 0.5 * (2 - 2 * value) ** slope;
}

/** What every channel's 256 values become, all steps in one, so that nothing is rounded between them. */
export function lightTable(auto: Levels | null, { brightness, contrast, exposure }: Sliders): Uint8ClampedArray {
  return table((value) => {
    if (auto) value = levelsValue(value, auto);
    // Two stops at most. Past white there is nothing left to bring back.
    if (exposure) value = Math.min(255, exposureValue(value, exposure / 50));
    // Brightness moves the middle: black and white stay.
    return 255 * contrasted((value / 255) ** (2 ** (-brightness / 100)), contrast);
  });
}

const signed = (value: number) => (value > 0 ? `+${value}` : `${value}`);

/** The step's name in Undo: "Auto light, Contrast +10". */
export function lightStep(auto: boolean, { brightness, contrast, exposure }: Sliders): string {
  return [
    auto && 'Auto light',
    brightness && `Brightness ${signed(brightness)}`,
    contrast && `Contrast ${signed(contrast)}`,
    exposure && `Exposure ${signed(exposure)}`,
  ].filter(Boolean).join(', ');
}
