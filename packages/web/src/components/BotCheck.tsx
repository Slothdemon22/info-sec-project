import { useEffect, useRef, useState } from "react";
import { Alert, useComputedColorScheme } from "@mantine/core";
import { loadTurnstile, type TurnstileApi } from "../lib/turnstile";

/**
 * The Cloudflare Turnstile box. It reports a token when the check is passed and null when the token
 * is no longer good (expired, or the check failed). Changing `resetKey` asks for a fresh check.
 */
export function BotCheck({ siteKey, onToken, resetKey }: { siteKey: string; onToken: (token: string | null) => void; resetKey: number }) {
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<TurnstileApi | null>(null);
  const widget = useRef<string | null>(null);
  const callback = useRef(onToken);
  callback.current = onToken;
  const [problem, setProblem] = useState<string | null>(null);
  const theme = useComputedColorScheme("light");

  useEffect(() => {
    let cancelled = false;
    loadTurnstile().then(
      (turnstile) => {
        if (cancelled || !box.current) return;
        api.current = turnstile;
        widget.current = turnstile.render(box.current, {
          sitekey: siteKey,
          theme,
          callback: (token) => callback.current(token),
          "expired-callback": () => callback.current(null),
          "error-callback": () => callback.current(null),
        });
      },
      () => !cancelled && setProblem("The bot check could not be loaded. Check your connection and reload the page."),
    );
    return () => {
      cancelled = true;
      if (widget.current && api.current) api.current.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey, theme]);

  useEffect(() => {
    if (resetKey > 0 && widget.current && api.current) api.current.reset(widget.current);
  }, [resetKey]);

  if (problem) return <Alert color="red" role="alert">{problem}</Alert>;
  return <div ref={box} aria-label="Bot check" style={{ minHeight: 65 }} />;
}
