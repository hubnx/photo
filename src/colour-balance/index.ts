import type { Pixels } from '../adjust';

export type Balance = {
  cyanRed?: number;
  magentaGreen?: number;
  yellowBlue?: number;
};

export type ColourBalance = {
  shadows?: Balance;
  midtones?: Balance;
  highlights?: Balance;
  preserveLuminosity?: boolean;
};

const FULL_SLIDER_LEVELS = 64;
const SHADOW_LOW = 0.1;
const MIDTONE_CENTRE = 0.5;
const HIGHLIGHT_HIGH = 0.9;

function smoothstep(edge0: number, edge1: number, value: number) {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Match src/adjust's integer Rec. 709 weights so tonal splits and luminosity agree with the histogram.
function rec709Luminance(red: number, green: number, blue: number) {
  return (2126 * red + 7152 * green + 722 * blue) / 10000;
}

function sliderLevels(value: number | undefined) {
  return ((value ?? 0) / 100) * FULL_SLIDER_LEVELS;
}

/** Shifts RGB channels across shadows, midtones and highlights, keeping alpha unchanged. */
export function colourBalance(image: Pixels, settings: ColourBalance = {}): Pixels {
  const { width, height, data } = image;
  const shadowRed = sliderLevels(settings.shadows?.cyanRed);
  const shadowGreen = sliderLevels(settings.shadows?.magentaGreen);
  const shadowBlue = sliderLevels(settings.shadows?.yellowBlue);
  const midtoneRed = sliderLevels(settings.midtones?.cyanRed);
  const midtoneGreen = sliderLevels(settings.midtones?.magentaGreen);
  const midtoneBlue = sliderLevels(settings.midtones?.yellowBlue);
  const highlightRed = sliderLevels(settings.highlights?.cyanRed);
  const highlightGreen = sliderLevels(settings.highlights?.magentaGreen);
  const highlightBlue = sliderLevels(settings.highlights?.yellowBlue);

  if (
    shadowRed === 0 && shadowGreen === 0 && shadowBlue === 0 &&
    midtoneRed === 0 && midtoneGreen === 0 && midtoneBlue === 0 &&
    highlightRed === 0 && highlightGreen === 0 && highlightBlue === 0
  ) {
    return { width, height, data: new Uint8ClampedArray(data) };
  }

  const preserveLuminosity = settings.preserveLuminosity !== false;
  const result = new Uint8ClampedArray(data.length);

  for (let i = 0; i < data.length; i += 4) {
    const red = data[i]!;
    const green = data[i + 1]!;
    const blue = data[i + 2]!;
    const originalLuminance = rec709Luminance(red, green, blue);
    const tone = originalLuminance / 255;

    const shadowWeight = 1 - smoothstep(SHADOW_LOW, MIDTONE_CENTRE, tone);
    const highlightWeight = smoothstep(MIDTONE_CENTRE, HIGHLIGHT_HIGH, tone);
    const midtoneWeight = 1 - shadowWeight - highlightWeight;

    let nextRed = red + shadowRed * shadowWeight + midtoneRed * midtoneWeight + highlightRed * highlightWeight;
    let nextGreen = green + shadowGreen * shadowWeight + midtoneGreen * midtoneWeight + highlightGreen * highlightWeight;
    let nextBlue = blue + shadowBlue * shadowWeight + midtoneBlue * midtoneWeight + highlightBlue * highlightWeight;

    if (preserveLuminosity) {
      // Compensate before Uint8ClampedArray clips, so luminance stays exact only while channels remain in range.
      const offset = originalLuminance - rec709Luminance(nextRed, nextGreen, nextBlue);
      nextRed += offset;
      nextGreen += offset;
      nextBlue += offset;
    }

    result[i] = nextRed;
    result[i + 1] = nextGreen;
    result[i + 2] = nextBlue;
    result[i + 3] = data[i + 3]!;
  }

  return { width, height, data: result };
}
