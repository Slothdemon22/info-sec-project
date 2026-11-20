// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ArchitectureModelSchema } from "@policytwin/shared";
import { ApiRequestError } from "../src/api/client";
import type { ReviewInfo, VersionInfo } from "../src/api/types";
import { COMMENT_MAX, canDecide, canStartVersion, canSubmit, commentProblem } from "../src/lib/review";
import { ModelReview } from "../src/pages/ModelReview";
import { Reviews } from "../src/pages/Reviews";
import { EditorProvider } from "../src/pages/editorContext";
import { ModelContext } from "../src/pages/modelContext";
import { detail, renderWithApp } from "./utils";
import good from "../../../fixtures/good-architecture.json";

const analyst = { username: "analyst-user", role: "analyst" };
const admin = { username: "admin-user", role: "admin" };
const viewer = { username: "viewer-user", role: "viewer" };

describe("canSubmit", () => {
  const draft = { owner: "analyst-user", latestStatus: "draft" };
  it("allows the owner analyst to submit a saved draft", () => {
    expect(canSubmit(analyst, true, draft, false).allowed).toBe(true);
  });
  it("explains every refusal", () => {
    expect(canSubmit(null, true, draft, false).reason).toMatch(/Only analysts/);
    expect(canSubmit(viewer, false, draft, false).reason).toMatch(/Only analysts/);
    expect(canSubmit({ username: "other", role: "analyst" }, true, draft, false).reason).toBe("Only analyst-user can submit this model.");
    expect(canSubmit(analyst, true, draft, true).reason).toMatch(/Save your changes first/);
    expect(canSubmit(analyst, true, { ...draft, latestStatus: "submitted" }, false).reason).toMatch(/already waiting/);
    expect(canSubmit(analyst, true, { ...draft, latestStatus: "approved" }, false).reason).toMatch(/Start a new version/);
  });
});

describe("canStartVersion", () => {
  it("only after a decision, and only for the owner or an admin", () => {
    expect(canStartVersion(analyst, true, { owner: "analyst-user", latestStatus: "approved" }).allowed).toBe(true);
    expect(canStartVersion(admin, true, { owner: "analyst-user", latestStatus: "rejected" }).allowed).toBe(true);
    expect(canStartVersion(analyst, true, { owner: "analyst-user", latestStatus: "draft" }).reason).toMatch(/still a draft/);
    expect(canStartVersion(analyst, true, { owner: "analyst-user", latestStatus: "submitted" }).reason).toMatch(/waiting for review/);
    expect(canStartVersion({ username: "x", role: "analyst" }, true, { owner: "analyst-user", latestStatus: "approved" }).allowed).toBe(false);
    expect(canStartVersion(viewer, false, { owner: "viewer-user", latestStatus: "approved" }).allowed).toBe(false);
  });
});

describe("canDecide", () => {
  const r = (over: Partial<ReviewInfo> = {}): ReviewInfo => review(over);
  it("lets an administrator decide someone else's submission, once", () => {
    expect(canDecide(admin, true, r()).allowed).toBe(true);
    expect(canDecide(admin, true, r({ status: "approved" })).reason).toMatch(/already been decided/);
  });
  it("never lets a person decide their own submission", () => {
    expect(canDecide(admin, true, r({ submittedBy: "admin-user" })).reason).toMatch(/someone else has to decide/);
  });
  it("is closed to anyone without the permission", () => {
    expect(canDecide(analyst, false, r()).reason).toMatch(/Only administrators/);
    expect(canDecide(null, true, r()).allowed).toBe(false);
  });
});

describe("commentProblem", () => {
  it("requires a reason to reject but not to approve", () => {
    expect(commentProblem("reject", "  ")).toMatch(/Say why/);
    expect(commentProblem("reject", "Missing TLS")).toBeNull();
    expect(commentProblem("approve", "")).toBeNull();
    expect(commentProblem("approve", "x".repeat(COMMENT_MAX + 1))).toMatch(/at most/);
  });
});

function review(over: Partial<ReviewInfo> = {}): ReviewInfo {
  return { id: "rev-1", status: "submitted", modelId: "model-1", modelName: "Shop", version: 1, submittedBy: "analyst-user", submittedAt: "2026-11-20T10:00:00Z", decidedBy: null, decidedAt: null, comment: null, versionId: "v1", ...over };
}
const versionInfo = (over: Partial<VersionInfo> = {}): VersionInfo => ({ version: 1, status: "draft", createdBy: "analyst-user", createdAt: "2026-11-20T09:00:00Z", components: 3, flows: 2, analyses: 1, ...over });

