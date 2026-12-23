// The picture-models package: one function per job, run in a module Web Worker, WebGPU first and checked, WASM otherwise.
// The interface is agreed with hubnx Design (docs/picture-models.md) and changes only when both apps agree.

export {
  modelsAreBundled,
  prepareSelection,
  preload,
  release,
  removeBackground,
  removeObject,
  upscale,
  useBundledModels,
} from './client';
export { modelLicences } from './licences/index';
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
