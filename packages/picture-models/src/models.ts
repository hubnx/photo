// Single source of truth for every model's pinned source, revision, files and expected size (docs/gate0.md).

import type { Job } from './types.ts';

export const BUNDLED_WORKER_NAME = 'bundled-models';

export interface ModelFile {
  /** Role within the job (e.g. 'model', 'encoder', 'decoder', 'external-data'). */
  readonly role: 'model' | 'encoder' | 'decoder' | 'external-data';
  /** Filename expected by ONNX Runtime when mounted as external data. */
  readonly externalDataName?: string;
  /** Pinned download URL. */
  readonly url: string;
  /**
   * Exact byte length, enforced on download and used when Content-Length is absent. Hugging Face's
   * sizes were read from its API at each pinned revision (2026-12-20); the upscaler's are the files
   * from Qualcomm's v0.67.0 zip that Photo hosts.
   */
  readonly expectedBytes?: number;
  readonly sha256?: string;
}

export function canBundle(files: readonly ModelFile[]): files is readonly (ModelFile & { sha256: string })[] {
  return files.every(file => file.sha256 !== undefined);
}

export function bundledModelPath(job: Job, file: ModelFile): string {
  return `/models/${job}/${file.url.split('/').at(-1)}`;
}

export interface JobModelSpec {
  readonly job: Job;
  readonly name: string;
  readonly revision: string;
  readonly sourceUrl: string;
  readonly files: readonly ModelFile[];
}

const FULL_COMMIT_SHA = /^[0-9a-f]{40}$/;

/** Builds a Hugging Face download URL pinned to an immutable 40-character git commit SHA. */
export function pinnedHuggingFaceUrl(repo: string, revision: string, filePath: string): string {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error(`picture-models.invalid-repo: invalid Hugging Face repo "${repo}"`);
  }
  if (!FULL_COMMIT_SHA.test(revision)) {
    throw new Error(`picture-models.unpinned-revision: revision "${revision}" must be a 40-character commit SHA`);
  }
  const cleanPath = filePath.replace(/^\/+/, '');
  if (!cleanPath || cleanPath.includes('..')) {
    throw new Error(`picture-models.invalid-path: invalid model file path "${filePath}"`);
  }
  return `https://huggingface.co/${repo}/resolve/${revision}/${cleanPath}`;
}

/** Checks that a Hugging Face URL is pinned to a 40-character commit SHA rather than a floating branch like "main". */
export function isPinnedHuggingFaceUrl(url: string): boolean {
  const match = /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/([^/]+)\/.+$/.exec(url);
  if (!match) return false;
  return FULL_COMMIT_SHA.test(match[1] ?? '');
}

/**
 * Self-hosted path prefix for Qualcomm AI Hub's unzipped Real-ESRGAN general-x4v3 ONNX export (v0.67.0).
 * Qualcomm's original zip sits on S3 without browser CORS, so Photo serves the unzipped model.onnx and model.data
 * from its own host (docs/gate0.md §What it decides #5). Update this base when p19–p21 sets the production mirror.
 */
export const UPSCALE_MODEL_VERSION = 'v0.67.0';
export const UPSCALE_MODEL_BASE_PATH = `/models/real-esrgan-general-x4v3-${UPSCALE_MODEL_VERSION}`;

export const JOB_MODELS: Readonly<Record<Job, JobModelSpec>> = {
  'remove-background': {
    job: 'remove-background',
    name: 'BiRefNet lite 512 (fp16)',
    revision: '4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7',
    sourceUrl: 'https://huggingface.co/studioludens/birefnet-lite-512',
    files: [
      {
        role: 'model',
        url: pinnedHuggingFaceUrl(
          'studioludens/birefnet-lite-512',
          '4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7',
          'onnx/model_fp16.onnx',
        ),
        // Its steps come from graphs/make.py, which names each weight's place in this very file: make them again for another.
        expectedBytes: 98_484_532,
        sha256: 'eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516',
      },
    ],
  },
  select: {
    job: 'select',
    name: 'SlimSAM-77 quantized',
    revision: '5850ab45f587c112167512ffef949107115e26a0',
    sourceUrl: 'https://huggingface.co/Xenova/slimsam-77-uniform',
    files: [
      {
        role: 'encoder',
        url: pinnedHuggingFaceUrl(
          'Xenova/slimsam-77-uniform',
          '5850ab45f587c112167512ffef949107115e26a0',
          'onnx/vision_encoder_quantized.onnx',
        ),
        expectedBytes: 8_882_165,
      },
      {
        role: 'decoder',
        url: pinnedHuggingFaceUrl(
          'Xenova/slimsam-77-uniform',
          '5850ab45f587c112167512ffef949107115e26a0',
          'onnx/prompt_encoder_mask_decoder_quantized.onnx',
        ),
        expectedBytes: 4_903_810,
      },
    ],
  },
  'remove-object': {
    job: 'remove-object',
    name: 'MI-GAN pipeline v2',
    revision: '1538c135034b8cfe7a8472f34d09c8a5a45b17a7',
    sourceUrl: 'https://huggingface.co/andraniksargsyan/migan',
    files: [
      {
        role: 'model',
        url: pinnedHuggingFaceUrl(
          'andraniksargsyan/migan',
          '1538c135034b8cfe7a8472f34d09c8a5a45b17a7',
          'migan_pipeline_v2.onnx',
        ),
        expectedBytes: 28_079_181,
      },
    ],
  },
  upscale: {
    job: 'upscale',
    name: 'Real-ESRGAN general-x4v3',
    revision: UPSCALE_MODEL_VERSION,
    sourceUrl: 'https://huggingface.co/qualcomm/Real-ESRGAN-General-x4v3',
    files: [
      {
        role: 'model',
        url: `${UPSCALE_MODEL_BASE_PATH}/model.onnx`,
        expectedBytes: 158_541,
        sha256: 'ca44c913c9669c5e656d25bc900da6856e828b98422c17f31ddec69d99b331a0',
      },
      {
        role: 'external-data',
        // The name model.onnx itself gives its weights' file (its tensors' `location`), whatever URL serves them:
        // onnxruntime finds the bytes by this name, and 'model.data' failed to load (found 12-21 by reading the file).
        externalDataName: 'real_esrgan_general_x4v3.data',
        url: `${UPSCALE_MODEL_BASE_PATH}/model.data`,
        expectedBytes: 4_836_096,
        sha256: '512d0ec9940c2e9d85d27f2952f12a0b77b7841dc22df4ce9f3ea458bc98f37f',
      },
    ],
  },
};

export function modelSpecFor(job: Job): JobModelSpec {
  return JOB_MODELS[job];
}
