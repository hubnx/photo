export async function saveFile(blob: Blob, name: string): Promise<boolean> {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  try {
    document.body.append(link);
    link.click();
    return true;
  } finally {
    link.remove();
    // Keep the blob URL alive briefly so the browser finishes starting the download.
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
}
