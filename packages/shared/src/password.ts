export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export const PASSWORD_ISSUES = [
  "too_short",
  "too_long",
  "contains_username",
  "common_password",
  "repetitive",
] as const;
export type PasswordIssue = (typeof PASSWORD_ISSUES)[number];

export const PASSWORD_ISSUE_TEXT: Record<PasswordIssue, string> = {
  too_short: `Use at least ${PASSWORD_MIN_LENGTH} characters.`,
  too_long: `Use at most ${PASSWORD_MAX_LENGTH} characters.`,
  contains_username: "Do not include your username.",
  common_password: "This password is too common.",
  repetitive: "Use a wider mix of characters.",
};

// Length-based policy (no forced symbol rules); the server and the UI share these checks.
const COMMON_PASSWORDS = new Set([
  "password", "passw0rd", "123456789012", "1234567890123", "qwertyuiop12", "qwertyuiopas",
  "letmein", "welcome", "iloveyou", "changeme", "administrator", "adminadmin", "trustno1",
  "football", "baseball", "monkey", "dragon", "sunshine", "princess", "abc123", "master",
  "correcthorsebatterystaple", "secret", "default", "login", "whatever", "freedom",
]);

export interface PasswordContext {
  username?: string;
}

/** Returns every policy problem found, or an empty array when the password is acceptable. */
export function checkPassword(password: string, context: PasswordContext = {}): PasswordIssue[] {
  const issues: PasswordIssue[] = [];
  const length = [...password].length;
  if (length < PASSWORD_MIN_LENGTH) issues.push("too_short");
  if (length > PASSWORD_MAX_LENGTH) issues.push("too_long");

  const lower = password.toLowerCase();
  const username = context.username?.trim().toLowerCase();
  if (username && username.length >= 3 && lower.includes(username)) issues.push("contains_username");

  const lettersOnly = lower.replace(/[^a-z]/g, "");
  if (COMMON_PASSWORDS.has(lower) || COMMON_PASSWORDS.has(lettersOnly)) issues.push("common_password");

  if (new Set(password).size < 5 && length > 0) issues.push("repetitive");
  return issues;
}
