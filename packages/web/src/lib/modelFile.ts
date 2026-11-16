/**
 * Checks on a model file before it is sent. They give quick, friendly feedback; the server
 * repeats every check (type, size, structure) and is the one that decides.
 */

/** The server accepts bodies up to 256 KB; stay a little under so the envelope fits. */
export const MAX_IMPORT_BYTES = 240 * 1024;

const FILE_NAME = /^[\w .()-]{1,100}\.json$/i;

export function checkModelFile(file: { name: string; size: number }): string | null {
  if (!FILE_NAME.test(file.name)) return "Choose a .json file with a plain name (letters, numbers, spaces, dots, dashes).";
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_IMPORT_BYTES) return `That file is too large. The limit is ${Math.floor(MAX_IMPORT_BYTES / 1024)} KB.`;
  return null;
}

export type ParsedModelFile = { ok: true; value: unknown } | { ok: false; error: string };

export function parseModelText(text: string): ParsedModelFile {
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== "object" || Array.isArray(value)) return { ok: false, error: "The file must contain a JSON object describing the model." };
    return { ok: true, value };
  } catch {
    return { ok: false, error: "The file is not valid JSON." };
  }
}

/** A model name as the server accepts it: trimmed, 1 to 120 characters. */
export function checkModelName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "Enter a name.";
  if (trimmed.length > 120) return "Use at most 120 characters.";
  return null;
}
