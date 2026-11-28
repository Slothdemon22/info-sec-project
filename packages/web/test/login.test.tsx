// @vitest-environment jsdom
import "./setup";
import { describe, expect, it } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { ApiClient, ApiRequestError } from "../src/api";
import { AuthProvider, SESSION_ENDED } from "../src/auth";
import { RequireAuth } from "../src/components/guards";
import { Login, loginErrorMessage } from "../src/pages/Login";
import { fakeAuthApi, renderUi } from "./utils";

function Home() {
  return <p>home at {useLocation().pathname}</p>;
}

function renderLogin(options: Parameters<typeof fakeAuthApi>[0], route: Parameters<typeof renderUi>[1] = "/login", client = new ApiClient()) {
  const fake = fakeAuthApi(options);
  renderUi(
    <AuthProvider api={fake.endpoints} client={client}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </AuthProvider>,
    route,
  );
  return { ...fake, client };
}

async function fillAndSubmit(username: string, password: string) {
  const user = await screen.findByLabelText(/^username/i);
  fireEvent.change(user, { target: { value: username } });
  fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: password } });
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("sign-in page title", () => {
  it("names the page in the browser tab", async () => {
    renderLogin({ me: null, login: "analyst" });
    await screen.findByLabelText(/^username/i);
    expect(document.title).toBe("Sign in · PolicyTwin");
  });
});

describe("loginErrorMessage", () => {
  it("is the same for a wrong password and an unknown user", () => {
    expect(loginErrorMessage(new ApiRequestError("UNAUTHENTICATED", 401))).toBe("Sign-in failed. Check your username and password.");
  });
  it("explains other problems", () => {
    expect(loginErrorMessage(new ApiRequestError("VALIDATION_FAILED", 400))).toBe("Enter your username and password.");
    expect(loginErrorMessage(new ApiRequestError("RATE_LIMITED", 429, undefined, [], 120))).toBe("Too many attempts. Try again in 2 minutes.");
    expect(loginErrorMessage(new ApiRequestError("NETWORK", 0))).toMatch(/Cannot reach/);
  });
});

describe("Login page", () => {
  it("signs in and goes to the start page", async () => {
    const { auth } = renderLogin({ me: null, login: "analyst" });
    await fillAndSubmit("  kim  ", "correct horse battery");
    await waitFor(() => expect(screen.getByText("home at /")).toBeTruthy());
    expect(auth.login).toHaveBeenCalledWith("kim", "correct horse battery"); // the username is trimmed, the password is not
  });

  it("goes back to the page the visitor asked for", async () => {
    renderLogin({ me: null, login: "analyst" }, { pathname: "/login", state: { from: "/models/abc?tab=threats" } });
    await fillAndSubmit("kim", "pw-long-enough-1");
    await waitFor(() => expect(screen.getByText("home at /models/abc")).toBeTruthy());
  });

  it("ignores a return address that points somewhere else", async () => {
    renderLogin({ me: null, login: "analyst" }, { pathname: "/login", state: { from: "https://evil.example/x" } });
    await fillAndSubmit("kim", "pw-long-enough-1");
    await waitFor(() => expect(screen.getByText("home at /")).toBeTruthy());
  });

  it("shows a generic message for a failed sign-in and clears the password", async () => {
    renderLogin({ me: null, login: new ApiRequestError("UNAUTHENTICATED", 401) });
    await fillAndSubmit("kim", "wrong-password-1");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Sign-in failed. Check your username and password.");
    expect((screen.getByLabelText(/^password/i) as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText(/^username/i) as HTMLInputElement).value).toBe("kim");
    expect(screen.queryByText(/home at/)).toBeNull();
  });

  it("tells the user how long to wait after too many attempts", async () => {
    renderLogin({ me: null, login: new ApiRequestError("RATE_LIMITED", 429, undefined, [], 45) });
    await fillAndSubmit("kim", "wrong-password-1");
    expect((await screen.findByRole("alert")).textContent).toBe("Too many attempts. Try again in 45 seconds.");
  });

  it("will not submit with an empty field", async () => {
    const { auth } = renderLogin({ me: null });
    await screen.findByLabelText(/^username/i);
    const button = screen.getByRole("button", { name: "Sign in" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/^username/i), { target: { value: "kim" } });
    expect(button.disabled).toBe(true);
    expect(auth.login).not.toHaveBeenCalled();
  });

  it("brings an expired session back here with an explanation", async () => {
    const client = new ApiClient();
    const fake = fakeAuthApi({ me: "analyst" });
    renderUi(
      <AuthProvider api={fake.endpoints} client={client}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/" element={<RequireAuth><p>private page</p></RequireAuth>} />
        </Routes>
      </AuthProvider>,
      "/",
    );
    await waitFor(() => expect(screen.getByText("private page")).toBeTruthy());
    act(() => client.onUnauthenticated?.()); // the server answered 401 to some request
    expect((await screen.findByRole("status")).textContent).toBe(SESSION_ENDED);
    expect(screen.queryByText("private page")).toBeNull();
    expect(screen.getByLabelText(/^username/i)).toBeTruthy();
  });

  it("does not show the form to someone already signed in", async () => {
    renderLogin({ me: "viewer" });
    await waitFor(() => expect(screen.getByText("home at /")).toBeTruthy());
    expect(screen.queryByLabelText(/^username/i)).toBeNull();
  });
});
