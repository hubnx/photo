// The worker for phones whose shell runs ONNX Runtime outside the web view: loads no WebAssembly.

import { phoneRuntime } from './phone-runtime';
import { startJobs } from './worker';

startJobs(phoneRuntime, undefined, { onlyProcessor: true, opensOwnFiles: true });
