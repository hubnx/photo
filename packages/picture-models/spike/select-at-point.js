// Select the object under the person's click, on their own computer: SlimSAM-77 (Apache-2.0), quantized.
// The picture is encoded once (the slow part); each click then runs only the small decoder, so clicks feel instant.
// Gate 0 spike (2026-11-29/30), kept as a working reference for packages/picture-models/src.
const defaultRuntime = '/node_modules/onnxruntime-web/dist/';
const encoderSide = 1024; // SAM's longest edge, padded to a square (preprocessor_config.json)
const imageNetMean = [0.485, 0.456, 0.406];
const imageNetStd = [0.229, 0.224, 0.225];

export async function loadSelector({ encoderUrl, decoderUrl, backend = 'wasm', runtimeFolder = defaultRuntime }) {
  const ort = await import(`${runtimeFolder}ort.all.min.mjs`);
  ort.env.wasm.wasmPaths = runtimeFolder;
  const options = { executionProviders: [backend], graphOptimizationLevel: 'all' };
  const [encoder, decoder] = await Promise.all([
    ort.InferenceSession.create(encoderUrl, options),
    ort.InferenceSession.create(decoderUrl, options),
  ]);
  return { ort, encoder, decoder };
}

// Resize the longest edge to 1024, normalise, pad bottom and right with zeros, then encode.
export async function encodePicture(selector, bitmap) {
  const { ort, encoder } = selector;
  const scale = encoderSide / Math.max(bitmap.width, bitmap.height);
  const scaledWidth = Math.round(bitmap.width * scale);
  const scaledHeight = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(scaledWidth, scaledHeight);
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0, scaledWidth, scaledHeight);
  const { data } = context.getImageData(0, 0, scaledWidth, scaledHeight);
  const plane = encoderSide * encoderSide;
  const values = new Float32Array(3 * plane);
  for (let row = 0; row < scaledHeight; row++) {
    for (let column = 0; column < scaledWidth; column++) {
      const source = (row * scaledWidth + column) * 4;
      const target = row * encoderSide + column;
      for (let channel = 0; channel < 3; channel++) {
        values[channel * plane + target] = (data[source + channel] / 255 - imageNetMean[channel]) / imageNetStd[channel];
      }
    }
  }
  const started = performance.now();
  const outputs = await encoder.run({ [encoder.inputNames[0]]: new ort.Tensor('float32', values, [1, 3, encoderSide, encoderSide]) });
  return { outputs, scale, width: bitmap.width, height: bitmap.height, scaledWidth, scaledHeight, encodeMs: Math.round(performance.now() - started) };
}

// One click (a point the person wants selected) → the best of SAM's three masks, at the picture's own size.
export async function selectAtPoint(selector, encoded, { x, y }) {
  const { ort, decoder } = selector;
  const feeds = {};
  for (const name of decoder.inputNames) {
    if (name === 'input_points') feeds[name] = new ort.Tensor('float32', new Float32Array([x * encoded.scale, y * encoded.scale]), [1, 1, 1, 2]);
    else if (name === 'input_labels') feeds[name] = new ort.Tensor('int64', new BigInt64Array([1n]), [1, 1, 1]);
    else if (encoded.outputs[name]) feeds[name] = encoded.outputs[name];
    else throw new Error(`picture-models.select: the decoder wants an input this module doesn't know: ${name}`);
  }
  const started = performance.now();
  const results = await decoder.run(feeds);
  const decodeMs = Math.round(performance.now() - started);
  const scores = results.iou_scores.data;
  let best = 0;
  for (let index = 1; index < scores.length; index++) if (scores[index] > scores[best]) best = index;
  // pred_masks is [1, 1, 3, 256, 256] logits over the padded square; crop the picture's part and scale it up.
  const [, , , maskSide] = results.pred_masks.dims;
  const lowRes = new ImageData(maskSide, maskSide);
  const offset = best * maskSide * maskSide;
  for (let index = 0; index < maskSide * maskSide; index++) lowRes.data[index * 4 + 3] = results.pred_masks.data[offset + index] > 0 ? 255 : 0;
  const square = new OffscreenCanvas(maskSide, maskSide);
  square.getContext('2d').putImageData(lowRes, 0, 0);
  const visibleSide = (maskSide * encoded.scaledWidth) / encoderSide;
  const visibleHeight = (maskSide * encoded.scaledHeight) / encoderSide;
  const sized = new OffscreenCanvas(encoded.width, encoded.height);
  const sizedContext = sized.getContext('2d');
  sizedContext.drawImage(square, 0, 0, visibleSide, visibleHeight, 0, 0, encoded.width, encoded.height);
  const alpha = sizedContext.getImageData(0, 0, encoded.width, encoded.height).data;
  const mask = new Uint8ClampedArray(encoded.width * encoded.height);
  for (let index = 0; index < mask.length; index++) mask[index] = alpha[index * 4 + 3] > 127 ? 255 : 0;
  return { mask, score: scores[best], decodeMs, decoderInputs: decoder.inputNames, decoderOutputs: decoder.outputNames };
}
