import { z } from "zod";

/**
 * Owner: account 1. Email through Resend (https://resend.com). It is optional: without RESEND_API_KEY
 * and MAIL_FROM nothing is sent and nothing else changes. Sending never blocks or fails a request:
 * a message is handed to `later`, which runs it in the background and keeps the failure to itself.
 */

export const RESEND_URL = "https://api.resend.com/emails";

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type Sender = (message: MailMessage) => Promise<void>;

export interface MailConfig {
  apiKey: string;
  /** "Name <address@domain>" or just an address. The domain must be verified in Resend. */
  from: string;
  /** The public address of the site, used for links in messages (for example https://example.com). Optional. */
  publicUrl: string | null;
  /** Replaceable so tests never call Resend. */
  send?: Sender;
}

export const EmailSchema = z.string().trim().toLowerCase().max(254).email();

const FROM = /^(?:[^<>\r\n"]{1,80} <[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/;
const KEY = /^re_[A-Za-z0-9_]{10,100}$/;

/** Reads RESEND_API_KEY, MAIL_FROM and PUBLIC_URL. Null (off) when neither key setting is present; an error for half or odd settings. */
export function mailFromEnv(env: Record<string, string | undefined> = process.env): MailConfig | null {
  const apiKey = env.RESEND_API_KEY?.trim() ?? "";
  const from = env.MAIL_FROM?.trim() ?? "";
  if (!apiKey && !from) return null;
  if (!KEY.test(apiKey)) throw new Error("RESEND_API_KEY must be set to a Resend key (it starts with re_).");
  if (!FROM.test(from)) throw new Error('MAIL_FROM must be an address, or "Name <address>", on a domain verified in Resend.');
  const raw = env.PUBLIC_URL?.trim() ?? "";
  let publicUrl: string | null = null;
  if (raw) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new Error("PUBLIC_URL must be a web address such as https://example.com.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("PUBLIC_URL must start with https:// or http://.");
    publicUrl = url.origin;
  }
  return { apiKey, from, publicUrl };
}

/** Sends one message through Resend. Throws if Resend refuses or cannot be reached. Times out after 8 seconds. */
export function resendSender(config: Pick<MailConfig, "apiKey" | "from">, fetchImpl: typeof fetch = fetch): Sender {
  return async (m) => {
    const res = await fetchImpl(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: config.from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Resend answered ${res.status}`);
  };
}

export interface Mailer {
  readonly publicUrl: string | null;
  send: Sender;
  /** Runs `task` in the background. Its failure is returned to `onError`, never thrown. */
  later(task: () => Promise<void>): void;
  /** Resolves when everything handed to `later` has finished. For tests and for a clean shutdown. */
  idle(): Promise<void>;
}

export function createMailer(config: MailConfig): Mailer {
  const send = config.send ?? resendSender(config);
  const pending = new Set<Promise<void>>();
  return {
    publicUrl: config.publicUrl,
    send,
    later(task) {
      const p: Promise<void> = task().catch(() => undefined).finally(() => void pending.delete(p));
      pending.add(p);
    },
    async idle() {
      while (pending.size > 0) await Promise.all([...pending]);
    },
  };
}
