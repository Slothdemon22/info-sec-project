import type { MailMessage } from "./mail";

/**
 * Owner: account 1. The messages. They carry the least that is useful: the model's name, the version,
 * who did what and the reviewer's comment. They never carry a password, a token, the model's content
 * or an analysis. Everything that comes from a person is escaped in the HTML version.
 *
 * The HTML is built the way email programs need it: tables, inline styles, no scripts, no external
 * images, so it looks the same in Gmail, Outlook and phone apps, and nothing can be loaded behind the
 * reader's back. A plain-text version always goes with it.
 */

export const escapeHtml = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** One line, no control characters, shortened. A name can never add a header line or break the subject. */
export const oneLine = (s: string, max = 120): string => {
  const flat = s.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3)}...` : flat;
};

type Tone = "info" | "good" | "bad" | "wait";

const TONES: Record<Tone, { bg: string; fg: string; dot: string }> = {
  info: { bg: "#e8eefe", fg: "#2f4bd6", dot: "#4c6ef5" },
  good: { bg: "#e3f6ec", fg: "#13774a", dot: "#1fa564" },
  bad: { bg: "#fdeaea", fg: "#b3261e", dot: "#e5484d" },
  wait: { bg: "#fff3dc", fg: "#9a5b00", dot: "#f59f00" },
};

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

interface Layout {
  /** The grey preview line some mail programs show next to the subject. */
  preheader: string;
  pill: { text: string; tone: Tone };
  title: string;
  /** Trusted markup built from escaped pieces. */
  intro: string;
  facts?: Array<[string, string]>;
  quote?: { label: string; text: string } | null;
  cta?: { label: string; url: string } | null;
  footnote?: string;
  /** The site's address, for the footer link. */
  home: string | null;
}

const p = (s: string) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#374151">${s}</p>`;

function layout(l: Layout): string {
  const tone = TONES[l.pill.tone];
  const facts = l.facts && l.facts.length > 0
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;border:1px solid #e5e7eb;border-radius:10px;border-collapse:separate;overflow:hidden">${l.facts
        .map(([k, v], i) => `<tr><td style="padding:10px 14px;width:36%;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#6b7280;background:#f9fafb;${i > 0 ? "border-top:1px solid #e5e7eb;" : ""}">${escapeHtml(k)}</td><td style="padding:10px 14px;font-size:14px;font-weight:600;color:#111827;${i > 0 ? "border-top:1px solid #e5e7eb;" : ""}">${escapeHtml(v)}</td></tr>`)
        .join("")}</table>`
    : "";
  const quote = l.quote
    ? `<p style="margin:0 0 6px;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#6b7280">${escapeHtml(l.quote.label)}</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="border-left:4px solid ${tone.dot};background:#f9fafb;padding:12px 16px;border-radius:0 8px 8px 0;font-size:14px;line-height:1.6;color:#1f2937;white-space:pre-wrap">${escapeHtml(l.quote.text)}</td></tr></table>`
    : "";
  const cta = l.cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 4px"><tr><td style="border-radius:8px;background:#4c6ef5"><a href="${escapeHtml(l.cta.url)}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;border:1px solid #3b5bdb">${escapeHtml(l.cta.label)}</a></td></tr></table>`
    : "";
  const home = l.home ? `<a href="${escapeHtml(l.home)}" style="color:#4c6ef5;text-decoration:none">${escapeHtml(l.home.replace(/^https?:\/\//, ""))}</a>` : "PolicyTwin";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(l.title)}</title></head>
