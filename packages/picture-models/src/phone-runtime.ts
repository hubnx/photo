// Stand-in for onnxruntime-web inside worker-phone.ts: asks the page to open, run and close models
// through the phone shell's native ONNX Runtime instead of loading WebAssembly in the web view.

import type * as Ort from 'onnxruntime-web/webgpu';
import {
  collectTransferBuffers,
  type ModelFiles,
  type ModelNumbers,
  type PhoneModelCall,
  type PhoneModelResult,
  type WorkerRequest,
  type WorkerResponse,
} from './protocol';

class PhoneTensor {
  constructor(
    readonly type: 'float16' | 'float32' | 'int64' | 'uint8',
    readonly data: Uint16Array | Float32Array | BigInt64Array | Uint8Array,
    readonly dims: readonly number[],
  ) {}
  dispose(): void {}
}

type PendingCall = { resolve: (result: Extract<PhoneModelResult, { ok: true }>) => void; reject: (error: Error) => void };
let nextCallId = 1;
const pendingCalls = new Map<number, PendingCall>();
let listeningScope: unknown = null;

function rebuildError({ name, message }: { name?: string; message: string }): Error {
  if (name === 'RangeError') return new RangeError(message);
  if (name === 'QuotaExceededError' && typeof DOMException !== 'undefined') return new DOMException(message, name);
  const error = new Error(message);
  if (name) error.name = name;
  return error;
}

function callPage(call: PhoneModelCall, transfer: Transferable[] = []): Promise<Extract<PhoneModelResult, { ok: true }>> {
  const scope = self as unknown as Worker;
  if (listeningScope !== scope) {
    listeningScope = scope;
    pendingCalls.clear();
    scope.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
      if (event.data.type !== 'phone-model-reply') return;
      const entry = pendingCalls.get(event.data.callId);
      if (!entry) return;
      pendingCalls.delete(event.data.callId);
      if (event.data.result.ok) entry.resolve(event.data.result);
      else entry.reject(rebuildError(event.data.result));
    });
  }
  const callId = nextCallId++;
  return new Promise((resolve, reject) => {
    pendingCalls.set(callId, { resolve, reject });
    try {
      scope.postMessage({ type: 'phone-model', callId, call } satisfies WorkerResponse, transfer);
    } catch (error) {
      pendingCalls.delete(callId);
      reject(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

function toModelNumbers({ type, data, dims }: PhoneTensor): ModelNumbers {
  if (type !== 'float32' && type !== 'float16') {
    throw new Error(`picture-models.phone-runtime: unsupported tensor type "${type}"`);
  }
  return { type, dims: [...dims], bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

function fromModelNumbers({ type, dims, bytes }: ModelNumbers): PhoneTensor {
  const elementBytes = type === 'float16' ? 2 : 4;
  if (bytes.byteLength % elementBytes !== 0) {
    throw new Error(`picture-models.phone-runtime: ${type} byte length ${bytes.byteLength} is not a multiple of ${elementBytes}`);
  }
  const view = bytes.byteOffset % elementBytes === 0 ? bytes : bytes.slice();
  const data =
    type === 'float16'
      ? new Uint16Array(view.buffer, view.byteOffset, view.byteLength / 2)
      : new Float32Array(view.buffer, view.byteOffset, view.byteLength / 4);
  return new PhoneTensor(type, data, dims);
}

export const phoneRuntime = {
  env: { logLevel: 'error', wasm: { proxy: false, wasmPaths: {} } },
  Tensor: PhoneTensor,
  InferenceSession: {
    async create(steps: string | Uint8Array, options?: Ort.InferenceSession.SessionOptions) {
      let weights: Record<string, string> | undefined;
      if (options?.externalData?.length) {
        weights = {};
        for (const entry of options.externalData) {
          if (typeof entry === 'string' || typeof entry.data !== 'string') {
            throw new Error('picture-models.phone-runtime: external data must be a bundled file path');
          }
          weights[entry.path] = entry.data;
        }
      }
      const files: ModelFiles = weights ? { steps, weights } : { steps };
      const transfer: Transferable[] =
        steps instanceof Uint8Array && steps.buffer instanceof ArrayBuffer ? [steps.buffer] : [];
      const reply = await callPage({ kind: 'open', files }, transfer);
      if (reply.kind !== 'open') throw new Error('picture-models.phone-runtime: unexpected open reply');
      const { modelId, inputs, outputs } = reply;
      return {
        inputNames: inputs.map((input) => input.name),
        outputNames: outputs,
        inputMetadata: inputs.map(({ name, type }) => ({ name, isTensor: true as const, type })),
        async run(feeds: Record<string, PhoneTensor>) {
          const wireInputs: Record<string, ModelNumbers> = {};
          for (const [name, tensor] of Object.entries(feeds)) wireInputs[name] = toModelNumbers(tensor);
          const ran = await callPage({ kind: 'run', modelId, inputs: wireInputs }, collectTransferBuffers(wireInputs));
          if (ran.kind !== 'run') throw new Error('picture-models.phone-runtime: unexpected run reply');
          return Object.fromEntries(Object.entries(ran.outputs).map(([name, numbers]) => [name, fromModelNumbers(numbers)]));
        },
        async release() {
          await callPage({ kind: 'close', modelId });
        },
      };
    },
  },
} as unknown as typeof Ort;
