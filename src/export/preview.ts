// Reuse the size preview's bytes even if Download arrives while the encoder is running.
export function sizePreview(encode: () => Promise<Blob>, show: (size: number | null) => void) {
  let timer: ReturnType<typeof setTimeout>;
  let current: Promise<Blob> | undefined;

  function cancel() {
    clearTimeout(timer);
    current = undefined;
  }

  function schedule() {
    cancel();
    timer = setTimeout(async () => {
      const pending = encode();
      current = pending;
      try {
        const blob = await pending;
        if (pending === current) show(blob.size);
      } catch (error) {
        console.error('export.preview_failed', error);
        if (pending === current) {
          current = undefined;
          show(null);
        }
      }
    }, 300);
  }

  function download() {
    clearTimeout(timer);
    return current ?? encode();
  }
  return { schedule, cancel, download };
}
