/**
 * Loading Cloudflare Turnstile in the browser. The script comes from Cloudflare, so the page's
 * content security policy must allow it (see scripts/serve-web.mjs). It is loaded once, and only
 * on the sign-in page when the server says the bot check is on.
 */

export const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export interface TurnstileRenderOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
  theme?: "light" | "dark" | "auto";
  action?: string;
}

export interface TurnstileApi {
  render: (element: HTMLElement, options: TurnstileRenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

export function loadTurnstile(timeoutMs = 15_000): Promise<TurnstileApi> {
  if (typeof window !== "undefined" && window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = TURNSTILE_SRC;
    script.async = true;
    script.defer = true;
    const timer = setTimeout(() => fail(new Error("timeout")), timeoutMs);
    const fail = (err: Error) => {
      clearTimeout(timer);
      script.remove();
      loading = null; // allow another try
      reject(err);
    };
    script.onload = () => {
      clearTimeout(timer);
      loading = null; // from here on window.turnstile answers
      if (window.turnstile) resolve(window.turnstile);
      else fail(new Error("Turnstile did not start"));
    };
    script.onerror = () => fail(new Error("Turnstile could not be loaded"));
    document.head.appendChild(script);
  });
  return loading;
}

/** What to tell the person for each way the server can refuse a sign-in because of the bot check. */
export function botCheckMessage(details: readonly string[]): string | null {
  if (details.includes("bot_check_missing")) return "Complete the bot check, then sign in.";
  if (details.includes("bot_check_failed")) return "The bot check did not pass. Please try again.";
  if (details.includes("bot_check_unavailable")) return "The bot check could not be verified just now. Please try again in a moment.";
  return null;
}
