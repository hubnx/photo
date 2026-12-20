// Hosting, Vite and the offline app need the same headers for threaded WASM.
// Safari requires require-corp (docs/gate0.md, item 3).
export const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};
