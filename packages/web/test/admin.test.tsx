// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ApiRequestError } from "../src/api/client";
import type { AuditEventView, ConfigResponse, PublicUser } from "../src/api/types";
import { RULE_LIST, actionLabel, detailsText, newUserProblems, parseThresholdForm, sameSet, sameThresholds, toForm } from "../src/lib/admin";
import { Admin } from "../src/pages/Admin";
import { renderWithApp } from "./utils";

describe("admin helpers", () => {
  it("shortens and flattens audit details without printing objects", () => {
    expect(detailsText({ a: 1, b: "x", c: { deep: 1 } })).toBe("a: 1, b: x, c: [object]");
    expect(detailsText({ long: "y".repeat(300) }, 20)).toHaveLength(20);
    expect(actionLabel("config_change")).toBe("Config change");
  });
  it("checks thresholds the way the server does", () => {
    expect(parseThresholdForm(toForm({ medium: 5, high: 10, critical: 20 }))).toEqual({ ok: true, thresholds: { medium: 5, high: 10, critical: 20 } });
    expect(parseThresholdForm({ medium: "10", high: "10", critical: "20" })).toMatchObject({ ok: false });
    expect(parseThresholdForm({ medium: "0", high: "10", critical: "26" })).toMatchObject({ ok: false });
    expect(parseThresholdForm({ medium: "", high: "x", critical: "2.5" })).toMatchObject({ ok: false });
    expect(sameThresholds({ medium: 1, high: 2, critical: 3 }, { medium: 1, high: 2, critical: 3 })).toBe(true);
    expect(sameSet(["a", "b"], ["b", "a"])).toBe(true);
    expect(sameSet(["a"], ["a", "b"])).toBe(false);
    expect(RULE_LIST.length).toBeGreaterThan(10);
  });
  it("checks a new user's name and password", () => {
    expect(newUserProblems("kim_lee", "a long unusual passphrase 42")).toEqual({});
    expect(newUserProblems("x", "short").username).toMatch(/3 to 40/);
    expect(newUserProblems("kim_lee", "short").password).toMatch(/at least 12/);
    expect(newUserProblems("kim_lee", "kim_lee-is-my-name").password).toMatch(/username/);
  });
});

const ev = (id: number, over: Partial<AuditEventView> = {}): AuditEventView => ({ id, timestamp: "2026-11-21T10:00:00Z", actor: "admin-user", action: "login", target: null, outcome: "success", details: {}, hash: "h", ...over });
const user = (name: string, over: Partial<PublicUser> = {}): PublicUser => ({ id: `id-${name}`, username: name, role: "analyst", disabled: false, createdAt: "2026-11-01T10:00:00Z", ...over });
const config = (over: Partial<ConfigResponse> = {}): ConfigResponse => ({ thresholds: { medium: 5, high: 10, critical: 20 }, disabledRules: [], updated: { thresholds: null, disabledRules: null }, ...over });

function setup(api: Record<string, unknown> = {}) {
  const apis = {
    audit: { list: vi.fn().mockResolvedValue({ events: [ev(2, { action: "decision", outcome: "denied" }), ev(1)], nextBefore: null }), verify: vi.fn().mockResolvedValue({ intact: true, brokenAt: null, events: 2, checkedAt: "2026-11-21T11:00:00Z" }) },
    config: { get: vi.fn().mockResolvedValue(config()), setThresholds: vi.fn().mockResolvedValue({ ...config(), changed: true }), setDisabledRules: vi.fn().mockResolvedValue({ ...config(), changed: true }) },
    users: { list: vi.fn().mockResolvedValue({ users: [user("admin-user", { role: "admin" }), user("kim")] }), create: vi.fn().mockResolvedValue(user("new")), update: vi.fn().mockResolvedValue(user("kim")), resetPassword: vi.fn().mockResolvedValue({ status: "ok" }) },
    ...api,
  };
  renderWithApp(<Admin />, { role: "admin", api: apis });
  return apis as typeof apis;
}
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));

