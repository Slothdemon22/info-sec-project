/** Hands a downloaded blob to the browser as a file. Only plain, safe file names are used. */

const SAFE = /^[A-Za-z0-9._-]{1,100}$/;

export function safeFilename(suggested: string | null, fallback: string): string {
  return suggested && SAFE.test(suggested) && !suggested.startsWith(".") ? suggested : fallback;
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
