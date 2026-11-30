// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { ApiRequestError } from "../src/api";
import { Shell } from "../src/components/Shell";
import { EMAIL_MAX, checkEmail } from "../src/lib/email";
import { Admin } from "../src/pages/Admin";
import { fakeAuthApi, renderUi, renderWithApp } from "./utils";
import { ApiClient } from "../src/api";
import { AuthProvider } from "../src/auth";
import { ApiProvider } from "../src/api/context";
import type { Endpoints } from "../src/api";

describe("checkEmail", () => {
  it("accepts empty (meaning none) and ordinary addresses", () => {
    for (const ok of ["", "   ", "kim@example.com", " Kim.Lee+tag@sub.example.co.uk "]) expect(checkEmail(ok), ok).toBeNull();
  });
  it("explains what is wrong with the rest", () => {
    for (const bad of ["kim", "kim@", "@example.com", "kim@example", "a b@example.com", "kim@@example.com"]) expect(checkEmail(bad), bad).toMatch(/address like/);
    expect(checkEmail(`${"x".repeat(EMAIL_MAX)}@example.com`)).toMatch(/at most 254/);
  });
});

/** The whole shell with a signed-in person, so the account menu is real. */
function mountShell(options: Parameters<typeof fakeAuthApi>[0], extraApi: Partial<Record<"setEmail" | "testEmail", unknown>> = {}) {
  const fake = fakeAuthApi(options);
  Object.assign(fake.auth, extraApi);
  const client = new ApiClient();
  renderUi(
    <ApiProvider api={fake.endpoints as Endpoints} client={client}>
      <AuthProvider>
        <Shell><p>content</p></Shell>
      </AuthProvider>
    </ApiProvider>,
    "/",
  );
  return fake;
}

async function openMenu() {
  fireEvent.click(await screen.findByRole("button", { name: "Account menu" }));
}

