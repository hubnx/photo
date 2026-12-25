// The picture-models package: one function per job, run in a module Web Worker, WebGPU first and checked, WASM otherwise.
// The interface: docs/picture-models.md.

export {
  modelsAreBundled,
  prepareSelection,
  preload,
  release,
  removeBackground,
  removeObject,
  upscale,
  useBundledModels,
  useModelsOf,
} from './client';
export { modelLicences } from './licences/index';
export type { PhoneModels } from './protocol';
export {
  PictureModelsError,
  type Job,
  type JobOptions,
  type Mask,
  type ModelLicence,
  type PictureModelsErrorCode,
  type Point,
  type Progress,
  type Selection,
} from './types';
