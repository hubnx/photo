import type { ModelLicence } from '../types';
import birefnetLicence from './birefnet-lite.txt?raw';
import miganLicence from './mi-gan.txt?raw';
import realEsrganLicence from './real-esrgan.txt?raw';
import slimsamLicence from './slimsam-77.txt?raw';

const MODEL_LICENCES: readonly ModelLicence[] = Object.freeze([
  Object.freeze({
    model: 'BiRefNet lite 512',
    licence: 'MIT',
    text: birefnetLicence.trim(),
    source: 'https://huggingface.co/studioludens/birefnet-lite-512',
  }),
  Object.freeze({
    model: 'SlimSAM-77 quantized',
    licence: 'Apache-2.0',
    text: slimsamLicence.trim(),
    source: 'https://huggingface.co/Xenova/slimsam-77-uniform',
  }),
  Object.freeze({
    model: 'MI-GAN pipeline v2',
    licence: 'MIT',
    text: miganLicence.trim(),
    source: 'https://huggingface.co/andraniksargsyan/migan',
  }),
  Object.freeze({
    model: 'Real-ESRGAN general-x4v3',
    licence: 'BSD-3-Clause',
    text: realEsrganLicence.trim(),
    source: 'https://huggingface.co/qualcomm/Real-ESRGAN-General-x4v3',
  }),
]);

export function modelLicences(): readonly ModelLicence[] {
  return MODEL_LICENCES;
}
