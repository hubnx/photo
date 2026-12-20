// Remove an object the person brushed over, on their own computer: MI-GAN's pipeline export (MIT, from its first
// author's Hugging Face page, which MI-GAN's README links). The pipeline crops around the hole, runs at 512 and blends
// back itself, so this module only converts pixels.
// Gate 0 spike (2026-11-29/30), kept as a working reference for packages/picture-models/src.
const defaultRuntime = '/node_modules/onnxruntime-web/dist/';

export async function loadObjectRemover({ modelUrl, backend = 'wasm', runtimeFolder = defaultRuntime }) {
  const ort = await import(`${runtimeFolder}ort.all.min.mjs`);
  ort.env.wasm.wasmPaths = runtimeFolder;
  const session = await ort.InferenceSession.create(modelUrl, { executionProviders: [backend], graphOptimizationLevel: 'all' });
  return { ort, session, inputs: session.inputNames, inputMetadata: session.inputMetadata, outputs: session.outputNames };
}

// holeMask: one byte per pixel, 255 where the person brushed (remove), 0 elsewhere.
// MI-GAN wants the opposite (255 = keep), as a strictly binary mask.
export async function removeObject(remover, bitmap, holeMask) {
  const { ort, session } = remover;
  const { width, height } = bitmap;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0);
  const pixels = context.getImageData(0, 0, width, height);
  const plane = width * height;
  const image = new Uint8Array(3 * plane);
  const keep = new Uint8Array(plane);
  for (let pixel = 0; pixel < plane; pixel++) {
    for (let channel = 0; channel < 3; channel++) image[channel * plane + pixel] = pixels.data[pixel * 4 + channel];
    keep[pixel] = holeMask[pixel] > 127 ? 0 : 255;
  }
  const feeds = {
    [session.inputNames[0]]: new ort.Tensor('uint8', image, [1, 3, height, width]),
    [session.inputNames[1]]: new ort.Tensor('uint8', keep, [1, 1, height, width]),
  };
  const started = performance.now();
  const results = await session.run(feeds);
  const inferenceMs = Math.round(performance.now() - started);
  const output = results[session.outputNames[0]];
  const filled = new ImageData(width, height);
  for (let pixel = 0; pixel < plane; pixel++) {
    for (let channel = 0; channel < 3; channel++) filled.data[pixel * 4 + channel] = output.data[channel * plane + pixel];
    filled.data[pixel * 4 + 3] = 255;
  }
  return { filled, inferenceMs, outputDims: output.dims, outputType: output.type };
}