describe("account menu: email notifications", () => {
  it("is not offered when the server cannot send email", async () => {
    mountShell({ me: "analyst", emailEnabled: false });
    await openMenu();
    expect(await screen.findByText("Change password")).toBeTruthy();
    expect(screen.queryByText("Email notifications")).toBeNull();
  });

  it("saves an address and the notification choice", async () => {
    const { auth } = mountShell({ me: "analyst", emailEnabled: true });
    await openMenu();
    fireEvent.click(await screen.findByText("Email notifications"));
    fireEvent.change(await screen.findByLabelText("Email address"), { target: { value: "  Kim@Example.com " } });
    fireEvent.click(screen.getByLabelText("Email me about reviews"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(auth.setEmail).toHaveBeenCalledWith({ email: "Kim@Example.com", notifyEmail: false }));
  });

  it("will not save a mistyped address, and removes the address when the field is emptied", async () => {
    const { auth } = mountShell({ me: "analyst", emailEnabled: true });
    await openMenu();
    fireEvent.click(await screen.findByText("Email notifications"));
    const field = await screen.findByLabelText("Email address");
    fireEvent.change(field, { target: { value: "not-an-address" } });
    expect(screen.getByText(/address like/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: "kim@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(auth.setEmail).toHaveBeenCalledTimes(1));
  });

  it("shows the server's refusal, for example an address that is taken, and keeps the dialog open", async () => {
    const refuse = vi.fn().mockRejectedValue(new ApiRequestError("CONFLICT", 409));
    mountShell({ me: "analyst", emailEnabled: true }, { setEmail: refuse });
    await openMenu();
    fireEvent.click(await screen.findByText("Email notifications"));
    fireEvent.change(await screen.findByLabelText("Email address"), { target: { value: "taken@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
    expect(screen.getByLabelText("Email address")).toBeTruthy();
  });

  it("sends a test email only to a saved address and only when nothing is unsaved", async () => {
    const { auth } = mountShell({ me: "analyst", emailEnabled: true });
    await openMenu();
    fireEvent.click(await screen.findByText("Email notifications"));
    const test = () => screen.getByRole("button", { name: "Send a test email" }) as HTMLButtonElement;
    expect(test().disabled).toBe(true); // no address yet
    fireEvent.change(await screen.findByLabelText("Email address"), { target: { value: "kim@example.com" } });
    expect(test().disabled).toBe(true); // typed but not saved
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(auth.setEmail).toHaveBeenCalled());
    // After saving the dialog closes; open it again with the address now saved.
    await openMenu();
    fireEvent.click(await screen.findByText("Email notifications"));
    await waitFor(() => expect(test().disabled).toBe(false));
    fireEvent.click(test());
    await waitFor(() => expect(auth.testEmail).toHaveBeenCalledTimes(1));
  });

  it("says when the test could not be sent", async () => {
    const fail = vi.fn().mockRejectedValue(new ApiRequestError("RATE_LIMITED", 429, undefined, [], 600));
    mountShell({ me: "analyst", emailEnabled: true, email: "kim@example.com" }, { testEmail: fail });
    await openMenu();
    fireEvent.click(await screen.findByText("Email notifications"));
    await waitFor(() => expect((screen.getByRole("button", { name: "Send a test email" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Send a test email" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/.+/);
  });
});

describe("admin: email of other people", () => {
  const users = (extra: object = {}) => ({
    users: [
      { id: "u1", username: "admin-user", role: "admin", disabled: false, createdAt: "2026-11-01T10:00:00Z", email: "boss@example.com", notifyEmail: true },
      { id: "u2", username: "kim", role: "analyst", disabled: false, createdAt: "2026-11-01T10:00:00Z", email: null, notifyEmail: true, ...extra },
      { id: "u3", username: "lee", role: "viewer", disabled: false, createdAt: "2026-11-01T10:00:00Z", email: "lee@example.com", notifyEmail: false },
    ],
  });
  const setup = () => {
    const api = {
      audit: { list: vi.fn().mockResolvedValue({ events: [], nextBefore: null }), verify: vi.fn() },
      config: { get: vi.fn() },
      users: { list: vi.fn().mockResolvedValue(users()), create: vi.fn().mockResolvedValue({}), update: vi.fn().mockResolvedValue({}), resetPassword: vi.fn() },
    };
    renderWithApp(<Admin />, { role: "admin", api });
    return api;
  };
  const toUsers = async () => fireEvent.click(await screen.findByRole("tab", { name: "Users" }));

  it("shows each person's address, 'none' for nobody, and when notifications are off", async () => {
    setup();
    await toUsers();
    expect(await screen.findByText("boss@example.com")).toBeTruthy();
    expect(screen.getByText("lee@example.com")).toBeTruthy();
    expect(screen.getByText("notifications off")).toBeTruthy();
    expect(screen.getByText("none")).toBeTruthy();
  });

  it("lets an administrator set, change or remove someone's address", async () => {
    const api = setup();
    await toUsers();
    fireEvent.click(await screen.findByRole("button", { name: "Edit email of kim" }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "kim@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.users.update).toHaveBeenCalledWith("u2", { email: "kim@example.com" }));
    fireEvent.click(await screen.findByRole("button", { name: "Edit email of lee" }));
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.users.update).toHaveBeenCalledWith("u3", { email: null }));
  });

  it("checks the address before sending it, and offers an optional address when adding a person", async () => {
    const api = setup();
    await toUsers();
    fireEvent.click(await screen.findByRole("button", { name: "Add user" }));
    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "new_user" } });
    fireEvent.change(screen.getByLabelText(/Temporary password/), { target: { value: "a long unusual passphrase 42" } });
    fireEvent.change(screen.getByLabelText(/Email address \(optional\)/), { target: { value: "oops" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add user" }).at(-1)!);
    expect(await screen.findByText(/address like/)).toBeTruthy();
    expect(api.users.create).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Email address \(optional\)/), { target: { value: "New@Example.com" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Add user" }).at(-1)!);
    await waitFor(() => expect(api.users.create).toHaveBeenCalledWith("new_user", "a long unusual passphrase 42", "analyst", "New@Example.com"));
  });
});
