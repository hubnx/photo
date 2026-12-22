import { readPsd, type BlendMode, type Layer, type LayerMaskData, type Psd } from 'ag-psd';
import type { Mask } from '../selection';

export type LayerPicture = { width: number; height: number; layers: PhotoLayer[] };

export type LayerMask = Mask & {
  left: number;
  top: number;
  defaultColor: number;
  disabled: boolean;
  positionRelativeToLayer: boolean;
};

export type PhotoLayer = {
  name: string;
  left: number;
  top: number;
  opacity: number;
  blendMode: BlendMode;
  visible: boolean;
  mask?: LayerMask;
} & (
  | { kind: 'group'; children: PhotoLayer[] }
  | { kind: 'pixels'; pixels: ImageData | null }
);

/** Keep the native document for adapters that need editable text and other layer metadata. */
export function decodeDocument(bytes: ArrayBuffer): Psd {
  // ag-psd 14.4.0 logs invalid text tokens even with diagnostics off.
  // Limit suppression to the synchronous read so private characters stay in memory.
  const log = console.log;
  let document: Psd;
  try {
    console.log = () => {};
    document = readPsd(bytes, { useImageData: true, skipThumbnail: true });
  } finally {
    console.log = log;
  }
  const rgb = 3;
  if (document.bitsPerChannel !== 8 || document.colorMode !== rgb) {
    throw new Error('Only 8-bit RGB PSD documents are supported');
  }
  return document;
}

function bitmapMask(mask: LayerMaskData): LayerMask {
  const { imageData } = mask;
  const width = imageData?.width ?? 0;
  const height = imageData?.height ?? 0;
  const values = new Uint8ClampedArray(width * height);
  if (imageData) {
    // The reader expands grayscale to opaque RGBA, so alpha carries no coverage.
    for (let i = 0; i < values.length; i++) values[i] = imageData.data[i * 4]!;
  }
  return {
    width, height, values,
    left: mask.left ?? 0,
    top: mask.top ?? 0,
    defaultColor: mask.defaultColor ?? 0,
    disabled: mask.disabled ?? false,
    positionRelativeToLayer: mask.positionRelativeToLayer ?? false,
  };
}

function photoLayer(layer: Layer): PhotoLayer {
  const common = {
    name: layer.name ?? '',
    left: layer.left ?? 0,
    top: layer.top ?? 0,
    opacity: layer.opacity ?? 1,
    blendMode: layer.blendMode ?? 'normal',
    visible: !layer.hidden,
    ...(layer.mask && { mask: bitmapMask(layer.mask) }),
  };
  return layer.children
    ? { ...common, kind: 'group', children: layer.children.map(photoLayer) }
    : { ...common, kind: 'pixels', pixels: layer.imageData ?? null };
}

/** Raster layers in decoder order. The document composite is separate from the stack. */
export function readLayers(bytes: ArrayBuffer): LayerPicture {
  const { width, height, children } = decodeDocument(bytes);
  return { width, height, layers: children?.map(photoLayer) ?? [] };
}