describe("Audit log", () => {
  it("lists events and filters by outcome through the server", async () => {
    const a = setup();
    expect(await screen.findByText("Decision")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Outcome"), { target: { value: "denied" } });
    await waitFor(() => expect(a.audit.list).toHaveBeenLastCalledWith(expect.objectContaining({ outcome: "denied" })));
  });
  it("reports an intact log", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Verify the log" }));
    expect(await screen.findByText("The log is intact")).toBeTruthy();
    expect(screen.getByText(/2 events checked/)).toBeTruthy();
  });
  it("reports where a broken chain starts", async () => {
    setup({ audit: { list: vi.fn().mockResolvedValue({ events: [], nextBefore: null }), verify: vi.fn().mockResolvedValue({ intact: false, brokenAt: 7, events: 20, checkedAt: "2026-11-21T11:00:00Z" }) } });
    fireEvent.click(await screen.findByRole("button", { name: "Verify the log" }));
    expect(await screen.findByText("The log has been tampered with")).toBeTruthy();
    expect(screen.getByText(/breaks at event 7/)).toBeTruthy();
  });
  it("loads older events with the cursor", async () => {
    const list = vi.fn().mockResolvedValueOnce({ events: [ev(2)], nextBefore: 2 }).mockResolvedValue({ events: [ev(1, { action: "logout" })], nextBefore: null });
    setup({ audit: { list, verify: vi.fn() } });
    fireEvent.click(await screen.findByRole("button", { name: "Load older events" }));
    expect(await screen.findByText("Logout")).toBeTruthy();
    expect(list).toHaveBeenLastCalledWith(expect.objectContaining({ before: 2 }));
  });
  it("shows an error when the log cannot be read", async () => {
    setup({ audit: { list: vi.fn().mockRejectedValue(new ApiRequestError("FORBIDDEN", 403)), verify: vi.fn() } });
    expect((await screen.findAllByRole("alert"))[0]!.textContent).toMatch(/.+/);
  });
});

describe("Risk settings", () => {
  it("saves valid thresholds", async () => {
    const a = setup();
    await screen.findByText("Verify the log", { exact: false });
    tab("Risk settings");
    const high = await screen.findByLabelText("High from");
    fireEvent.change(high, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save thresholds" }));
    await waitFor(() => expect(a.config.setThresholds).toHaveBeenCalledWith({ medium: 5, high: 12, critical: 20 }));
  });
  it("explains invalid thresholds and will not send them", async () => {
    const a = setup();
    tab("Risk settings");
    fireEvent.change(await screen.findByLabelText("High from"), { target: { value: "4" } });
    expect(screen.getByText(/medium < high < critical/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save thresholds" }) as HTMLButtonElement).disabled).toBe(true);
    expect(a.config.setThresholds).not.toHaveBeenCalled();
  });
  it("turns a rule off and saves the list", async () => {
    const a = setup();
    tab("Risk settings");
    fireEvent.click(await screen.findByLabelText(`Rule ${RULE_LIST[0]!.id} is on`));
    fireEvent.click(screen.getByRole("button", { name: "Save rules" }));
    await waitFor(() => expect(a.config.setDisabledRules).toHaveBeenCalledWith([RULE_LIST[0]!.id]));
  });
});

describe("Users", () => {
  it("lists users and stops people changing themselves", async () => {
    setup();
    tab("Users");
    expect(await screen.findByText("kim")).toBeTruthy();
    expect((screen.getByLabelText("Role of admin-user") as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Disable admin-user" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("asks before changing a role", async () => {
    const a = setup();
    tab("Users");
    fireEvent.change(await screen.findByLabelText("Role of kim"), { target: { value: "viewer" } });
    expect(screen.getByText("Change kim from analyst to viewer?")).toBeTruthy();
    expect(a.users.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(a.users.update).toHaveBeenCalledWith("id-kim", { role: "viewer" }));
  });
  it("disables a user after confirming and shows a refusal", async () => {
    const update = vi.fn().mockRejectedValue(new ApiRequestError("CONFLICT", 409));
    setup({ users: { list: vi.fn().mockResolvedValue({ users: [user("admin-user", { role: "admin" }), user("kim")] }), update, create: vi.fn(), resetPassword: vi.fn() } });
    tab("Users");
    fireEvent.click(await screen.findByRole("button", { name: "Disable kim" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
    expect(update).toHaveBeenCalledWith("id-kim", { disabled: true });
  });
  it("creates a user only with a good name and password", async () => {
    const a = setup();
    tab("Users");
    fireEvent.click(await screen.findByRole("button", { name: "Add user" }));
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "ab" } });
    fireEvent.change(screen.getByLabelText(/Temporary password/), { target: { value: "short" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add user" }).at(-1)!);
    expect(await screen.findByText(/3 to 40/)).toBeTruthy();
    expect(a.users.create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "new_user" } });
    fireEvent.change(screen.getByLabelText(/Temporary password/), { target: { value: "a long unusual passphrase 42" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add user" }).at(-1)!);
    await waitFor(() => expect(a.users.create).toHaveBeenCalledWith("new_user", "a long unusual passphrase 42", "analyst"));
  });
  it("resets a password with the same strength rules", async () => {
    const a = setup();
    tab("Users");
    fireEvent.click(await screen.findByRole("button", { name: "Reset password of kim" }));
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "kim-is-the-password" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    expect(await screen.findByText(/Do not include your username/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("New password"), { target: { value: "a long unusual passphrase 42" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset password" }));
    await waitFor(() => expect(a.users.resetPassword).toHaveBeenCalledWith("id-kim", "a long unusual passphrase 42"));
  });
});
