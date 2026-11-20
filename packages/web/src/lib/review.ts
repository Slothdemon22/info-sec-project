import type { ReviewInfo } from "../api/types";

/**
 * Who may do what in the review workflow, so the screen can show a button only when it will work
 * and say why when it will not. The server decides again on every request.
 */

export interface Person { username: string; role: string }
export interface Verdict { allowed: boolean; reason: string }
const yes: Verdict = { allowed: true, reason: "" };
const no = (reason: string): Verdict => ({ allowed: false, reason });

export function canSubmit(user: Person | null, hasSubmit: boolean, model: { owner: string; latestStatus: string }, dirty: boolean): Verdict {
  if (!user || !hasSubmit) return no("Only analysts can submit a version for review.");
  if (user.role !== "admin" && user.username !== model.owner) return no(`Only ${model.owner} can submit this model.`);
  if (model.latestStatus === "submitted") return no("This version is already waiting for review.");
  if (model.latestStatus !== "draft") return no("This version has already been reviewed. Start a new version to submit again.");
  if (dirty) return no("Save your changes first. A review covers the saved version.");
  return yes;
}

export function canStartVersion(user: Person | null, hasWrite: boolean, model: { owner: string; latestStatus: string }): Verdict {
  if (!user || !hasWrite) return no("Your role cannot change models.");
  if (user.role !== "admin" && user.username !== model.owner) return no(`Only ${model.owner} or an administrator can start a new version.`);
  if (model.latestStatus === "draft") return no("The latest version is still a draft. Keep working on it.");
  if (model.latestStatus === "submitted") return no("The latest version is waiting for review.");
  return yes;
}

export function canDecide(user: Person | null, hasDecide: boolean, review: Pick<ReviewInfo, "status" | "submittedBy">): Verdict {
  if (!user || !hasDecide) return no("Only administrators can decide a review.");
  if (review.status !== "submitted") return no("This review has already been decided.");
  if (review.submittedBy === user.username) return no("You submitted this version, so someone else has to decide it.");
  return yes;
}

export const COMMENT_MAX = 2000;

/** The message to show under the comment box, or null when the decision can go ahead. */
export function commentProblem(decision: "approve" | "reject", comment: string): string | null {
  const text = comment.trim();
  if (decision === "reject" && text === "") return "Say why you are rejecting, so the author knows what to fix.";
  if (text.length > COMMENT_MAX) return `Use at most ${COMMENT_MAX} characters.`;
  return null;
}
