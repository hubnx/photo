// Upscale a picture 4× on the person's own computer: Real-ESRGAN general-x4v3 (BSD-3-Clause), Qualcomm AI Hub's
// ONNX export, whose input is fixed at 128×128. So the picture is cut into overlapping tiles, each tile is upscaled,
// and only each tile's middle is kept, which hides the seams.
// Gate 0 spike (2026-11-29/30), kept as a working reference for packages/picture-models/src.
const defaultRuntime = '/node_modules/onnxruntime-web/dist/';
const tileSide = 128;
const overlap = 8; // input pixels dropped at each inner tile edge
const factor = 4;

export async function loadUpscaler({ modelUrl, externalDataUrl, externalDataName, backend = 'wasm', runtimeFolder = defaultRuntime }) {
  const ort = await import(`${runtimeFolder}ort.all.min.mjs`);
  ort.env.wasm.wasmPaths = runtimeFolder;
  const session = await ort.InferenceSession.create(modelUrl, {
    executionProviders: [backend],
    graphOptimizationLevel: 'all',
    externalData: [{ path: externalDataName, data: externalDataUrl }],
  });
  return { ort, session };
}

// Tile origins along one side: every (tile - 2 × overlap) pixels, the last one flush with the far edge.
function tileOrigins(length) {
  const step = tileSide - 2 * overlap;
  const origins = [];
  for (let origin = 0; origin + tileSide < length; origin += step) origins.push(origin);
  origins.push(Math.max(0, length - tileSide));
  return origins;
}

export async function upscale(upscaler, bitmap) {
  const { ort, session } = upscaler;
  const { width, height } = bitmap;
  if (width < tileSide || height < tileSide) throw new Error(`picture-models.upscale: pictures under ${tileSide} px aren't handled in the spike`);
  const source = new OffscreenCanvas(width, height);
  const sourceContext = source.getContext('2d');
  sourceContext.drawImage(bitmap, 0, 0);
  const sourcePixels = sourceContext.getImageData(0, 0, width, height).data;
  const result = new ImageData(width * factor, height * factor);
  const plane = tileSide * tileSide;
  const outputSide = tileSide * factor;
  let tiles = 0;
  const started = performance.now();
  for (const top of tileOrigins(height)) {
    for (const left of tileOrigins(width)) {
      const input = new Float32Array(3 * plane);
      for (let row = 0; row < tileSide; row++) {
        for (let column = 0; column < tileSide; column++) {
          const from = ((top + row) * width + left + column) * 4;
          for (let channel = 0; channel < 3; channel++) input[channel * plane + row * tileSide + column] = sourcePixels[from + channel] / 255;
        }
      }
      const outputs = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, tileSide, tileSide]) });
      const upscaled = outputs[session.outputNames[0]].data;
      // Keep the tile's middle; keep its outer edges only where they are the picture's edges.
      const keepTop = top === 0 ? 0 : overlap * factor;
      const keepLeft = left === 0 ? 0 : overlap * factor;
      const keepBottom = top + tileSide >= height ? outputSide : outputSide - overlap * factor;
      const keepRight = left + tileSide >= width ? outputSide : outputSide - overlap * factor;
      const outputPlane = outputSide * outputSide;
      for (let row = keepTop; row < keepBottom; row++) {
        for (let column = keepLeft; column < keepRight; column++) {
          const to = ((top * factor + row) * width * factor + left * factor + column) * 4;
          for (let channel = 0; channel < 3; channel++) result.data[to + channel] = 255 * upscaled[channel * outputPlane + row * outputSide + column];
          result.data[to + 3] = 255;
        }
      }
      tiles++;
    }
  }
  return { result, tiles, upscaleMs: Math.round(performance.now() - started) };
}
