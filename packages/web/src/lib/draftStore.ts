import { ArchitectureModelSchema, type ArchitectureModel } from "@policytwin/shared";

/**
 * A backup of unsaved work, kept in this browser only. It is never sent anywhere, and anything
 * read back is checked against the model schema again, because storage can be edited by hand.
 */

const PREFIX = "policytwin:draft:";
const MAX_BYTES = 2_000_000;

export function writeStoredDraft(key: string, model: ArchitectureModel): boolean {
  try {
    const text = JSON.stringify({ savedAt: Date.now(), body: model });
    if (text.length > MAX_BYTES) return false;
    localStorage.setItem(PREFIX + key, text);
    return true;
  } catch {
    return false; // storage is full, blocked or unavailable: the backup is a convenience only
  }
}

export function readStoredDraft(key: string): ArchitectureModel | null {
  try {
    const text = localStorage.getItem(PREFIX + key);
    if (!text) return null;
    const parsed = ArchitectureModelSchema.safeParse((JSON.parse(text) as { body?: unknown }).body);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function clearStoredDraft(key: string): void {
  try {
    localStorage.removeItem(PREFIX + key);
  } catch {
    // nothing to clean up if storage is unavailable
  }
}