<body style="margin:0;padding:0;background:#eef1f7;font-family:${FONT}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px;line-height:1px">${escapeHtml(l.preheader)}&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef1f7"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:16px;border:1px solid #dfe3ec;border-collapse:separate;overflow:hidden">
<tr><td style="background:#3b5bdb;background-image:linear-gradient(135deg,#4c6ef5 0%,#364fc7 100%);padding:26px 32px">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="width:40px;height:40px;background:#ffffff;border-radius:10px;text-align:center;vertical-align:middle;font-size:15px;font-weight:800;letter-spacing:-.02em;color:#364fc7">PT</td>
<td style="padding-left:12px"><div style="font-size:19px;font-weight:700;color:#ffffff;letter-spacing:-.01em">PolicyTwin</div><div style="font-size:12px;color:#c5d0fa;margin-top:2px">Security architecture threat modeler</div></td>
</tr></table></td></tr>
<tr><td style="padding:32px 32px 14px">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px"><tr><td style="background:${tone.bg};color:${tone.fg};border-radius:999px;padding:5px 13px 5px 11px;font-size:12px;font-weight:700;letter-spacing:.03em;text-transform:uppercase"><span style="color:${tone.dot}">&#9679;</span>&nbsp;${escapeHtml(l.pill.text)}</td></tr></table>
<h1 style="margin:0 0 14px;font-size:24px;line-height:1.25;letter-spacing:-.02em;color:#111827">${escapeHtml(l.title)}</h1>
${l.intro}${facts}${quote}${cta}
${l.footnote ? `<p style="margin:16px 0 0;font-size:13px;line-height:1.5;color:#6b7280">${l.footnote}</p>` : ""}
</td></tr>
<tr><td style="padding:18px 32px 26px;border-top:1px solid #eef0f5">
<p style="margin:0 0 4px;font-size:12px;line-height:1.6;color:#6b7280">You get this because email notifications are on for your account. You can turn them off in PolicyTwin, under your account menu.</p>
<p style="margin:0;font-size:12px;color:#9ca3af">Sent by ${home}. This message never contains your credentials or your models.</p>
</td></tr>
</table></td></tr></table></body></html>`;
}

const text = (lines: Array<string | null>, link: string | null, cta: string): string =>
  `${lines.filter((x): x is string => x !== null).join("\n")}${link ? `\n\n${cta}: ${link}` : ""}\n\n--\nPolicyTwin. You get this because email notifications are on for your account.\n`;

const b = (s: string) => `<strong style="color:#111827">${escapeHtml(s)}</strong>`;

export function reviewRequested(input: { model: string; version: number; by: string; link: string | null }): Omit<MailMessage, "to"> {
  const model = oneLine(input.model);
  const by = oneLine(input.by, 64);
  return {
    subject: `Review requested: ${model} (version ${input.version})`,
    text: text([`${by} submitted version ${input.version} of "${model}" for review.`, "", "It is waiting for a decision."], input.link, "Open the review queue"),
    html: layout({
      preheader: `${by} submitted ${model} for review.`,
      pill: { text: "Review requested", tone: "wait" },
      title: "A version is waiting for your review",
      intro: p(`${b(by)} submitted a version for review. It stays locked until someone decides.`),
      facts: [["Model", model], ["Version", String(input.version)], ["Submitted by", by]],
      cta: input.link ? { label: "Open the review queue", url: input.link } : null,
      footnote: "You can approve or reject it. Whoever submitted it cannot decide it.",
      home: input.link ? new URL(input.link).origin : null,
    }),
  };
}

export function reviewDecided(input: { model: string; version: number; decision: "approved" | "rejected"; by: string; comment: string | null; link: string | null }): Omit<MailMessage, "to"> {
  const model = oneLine(input.model);
  const by = oneLine(input.by, 64);
  const comment = input.comment ? input.comment.replace(/\r\n?/g, "\n").trim().slice(0, 1000) : null;
  const word = input.decision === "approved" ? "approved" : "rejected";
  const good = input.decision === "approved";
  return {
    subject: `Version ${input.version} of ${model} was ${word}`,
    text: text([`${by} ${word} version ${input.version} of "${model}".`, comment ? `\nComment:\n${comment}` : null], input.link, "Open the review"),
    html: layout({
      preheader: `${by} ${word} version ${input.version} of ${model}.`,
      pill: { text: good ? "Approved" : "Rejected", tone: good ? "good" : "bad" },
      title: good ? "Your version was approved" : "Your version was rejected",
      intro: p(`${b(by)} ${word} your version.${good ? " It is now locked as the approved version." : " You can start a new version, fix what was raised and submit again."}`),
      facts: [["Model", model], ["Version", String(input.version)], [good ? "Approved by" : "Rejected by", by]],
      quote: comment ? { label: "Reviewer's comment", text: comment } : null,
      cta: input.link ? { label: "Open the review", url: input.link } : null,
      home: input.link ? new URL(input.link).origin : null,
    }),
  };
}

export function signupRequested(input: { username: string; link: string | null }): Omit<MailMessage, "to"> {
  const user = oneLine(input.username, 64);
  return {
    subject: `New account request: ${user}`,
    text: text([`${user} asked for an account.`, "", "The account stays closed until an administrator approves it."], input.link, "Review account requests"),
    html: layout({
      preheader: `${user} asked for an account.`,
      pill: { text: "Account request", tone: "wait" },
      title: "Someone asked for an account",
      intro: p(`${b(user)} asked for an account. It stays closed until an administrator approves it, and it starts with read-only access.`),
      facts: [["Username", user], ["Starts as", "viewer"]],
      cta: input.link ? { label: "Review account requests", url: input.link } : null,
      footnote: "If you do not know this person, leave the account closed or disable it.",
      home: input.link ? new URL(input.link).origin : null,
    }),
  };
}

export function accountApproved(input: { username: string; role: string; link: string | null }): Omit<MailMessage, "to"> {
  const user = oneLine(input.username, 64);
  const role = oneLine(input.role, 20);
  return {
    subject: "Your PolicyTwin account is ready",
    text: text([`Your account ${user} was approved. You can sign in now.`, `Role: ${role}.`], input.link, "Sign in"),
    html: layout({
      preheader: "Your account was approved. You can sign in now.",
      pill: { text: "Approved", tone: "good" },
      title: "Your account is ready",
      intro: p(`An administrator approved your account ${b(user)}. You can sign in now.`),
      facts: [["Username", user], ["Role", role]],
      cta: input.link ? { label: "Sign in", url: input.link } : null,
      home: input.link ? new URL(input.link).origin : null,
    }),
  };
}

export function accountOpened(input: { username: string; role: string; link: string | null }): Omit<MailMessage, "to"> {
  const user = oneLine(input.username, 64);
  const role = oneLine(input.role, 20);
  return {
    subject: "Welcome to PolicyTwin",
    text: text([`Your account ${user} is open, and you are signed in.`, `Role: ${role}.`, "", "If you did not create this account, tell an administrator."], input.link, "Open PolicyTwin"),
    html: layout({
      preheader: "Your account is open. You can start modelling now.",
      pill: { text: "Account open", tone: "good" },
      title: "Welcome to PolicyTwin",
      intro: p(`You created the account ${b(user)} with an access code, and it is ready to use. If you did not create it, tell an administrator.`),
      facts: [["Username", user], ["Role", role]],
      cta: input.link ? { label: "Open PolicyTwin", url: input.link } : null,
      home: input.link ? new URL(input.link).origin : null,
    }),
  };
}

export function testMessage(input: { username: string; link: string | null }): Omit<MailMessage, "to"> {
  const user = oneLine(input.username, 64);
  return {
    subject: "PolicyTwin test email",
    text: text([`This is a test from PolicyTwin for ${user}.`, "", "If you can read it, email notifications will reach you."], input.link, "Open PolicyTwin"),
    html: layout({
      preheader: "If you can read this, notifications will reach you.",
      pill: { text: "Test", tone: "info" },
      title: "Email notifications are working",
      intro: p(`This is a test message from PolicyTwin for ${b(user)}. If you can read it, notifications about reviews will reach you.`),
      cta: input.link ? { label: "Open PolicyTwin", url: input.link } : null,
      home: input.link ? new URL(input.link).origin : null,
    }),
  };
}
