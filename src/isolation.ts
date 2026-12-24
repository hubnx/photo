// Hosting, Vite and the offline app need the same headers for threaded WASM.
// Safari requires require-corp: it has no credentialless.
export const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};
