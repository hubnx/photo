// The worker for the processor alone, on phones: this build of ONNX Runtime is half as large, and so is what Safari needs
// beside it to turn it into machine code. The whole page then takes 0.8 GB at most for a cut-out, not 1.1 (docs/picture-models.md).

import * as ort from 'onnxruntime-web/wasm';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { startJobs } from './worker';

startJobs(ort, ortWasmUrl, true);
