import type { Request } from "express";
import { appendAudit } from "./audit";
import type { AuthDeps } from "./auth";
import { requestIdOf } from "./auth";
import { accountApproved, accountOpened, reviewDecided, reviewRequested, signupRequested } from "./mailTemplates";
import type { MailMessage } from "./mail";
import { activeAdminRecipients, recipientsByIds, type Recipient } from "./users";

/**
 * Owner: account 1. Who is told about what. Each person gets their own message, so nobody sees
 * anybody else's address. Sending happens in the background: a slow or failing mail service never
 * delays or breaks the review. What happened is recorded in the audit log as counts only, never as
 * addresses.
 */

const MAX_RECIPIENTS = 20;

async function deliver(deps: AuthDeps, event: string, req: Request, recipients: Recipient[], build: (to: Recipient) => Omit<MailMessage, "to">): Promise<void> {
  const mailer = deps.mailer;
  if (!mailer || recipients.length === 0) return;
  const chosen = recipients.slice(0, MAX_RECIPIENTS);
  const results = await Promise.allSettled(chosen.map((r) => mailer.send({ ...build(r), to: r.email })));
  const failed = results.filter((r) => r.status === "rejected").length;
  await appendAudit(deps.db, {
    actorId: null,
    action: "admin_action",
    target: "mail",
    outcome: failed === 0 ? "success" : "failure",
    details: { event, recipients: chosen.length, delivered: chosen.length - failed, failed, requestId: requestIdOf(req) ?? null },
  });
}

const link = (deps: AuthDeps, path: string): string | null => (deps.mailer?.publicUrl ? `${deps.mailer.publicUrl}${path}` : null);

/** A version was submitted: tell the active administrators (except the person who submitted it). */
export function notifyReviewRequested(deps: AuthDeps, req: Request, input: { modelName: string; version: number; submitterId: string; submitterName: string }): void {
  deps.mailer?.later(async () => {
    const admins = (await activeAdminRecipients(deps.db)).filter((a) => a.id !== input.submitterId);
    await deliver(deps, "review_requested", req, admins, () =>
      reviewRequested({ model: input.modelName, version: input.version, by: input.submitterName, link: link(deps, "/reviews") }));
  });
}

/** A review was decided: tell the person who submitted it and the model's owner (except the person who decided). */
export function notifyReviewDecided(deps: AuthDeps, req: Request, input: {
  modelId: string; modelName: string; version: number; decision: "approved" | "rejected"; deciderId: string; deciderName: string;
  comment: string | null; submitterId: string; ownerId: string;
}): void {
  deps.mailer?.later(async () => {
    const ids = [...new Set([input.submitterId, input.ownerId])].filter((id) => id !== input.deciderId);
    await deliver(deps, `review_${input.decision}`, req, await recipientsByIds(deps.db, ids), () =>
      reviewDecided({ model: input.modelName, version: input.version, decision: input.decision, by: input.deciderName, comment: input.comment, link: link(deps, `/models/${input.modelId}/review`) }));
  });
}


/** Someone asked for an account: tell the active administrators. */
export function notifySignupRequested(deps: AuthDeps, req: Request, input: { username: string }): void {
  deps.mailer?.later(async () => {
    await deliver(deps, "signup_requested", req, await activeAdminRecipients(deps.db), () =>
      signupRequested({ username: input.username, link: link(deps, "/admin") }));
  });
}

/** Someone opened an account with the access code: welcome them, so they know the address works and what they can do. */
export function notifyAccountOpened(deps: AuthDeps, req: Request, input: { userId: string; username: string; role: string }): void {
  deps.mailer?.later(async () => {
    await deliver(deps, "account_opened", req, await recipientsByIds(deps.db, [input.userId]), () =>
      accountOpened({ username: input.username, role: input.role, link: link(deps, "/") }));
  });
}

/** An administrator approved an account: tell the person, if they gave an address. */
export function notifyAccountApproved(deps: AuthDeps, req: Request, input: { userId: string; username: string; role: string }): void {
  deps.mailer?.later(async () => {
    await deliver(deps, "account_approved", req, await recipientsByIds(deps.db, [input.userId]), () =>
      accountApproved({ username: input.username, role: input.role, link: link(deps, "/login") }));
  });
}
