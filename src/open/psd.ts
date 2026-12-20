import { readPsd } from 'ag-psd';
import { OpenError } from './error';

function missingComposite() {
  return new OpenError(
    'broken',
    'This PSD has no flattened picture. Save a copy with Maximize Compatibility turned on in Photoshop, or export it as a PNG.',
  );
}

// ag-psd checks packet bounds but leaves missing pixels black on a short row.
function prepareRle(view: DataView, table: number, channels: number, keep: number, rowBytes: number) {
  if (channels < keep) throw new Error('Missing PSD channel');
  const height = view.getUint32(14);
  const retained = table + 2 * height * keep;
  const data = table + 2 * height * channels;
  let offset = data;
  for (let entry = table; entry < retained; entry += 2) {
    const end = offset + view.getUint16(entry);
    let decoded = 0;
    while (offset < end) {
      const run = view.getInt8(offset++);
      if (run === -128) continue;
      decoded += 1 + Math.abs(run);
      offset += run < 0 ? 1 : run + 1;
    }
    if (end > view.byteLength || offset !== end || decoded !== rowBytes) throw new Error('Invalid PSD row length');
  }
  // The reader expects only the retained channels' lengths before their pixels.
  if (keep < channels) {
    view.setUint16(12, keep);
    new Uint8Array(view.buffer).copyWithin(retained, data, offset);
  }
}

export async function openPsd(file: File): Promise<ImageBitmap> {
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  if (view.getUint16(4) !== 1) {
    throw new OpenError('unsupported', "Photo can't open this PSD version. Save a copy as a standard PSD or PNG.");
  }

  // A PSD can end after its three length-prefixed sections (color data, resources,
  // layers and masks). The reader otherwise tries to decode past the end of the file.
  const afterSection = (start: number) => start + 4 + view.getUint32(start);
  const resources = afterSection(26);
  const layers = afterSection(resources);
  const composite = afterSection(layers);
  if (composite === buffer.byteLength) throw missingComposite();

  // This reader treats higher bit depths as 8-bit, which would silently change colors.
  const depth = view.getUint16(22);
  const colorMode = view.getUint16(24);
  const compression = view.getUint16(composite);
  const bitmap = 0, grayscale = 1, rgb = 3;
  if (![bitmap, grayscale, rgb].includes(colorMode) || depth > 8 || compression > 1) {
    throw new OpenError(
      'unsupported',
      "Photo can't read this PSD's color settings or compression. Export a copy as an RGB PNG and open it here.",
    );
  }

  const hasTransparency = view.getUint32(layers) >= 6 && view.getUint32(layers + 4) >= 2
    && view.getInt16(layers + 8) < 0;
  const channels = view.getUint16(12);
  if (compression === 1) {
    const width = view.getUint32(18);
    const colors = colorMode === rgb ? 3 : 1;
    const alpha = colorMode !== bitmap && (hasTransparency || (colorMode === rgb && channels > colors));
    prepareRle(view, composite + 2, channels, colors + Number(alpha), colorMode === bitmap ? Math.ceil(width / 8) : width);
  }

  const psd = readPsd(buffer, {
    useImageData: true,
    skipLayerImageData: true,
    skipThumbnail: true,
    skipLinkedFilesData: true,
  });
  // Photoshop may write a placeholder when Maximize Compatibility is off.
  if (!psd.imageData || psd.imageResources?.versionInfo?.hasRealMergedData === false) {
    throw missingComposite();
  }

  // The reader treats the fourth RGB channel as opacity, but without a negative
  // layer count (Photoshop's sign of real transparency) extra channels are saved
  // selections, named or not, so the picture is opaque.
  if (colorMode === rgb && channels > 3 && !hasTransparency) {
    const pixels = psd.imageData.data;
    for (let alpha = 3; alpha < pixels.length; alpha += 4) pixels[alpha] = 255;
  }
  return createImageBitmap(psd.imageData);
}
