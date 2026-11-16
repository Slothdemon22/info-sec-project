/**
 * After signing in, the user goes back to the page they asked for. That path comes from the
 * browser's own navigation state, but it is still checked: only a plain in-app path is accepted,
 * so a crafted value can never send someone to another site or back to the sign-in page.
 */
export function safeReturnPath(value: unknown): string {
  if (typeof value !== "string") return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\r\n\t]/.test(value)) return "/";
  if (value === "/login" || value.startsWith("/login?") || value.startsWith("/login/")) return "/";
  return value.length > 300 ? "/" : value;
}
