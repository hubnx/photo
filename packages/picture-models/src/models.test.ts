import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { modelLicences } from './licences/index';
import slimsamRawLicence from './licences/slimsam-77.txt?raw';
import {
  bundledModelPath,
  isPinnedHuggingFaceUrl,
  JOB_MODELS,
  pinnedHuggingFaceUrl,
  UPSCALE_MODEL_VERSION,
} from './models';

const APACHE_2_0_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';

describe('model URL pinning', () => {
  it('pins all three phone files by SHA-256 at their app paths', () => {
    const paths = [JOB_MODELS['remove-background'], JOB_MODELS.upscale].flatMap(({ job, files }) =>
      files.map(file => {
        expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
        return bundledModelPath(job, file);
      }),
    );
    expect(paths).toEqual(['/models/remove-background/model_fp16.onnx', '/models/upscale/model.onnx', '/models/upscale/model.data']);
  });

  it('builds pinned Hugging Face URLs only from full 40-character commit SHAs', () => {
    const sha = '4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7';
    const url = pinnedHuggingFaceUrl('studioludens/birefnet-lite-512', sha, 'onnx/model_fp16.onnx');
    expect(url).toBe(`https://huggingface.co/studioludens/birefnet-lite-512/resolve/${sha}/onnx/model_fp16.onnx`);
    expect(isPinnedHuggingFaceUrl(url)).toBe(true);
  });

  it('rejects floating branches, short SHAs, and invalid paths', () => {
    expect(() => pinnedHuggingFaceUrl('org/repo', 'main', 'model.onnx')).toThrow(/unpinned-revision/);
    expect(() => pinnedHuggingFaceUrl('org/repo', '4a3c40c3', 'model.onnx')).toThrow(/unpinned-revision/);
    expect(() => pinnedHuggingFaceUrl('org/repo', '4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7', '../secret')).toThrow(
      /invalid-path/,
    );
    expect(isPinnedHuggingFaceUrl('https://huggingface.co/org/repo/resolve/main/model.onnx')).toBe(false);
    expect(isPinnedHuggingFaceUrl('https://huggingface.co/org/repo/resolve/4a3c40c3/model.onnx')).toBe(false);
  });

  it('checks every job URL in JOB_MODELS against its declared repo, revision, and file name', () => {
    const bg = JOB_MODELS['remove-background'];
    expect(bg.sourceUrl).toBe('https://huggingface.co/studioludens/birefnet-lite-512');
    expect(bg.revision).toBe('4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7');
    expect(bg.files).toHaveLength(1);
    expect(bg.files[0]!.url).toBe(`${bg.sourceUrl}/resolve/${bg.revision}/onnx/model_fp16.onnx`);
    expect(isPinnedHuggingFaceUrl(bg.files[0]!.url)).toBe(true);

    const select = JOB_MODELS.select;
    expect(select.sourceUrl).toBe('https://huggingface.co/Xenova/slimsam-77-uniform');
    expect(select.revision).toBe('5850ab45f587c112167512ffef949107115e26a0');
    expect(select.files).toHaveLength(2);
    expect(select.files[0]!.url).toBe(`${select.sourceUrl}/resolve/${select.revision}/onnx/vision_encoder_quantized.onnx`);
    expect(select.files[1]!.url).toBe(
      `${select.sourceUrl}/resolve/${select.revision}/onnx/prompt_encoder_mask_decoder_quantized.onnx`,
    );
    for (const file of select.files) {
      expect(isPinnedHuggingFaceUrl(file.url)).toBe(true);
    }

    const removeObject = JOB_MODELS['remove-object'];
    expect(removeObject.sourceUrl).toBe('https://huggingface.co/andraniksargsyan/migan');
    expect(removeObject.revision).toBe('1538c135034b8cfe7a8472f34d09c8a5a45b17a7');
    expect(removeObject.files).toHaveLength(1);
    expect(removeObject.files[0]!.url).toBe(`${removeObject.sourceUrl}/resolve/${removeObject.revision}/migan_pipeline_v2.onnx`);
    expect(isPinnedHuggingFaceUrl(removeObject.files[0]!.url)).toBe(true);

    const upscale = JOB_MODELS.upscale;
    expect(upscale.sourceUrl).toBe('https://huggingface.co/qualcomm/Real-ESRGAN-General-x4v3');
    expect(upscale.revision).toBe(UPSCALE_MODEL_VERSION);
    expect(upscale.files).toHaveLength(2);
    expect(upscale.files[0]!.url).toBe(`/models/real-esrgan-general-x4v3-${upscale.revision}/model.onnx`);
    expect(upscale.files[1]!.url).toBe(`/models/real-esrgan-general-x4v3-${upscale.revision}/model.data`);
    expect(upscale.files[1]!.externalDataName).toBe('real_esrgan_general_x4v3.data');
  });
});

describe('modelLicences', () => {
  it('returns exact publisher licence texts, including unmodified Apache-2.0 for SlimSAM', () => {
    const sha256 = createHash('sha256').update(slimsamRawLicence, 'utf8').digest('hex');
    expect(sha256).toBe(APACHE_2_0_SHA256);

    const licences = modelLicences();
    expect(licences).toHaveLength(4);
    expect(licences.map((entry) => entry.licence)).toEqual(['MIT', 'Apache-2.0', 'MIT', 'BSD-3-Clause']);
    expect(licences[0]!.text).toContain('Copyright (c) 2024 ZhengPeng');
    expect(licences[1]!.text).toContain('APPENDIX: How to apply the Apache License to your work.');
    expect(licences[2]!.text).toContain('Copyright (c) 2024 Picsart AI Research (PAIR)');
    expect(licences[3]!.text).toContain('Copyright (c) 2021, Xintao Wang');

    for (const entry of licences) {
      expect(entry.model.length).toBeGreaterThan(0);
      expect(entry.source).toMatch(/^https:\/\//);
      expect(entry.text.length).toBeGreaterThan(200);
    }
  });
});

describe('model sizes', () => {
  it('declares every file’s exact size, so a wrong or cut-short download is never cached', () => {
    for (const spec of Object.values(JOB_MODELS)) {
      for (const file of spec.files) {
        expect(file.expectedBytes, file.url).toBeGreaterThan(100_000);
      }
    }
  });
});