function setupModel(options: { role?: "admin" | "analyst" | "viewer"; status?: string; owner?: string; api?: Record<string, unknown> } = {}) {
  const reload = vi.fn();
  const api = {
    versions: { list: vi.fn().mockResolvedValue({ versions: [versionInfo({ version: 1 }), versionInfo({ version: 2, status: "draft" })] }), create: vi.fn().mockResolvedValue(versionInfo({ version: 2 })) },
    reviews: { list: vi.fn().mockResolvedValue({ reviews: [review({ status: "rejected", decidedBy: "admin-user", comment: "Needs TLS" }), review({ modelId: "other", modelName: "Other" })] }), submit: vi.fn().mockResolvedValue(review()) },
    ...options.api,
  };
  const m = detail({ id: "model-1", owner: options.owner ?? "analyst-user", latestStatus: options.status ?? "draft", latestVersion: 1, body: ArchitectureModelSchema.parse(good) });
  renderWithApp(
    <ModelContext.Provider value={{ model: m, reload }}><EditorProvider><ModelReview /></EditorProvider></ModelContext.Provider>,
    { role: options.role, api },
  );
  return { api, reload };
}
const btn = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("Review tab", () => {
  it("shows the history and only this model's reviews", async () => {
    setupModel();
    expect(await screen.findByText("Needs TLS")).toBeTruthy();
    expect(screen.queryByText("Other")).toBeNull();
    expect(screen.getAllByRole("row").length).toBeGreaterThan(3);
  });

  it("submits only after the person confirms", async () => {
    const { api, reload } = setupModel();
    await waitFor(() => expect(btn("Submit for review").disabled).toBe(false));
    fireEvent.click(btn("Submit for review"));
    expect(screen.getByText(/will be locked while an administrator reviews it/)).toBeTruthy();
    expect(api.reviews.submit).not.toHaveBeenCalled();
    fireEvent.click(btn("Submit"));
    await waitFor(() => expect(api.reviews.submit).toHaveBeenCalledWith("model-1", 1));
    await waitFor(() => expect(reload).toHaveBeenCalled());
  });

  it("shows why the server refused, for example a missing analysis", async () => {
    const submit = vi.fn().mockRejectedValue(new ApiRequestError("CONFLICT", 409));
    setupModel({ api: { reviews: { list: vi.fn().mockResolvedValue({ reviews: [] }), submit } } });
    await waitFor(() => expect(btn("Submit for review").disabled).toBe(false));
    fireEvent.click(btn("Submit for review"));
    fireEvent.click(btn("Submit"));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
    expect(screen.getByText("Submit for review?")).toBeTruthy();
  });

  it("disables submitting for a viewer and says why", async () => {
    setupModel({ role: "viewer", owner: "viewer-user" });
    expect(await screen.findByText(/Only analysts can submit/)).toBeTruthy();
    expect(btn("Submit for review").disabled).toBe(true);
  });

  it("offers a new version once the latest one has been decided", async () => {
    const { api } = setupModel({ status: "rejected" });
    await waitFor(() => expect(btn("Start new version").disabled).toBe(false));
    expect(btn("Submit for review").disabled).toBe(true);
    fireEvent.click(btn("Start new version"));
    fireEvent.click(btn("Start version 2"));
    await waitFor(() => expect(api.versions.create).toHaveBeenCalledWith("model-1"));
  });

  it("will not start a new version while the draft is in progress", async () => {
    setupModel({ status: "draft" });
    await screen.findByText("Needs TLS");
    expect(btn("Start new version").disabled).toBe(true);
  });
});

function setupQueue(options: { role?: "admin" | "analyst" | "viewer"; reviews?: ReviewInfo[]; api?: Record<string, unknown> } = {}) {
  const reviews = {
    list: vi.fn().mockResolvedValue({ reviews: options.reviews ?? [review(), review({ id: "rev-2", modelName: "Mine", submittedBy: "admin-user" })] }),
    get: vi.fn().mockResolvedValue({ ...review(), analysis: { id: "a", createdAt: "", inputHash: "h", rulesetVersion: "1.1.0", summary: { threats: 4, issues: 0, conflicts: 0, maxScore: 20, bySeverity: { low: 1, medium: 1, high: 1, critical: 1 }, byCategory: {} } } }),
    decide: vi.fn().mockResolvedValue(review({ status: "approved" })),
    ...options.api,
  };
  renderWithApp(<Reviews />, { role: options.role ?? "admin", api: { reviews } });
  return { reviews };
}

describe("Review queue", () => {
  it("lets an administrator approve after confirming, with the analysis in view", async () => {
    const { reviews } = setupQueue();
    fireEvent.click(await screen.findByRole("button", { name: "Approve Shop version 1" }));
    expect(await screen.findByText(/Analysis: 4 threats/)).toBeTruthy();
    expect(reviews.decide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(reviews.decide).toHaveBeenCalledWith("rev-1", "approve", undefined));
  });

  it("requires a reason to reject and sends it", async () => {
    const { reviews } = setupQueue();
    fireEvent.click(await screen.findByRole("button", { name: "Reject Shop version 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    expect(await screen.findByText(/Say why you are rejecting/)).toBeTruthy();
    expect(reviews.decide).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "  Missing TLS  " } });
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(reviews.decide).toHaveBeenCalledWith("rev-1", "reject", "Missing TLS"));
  });

  it("does not offer a decision on the administrator's own submission", async () => {
    setupQueue();
    await screen.findByText("Mine");
    expect(screen.queryByRole("button", { name: "Approve Mine version 1" })).toBeNull();
    expect(screen.getByText("Your own submission")).toBeTruthy();
  });

  it("shows analysts and viewers the queue without decision buttons", async () => {
    setupQueue({ role: "analyst" });
    await screen.findByText("Shop");
    expect(screen.queryByRole("button", { name: /^Approve/ })).toBeNull();
    expect(screen.getAllByText(/Only administrators can decide/).length).toBeGreaterThan(0);
  });

  it("shows the server's answer when someone else decided first", async () => {
    setupQueue({ api: { decide: vi.fn().mockRejectedValue(new ApiRequestError("CONFLICT", 409)) } });
    fireEvent.click(await screen.findByRole("button", { name: "Approve Shop version 1" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
  });

  it("says when nothing is waiting", async () => {
    setupQueue({ reviews: [] });
    expect(await screen.findByText("Nothing is waiting for review")).toBeTruthy();
  });

  it("filters by status", async () => {
    const { reviews } = setupQueue();
    await screen.findByText("Shop");
    fireEvent.change(screen.getByLabelText("Show"), { target: { value: "approved" } });
    await waitFor(() => expect(reviews.list).toHaveBeenLastCalledWith({ status: "approved", limit: 100 }));
  });
});
