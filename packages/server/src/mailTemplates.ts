import type { MailMessage } from "./mail";

/**
 * Owner: account 1. The messages. They carry the least that is useful: the model's name, the version,
 * who did what and the reviewer's comment. They never carry a password, a token, the model's content
 * or an analysis. Everything that comes from a person is escaped in the HTML version.
 */

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** One line, no control characters, shortened. A name can never add a header line or break the subject. */
export const oneLine = (s: string, max = 120): string => {
  const flat = s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
};

const SHELL = (title: string, body: string, link: string | null) => `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="520" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:8px;border:1px solid #e5e7eb">
<tr><td style="padding:20px 24px;border-bottom:1px solid #e5e7eb;font-weight:bold;font-size:16px;color:#4c6ef5">PolicyTwin</td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 12px;font-size:18px">${escapeHtml(title)}</h1>${body}${
  link ? `<p style="margin:20px 0 0"><a href="${escapeHtml(link)}" style="background:#4c6ef5;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:6px;display:inline-block">Open PolicyTwin</a></p>` : ""
}</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280">You get this because email notifications are on for your account. You can turn them off in PolicyTwin, under your account menu.</td></tr>
</table></td></tr></table></body></html>`;

const p = (s: string) => `<p style="margin:0 0 10px;line-height:1.5">${s}</p>`;

export function reviewRequested(input: { model: string; version: number; by: string; link: string | null }): Omit<MailMessage, "to"> {
  const model = oneLine(input.model);
  const by = oneLine(input.by, 64);
  return {
    subject: `Review requested: ${model} (version ${input.version})`,
    text: `${by} submitted version ${input.version} of "${model}" for review.\n\nIt is waiting for a decision.${input.link ? `\n\nOpen the review queue: ${input.link}` : ""}\n`,
    html: SHELL("A version is waiting for review", p(`<b>${escapeHtml(by)}</b> submitted version ${input.version} of <b>${escapeHtml(model)}</b> for review.`) + p("It is waiting for a decision."), input.link),
  };
}

export function reviewDecided(input: { model: string; version: number; decision: "approved" | "rejected"; by: string; comment: string | null; link: string | null }): Omit<MailMessage, "to"> {
  const model = oneLine(input.model);
  const by = oneLine(input.by, 64);
  const comment = input.comment ? input.comment.replace(/\r\n?/g, "\n").trim().slice(0, 1000) : null;
  const word = input.decision === "approved" ? "approved" : "rejected";
  return {
    subject: `Version ${input.version} of ${model} was ${word}`,
    text: `${by} ${word} version ${input.version} of "${model}".${comment ? `\n\nComment:\n${comment}` : ""}${input.link ? `\n\nOpen PolicyTwin: ${input.link}` : ""}\n`,
    html: SHELL(`Your version was ${word}`, p(`<b>${escapeHtml(by)}</b> ${word} version ${input.version} of <b>${escapeHtml(model)}</b>.`) +
      (comment ? p("Comment:") + `<blockquote style="margin:0 0 10px;padding:8px 12px;border-left:3px solid #d1d5db;color:#374151;white-space:pre-wrap">${escapeHtml(comment)}</blockquote>` : ""), input.link),
  };
}

export function testMessage(input: { username: string; link: string | null }): Omit<MailMessage, "to"> {
  const user = oneLine(input.username, 64);
  return {
    subject: "PolicyTwin test email",
    text: `This is a test from PolicyTwin for ${user}. If you can read it, email notifications will reach you.${input.link ? `\n\n${input.link}` : ""}\n`,
    html: SHELL("Test email", p(`This is a test from PolicyTwin for <b>${escapeHtml(user)}</b>.`) + p("If you can read it, email notifications will reach you."), input.link),
  };
}
