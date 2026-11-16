// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { ApiClient, ApiRequestError } from "../src/api";
import { AuthProvider, PASSWORD_CHANGED, SERVER_UNREACHABLE, SESSION_ENDED, useAuth } from "../src/auth";
import { fakeAuthApi, renderUi } from "./utils";

/** Shows the auth state as text and lets a test press the actions. */
function Probe({ onError }: { onError?: (e: unknown) => void }) {
  const a = useAuth();
  const run = (p: Promise<unknown>) => p.catch((e: unknown) => onError?.(e));
  return (
    <div>
      <p data-testid="status">{a.status}</p>
      <p data-testid="user">{a.user ? `${a.user.username}/${a.user.role}` : "nobody"}</p>
      <p data-testid="notice">{a.notice ?? "no notice"}</p>
      <p data-testid="perms">{a.permissions.join(",")}</p>
      <p data-testid="can-audit">{String(a.has("audit:read"))}</p>
      <button onClick={() => void run(a.login("kim", "pw"))}>login</button>
      <button onClick={() => void run(a.logout())}>logout</button>
      <button onClick={() => void run(a.changePassword("old", "new"))}>change</button>
    </div>
  );
}

const text = (id: string) => screen.getByTestId(id).textContent;

function setup(options: Parameters<typeof fakeAuthApi>[0] = {}, client = new ApiClient()) {
  const fake = fakeAuthApi(options);
  const onError = vi.fn();
  renderUi(<AuthProvider api={fake.endpoints} client={client}><Probe onError={onError} /></AuthProvider>);
  return { ...fake, client, onError };
}

describe("starting up", () => {
  it("restores a valid session and loads its permissions", async () => {
    setup({ me: "admin" });
    expect(text("status")).toBe("loading");
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    expect(text("user")).toBe("admin-user/admin");
    expect(text("perms")).toContain("audit:read");
    expect(text("can-audit")).toBe("true");
  });

  it("is signed out, without a notice, when there is no session", async () => {
    setup({ me: null });
    await waitFor(() => expect(text("status")).toBe("signedOut"));
    expect(text("user")).toBe("nobody");
    expect(text("notice")).toBe("no notice");
  });

  it("explains when the server cannot be reached", async () => {
    setup({ me: new ApiRequestError("NETWORK", 0) });
    await waitFor(() => expect(text("status")).toBe("signedOut"));
    expect(text("notice")).toBe(SERVER_UNREACHABLE);
  });

  it("gives viewers no administrator permissions", async () => {
    setup({ me: "viewer" });
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    expect(text("can-audit")).toBe("false");
    expect(text("perms")).toBe("model:read");
  });
});

describe("signing in and out", () => {
  it("signs in and keeps the role the server reported", async () => {
    const { auth } = setup({ me: null, login: "analyst" });
    await waitFor(() => expect(text("status")).toBe("signedOut"));
    fireEvent.click(screen.getByText("login"));
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    expect(auth.login).toHaveBeenCalledWith("kim", "pw");
    expect(text("user")).toBe("kim/analyst");
  });

  it("stays signed out and passes the error on when sign-in fails", async () => {
    const failure = new ApiRequestError("UNAUTHENTICATED", 401);
    const { onError } = setup({ me: null, login: failure });
    await waitFor(() => expect(text("status")).toBe("signedOut"));
    fireEvent.click(screen.getByText("login"));
    await waitFor(() => expect(onError).toHaveBeenCalledWith(failure));
    expect(text("status")).toBe("signedOut");
  });

  it("signs out and forgets the CSRF token", async () => {
    const client = new ApiClient();
    client.setCsrfToken("TOKEN");
    const { auth } = setup({ me: "analyst" }, client);
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    fireEvent.click(screen.getByText("logout"));
    await waitFor(() => expect(text("status")).toBe("signedOut"));
    expect(auth.logout).toHaveBeenCalled();
    expect(client.csrfToken).toBeNull();
    expect(text("perms")).toBe("");
  });

  it("signs out locally even when the server cannot be told", async () => {
    setup({ me: "analyst", logout: new ApiRequestError("NETWORK", 0) });
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    fireEvent.click(screen.getByText("logout"));
    await waitFor(() => expect(text("status")).toBe("signedOut"));
    expect(text("user")).toBe("nobody");
  });
});

describe("session expiry", () => {
  it("signs the user out with an explanation when a request is refused with 401", async () => {
    const client = new ApiClient();
    setup({ me: "analyst" }, client);
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    act(() => client.onUnauthenticated?.());
    await waitFor(() => expect(text("status")).toBe("signedOut"));
    expect(text("notice")).toBe(SESSION_ENDED);
    expect(text("user")).toBe("nobody");
  });

  it("clears the notice after the next successful sign-in", async () => {
    const client = new ApiClient();
    setup({ me: "analyst", login: "analyst" }, client);
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    act(() => client.onUnauthenticated?.());
    await waitFor(() => expect(text("notice")).toBe(SESSION_ENDED));
    fireEvent.click(screen.getByText("login"));
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    expect(text("notice")).toBe("no notice");
  });

  it("stops listening for expiry when the provider goes away", async () => {
    const client = new ApiClient();
    const { unmount } = renderUi(<AuthProvider api={fakeAuthApi({ me: "analyst" }).endpoints} client={client}><Probe /></AuthProvider>);
    await waitFor(() => expect(client.onUnauthenticated).toBeTypeOf("function"));
    unmount();
    expect(client.onUnauthenticated).toBeUndefined();
  });
});

describe("changing the password", () => {
  it("signs the user out with an explanation, because the server ended every session", async () => {
    const client = new ApiClient();
    client.setCsrfToken("TOKEN");
    const { auth } = setup({ me: "analyst" }, client);
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    fireEvent.click(screen.getByText("change"));
    await waitFor(() => expect(text("status")).toBe("signedOut"));
    expect(auth.changePassword).toHaveBeenCalledWith("old", "new");
    expect(text("notice")).toBe(PASSWORD_CHANGED);
    expect(client.csrfToken).toBeNull();
  });

  it("stays signed in when the change is refused", async () => {
    const failure = new ApiRequestError("FORBIDDEN", 403);
    const { auth, onError } = setup({ me: "analyst" });
    auth.changePassword.mockRejectedValueOnce(failure);
    await waitFor(() => expect(text("status")).toBe("signedIn"));
    fireEvent.click(screen.getByText("change"));
    await waitFor(() => expect(onError).toHaveBeenCalledWith(failure));
    expect(text("status")).toBe("signedIn");
  });
});

describe("useAuth", () => {
  it("refuses to run outside the provider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderUi(<Probe />)).toThrow(/inside AuthProvider/);
    spy.mockRestore();
  });
});
