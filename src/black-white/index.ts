import type { Pixels } from '../adjust';

export type BlackWhiteMix = {
  red?: number;
  orange?: number;
  yellow?: number;
  green?: number;
  aqua?: number;
  blue?: number;
  purple?: number;
  magenta?: number;
};

// Lightroom's eight hue bands around the wheel, wrapping magenta (315°) back to red (360°/0°).
const HUE_CENTERS = [0, 30, 60, 120, 180, 240, 270, 315, 360] as const;

export function blackAndWhite({ width, height, data }: Pixels, mix: BlackWhiteMix = {}): Pixels {
  const redMix = mix.red ?? 0;
  const weights = [
    redMix,
    mix.orange ?? 0,
    mix.yellow ?? 0,
    mix.green ?? 0,
    mix.aqua ?? 0,
    mix.blue ?? 0,
    mix.purple ?? 0,
    mix.magenta ?? 0,
    redMix,
  ];
  const hasMix = weights.some(value => value !== 0);
  const result = new Uint8ClampedArray(data.length);

  for (let i = 0; i < data.length; i += 4) {
    const red = data[i]!;
    const green = data[i + 1]!;
    const blue = data[i + 2]!;
    // Integer Rec. 709 weights match src/adjust histogram luminance.
    let gray = (2126 * red + 7152 * green + 722 * blue) / 10000;

    if (hasMix) {
      const max = Math.max(red, green, blue);
      const min = Math.min(red, green, blue);
      const chroma = max - min;
      // Neutral grays have zero chroma and stay anchored at their base luminance.
      if (chroma > 0) {
        let hue: number;
        if (max === red) hue = 60 * ((green - blue) / chroma);
        else if (max === green) hue = 120 + 60 * ((blue - red) / chroma);
        else hue = 240 + 60 * ((red - green) / chroma);
        if (hue < 0) hue += 360;

        let band = 0;
        while (band < 7 && hue >= HUE_CENTERS[band + 1]!) band++;
        const start = HUE_CENTERS[band]!;
        const end = HUE_CENTERS[band + 1]!;
        const weight =
          weights[band]! + (weights[band + 1]! - weights[band]!) * ((hue - start) / (end - start));
        gray += chroma * (weight / 100);
      }
    }

    result[i] = gray;
    result[i + 1] = gray;
    result[i + 2] = gray;
    result[i + 3] = data[i + 3]!;
  }

  return { width, height, data: result };
}

export type ChannelWeights = {
  /** Percentage contribution of input red, e.g. 100 = 1×. */
  r: number;
  /** Percentage contribution of input green. */
  g: number;
  /** Percentage contribution of input blue. */
  b: number;
  /** Constant offset as percentage of 255 (-200 to 200). Default 0. */
  constant?: number;
};

export type ChannelMixerOptions =
  | { monochrome: true; output: ChannelWeights }
  | { monochrome?: false; r: ChannelWeights; g: ChannelWeights; b: ChannelWeights };

function mixChannel(red: number, green: number, blue: number, weights: ChannelWeights) {
  return (red * weights.r + green * weights.g + blue * weights.b) / 100 + ((weights.constant ?? 0) / 100) * 255;
}

export function channelMixer({ width, height, data }: Pixels, options: ChannelMixerOptions): Pixels {
  const result = new Uint8ClampedArray(data.length);

  if (options.monochrome) {
    const { output } = options;
    for (let i = 0; i < data.length; i += 4) {
      const value = mixChannel(data[i]!, data[i + 1]!, data[i + 2]!, output);
      result[i] = value;
      result[i + 1] = value;
      result[i + 2] = value;
      result[i + 3] = data[i + 3]!;
    }
  } else {
    const { r: redWeights, g: greenWeights, b: blueWeights } = options;
    for (let i = 0; i < data.length; i += 4) {
      const red = data[i]!;
      const green = data[i + 1]!;
      const blue = data[i + 2]!;
      result[i] = mixChannel(red, green, blue, redWeights);
      result[i + 1] = mixChannel(red, green, blue, greenWeights);
      result[i + 2] = mixChannel(red, green, blue, blueWeights);
      result[i + 3] = data[i + 3]!;
    }
  }

  return { width, height, data: result };
}
