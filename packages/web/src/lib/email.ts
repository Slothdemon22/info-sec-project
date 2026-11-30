/** A quick check of an email address in the form, so a typo is caught before it is sent. The server checks again. */
export const EMAIL_MAX = 254;
const SHAPE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The message to show under the field, or null when the address is empty (which means none) or looks right. */
export function checkEmail(value: string): string | null {
  const v = value.trim();
  if (v === "") return null;
  if (v.length > EMAIL_MAX) return `Use at most ${EMAIL_MAX} characters.`;
  if (!SHAPE.test(v)) return "Enter an address like name@example.com.";
  return null;
}
