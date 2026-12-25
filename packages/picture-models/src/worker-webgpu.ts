// The worker with the graphics card: ONNX Runtime's build for WebGPU, which can also use the processor.

import * as ort from 'onnxruntime-web/webgpu';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { startJobs } from './worker';

startJobs(ort, ortWasmUrl);
