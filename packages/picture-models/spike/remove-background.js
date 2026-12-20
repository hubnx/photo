// Remove a picture's background on the person's own computer: BiRefNet lite, on WebGPU, or on WASM when WebGPU is off.
// It returns the mask as well as the cut-out, since hubnx Design keeps the original plus the mask
//, and Photo's edge brush edits that same mask.
// Gate 0 spike (2026-11-29/30), kept as a working reference for packages/picture-models/src.
const defaultRuntime = '/node_modules/onnxruntime-web/dist/';

// 512, not BiRefNet lite's native 1024: at 1024 the browser runs out of memory (std::bad_alloc, Gate 0, 2026-11-29),
// which is why bg0 also uses 512 exports.
const modelSide = 512;
const imageNetMean = [0.485, 0.456, 0.406];
const imageNetStd = [0.229, 0.224, 0.225];

// runtimeFolder: which onnxruntime-web build to use; Gate 0 compares versions because 1.31.1's WebGPU gave wrong masks.
export async function loadBackgroundRemover({ modelUrl, backend, runtimeFolder = defaultRuntime }) {
  const ort = await import(`${runtimeFolder}ort.all.min.mjs`);
  ort.env.wasm.wasmPaths = runtimeFolder;
  const session = await ort.InferenceSession.create(modelUrl, { executionProviders: [backend], graphOptimizationLevel: 'all' });
  const inputName = session.inputNames[0];
  const inputType = session.inputMetadata?.[0]?.type ?? 'float32';
  return { ort, session, inputName, inputType, outputName: session.outputNames.at(-1) };
}

function pictureToTensor(ort, bitmap, inputType) {
  const canvas = new OffscreenCanvas(modelSide, modelSide);
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0, modelSide, modelSide);
  const { data } = context.getImageData(0, 0, modelSide, modelSide);
  const plane = modelSide * modelSide;
  const values = new Float32Array(3 * plane);
  for (let pixel = 0; pixel < plane; pixel++) {
    for (let channel = 0; channel < 3; channel++) {
      values[channel * plane + pixel] = (data[pixel * 4 + channel] / 255 - imageNetMean[channel]) / imageNetStd[channel];
    }
  }
  // An fp16 export may want fp16 in; Float16Array is in Chrome 135+, Safari 18.2+ and Firefox 129+.
  const typed = inputType === 'float16' ? Float16Array.from(values) : values;
  return new ort.Tensor(inputType, typed, [1, 3, modelSide, modelSide]);
}

// The model's output is logits unless its export already ends in a sigmoid; both become 0–255 opacity.
function outputToMask(output) {
  const values = output.data;
  let smallest = Infinity;
  let largest = -Infinity;
  for (const value of values) { if (value < smallest) smallest = value; if (value > largest) largest = value; }
  const isProbability = smallest >= 0 && largest <= 1;
  const opacity = new Uint8ClampedArray(values.length);
  for (let index = 0; index < values.length; index++) {
    const value = Number(values[index]);
    opacity[index] = 255 * (isProbability ? value : 1 / (1 + Math.exp(-value)));
  }
  return opacity;
}

export async function removeBackground(remover, bitmap) {
  const timings = {};
  let started = performance.now();
  const input = pictureToTensor(remover.ort, bitmap, remover.inputType);
  timings.prepareMs = Math.round(performance.now() - started);

  started = performance.now();
  const results = await remover.session.run({ [remover.inputName]: input });
  timings.inferenceMs = Math.round(performance.now() - started);

  started = performance.now();
  const output = results[remover.outputName];
  const modelMask = outputToMask(output);
  { let low = Infinity, high = -Infinity, sum = 0; for (const value of output.data) { const number = Number(value); if (number < low) low = number; if (number > high) high = number; sum += number; }
    timings.output = { names: remover.session.outputNames, dims: output.dims, type: output.type, low, high, mean: sum / output.data.length, maskMean: modelMask.reduce((total, value) => total + value, 0) / modelMask.length }; }
  // Scale the model's square mask back to the picture's own size.
  const square = new OffscreenCanvas(modelSide, modelSide);
  const squareData = new ImageData(modelSide, modelSide);
  for (let index = 0; index < modelMask.length; index++) {
    squareData.data[index * 4 + 3] = modelMask[index];
  }
  square.getContext('2d').putImageData(squareData, 0, 0);
  const { width, height } = bitmap;
  const sized = new OffscreenCanvas(width, height);
  const sizedContext = sized.getContext('2d');
  sizedContext.drawImage(square, 0, 0, width, height);
  const maskPixels = sizedContext.getImageData(0, 0, width, height).data;
  const mask = new Uint8ClampedArray(width * height);
  for (let index = 0; index < mask.length; index++) mask[index] = maskPixels[index * 4 + 3];

  const picture = new OffscreenCanvas(width, height);
  const pictureContext = picture.getContext('2d');
  pictureContext.drawImage(bitmap, 0, 0);
  const cutout = pictureContext.getImageData(0, 0, width, height);
  for (let index = 0; index < mask.length; index++) cutout.data[index * 4 + 3] = mask[index];
  timings.finishMs = Math.round(performance.now() - started);

  return { mask, cutout, width, height, timings };
}

// WebGPU can return a mask with no subject on some GPUs (this Mac's AMD GCN-4 at Gate 0, 2026-11-29, on
// onnxruntime-web 1.22 and 1.31 alike; bg0 guards against the same). So a WebGPU mask is checked, and a blank one
// sends this computer to WASM, remembered so later pictures skip the wasted WebGPU run.
const webgpuFailureKey = 'hubnx-photo:webgpu-mask-failure:birefnet-lite-512';

export function maskHasSubject(mask) {
  let opaque = 0;
  for (const value of mask) if (value > 127) opaque++;
  const share = opaque / mask.length;
  return share > 0.005 && share < 0.995;
}

function webgpuFailedBefore() {
  try { return localStorage.getItem(webgpuFailureKey) === '1'; } catch { return false; }
}

function rememberWebgpuFailure() {
  try { localStorage.setItem(webgpuFailureKey, '1'); } catch { /* the fallback still applies to this page */ }
}

export async function removeBackgroundOnBestBackend(bitmap, { webgpuModelUrl, wasmModelUrl, runtimeFolder }) {
  if (navigator.gpu && !webgpuFailedBefore()) {
    try {
      const remover = await loadBackgroundRemover({ modelUrl: webgpuModelUrl, backend: 'webgpu', runtimeFolder });
      const result = await removeBackground(remover, bitmap);
      if (maskHasSubject(result.mask)) return { ...result, backend: 'webgpu' };
      console.warn('picture-models.webgpu-blank-mask: falling back to WASM');
    } catch (error) {
      console.warn('picture-models.webgpu-failed: falling back to WASM', error);
    }
    rememberWebgpuFailure();
  }
  const remover = await loadBackgroundRemover({ modelUrl: wasmModelUrl, backend: 'wasm', runtimeFolder });
  return { ...(await removeBackground(remover, bitmap)), backend: 'wasm' };
}
