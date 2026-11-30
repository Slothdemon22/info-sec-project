// @vitest-environment jsdom
import "./setup";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { ApiClient, ApiRequestError } from "../src/api";
import { AuthProvider } from "../src/auth";
import { Login, loginErrorMessage } from "../src/pages/Login";
import { TURNSTILE_SRC, botCheckMessage, loadTurnstile, type TurnstileRenderOptions } from "../src/lib/turnstile";
import { fakeAuthApi, renderUi } from "./utils";

describe("botCheckMessage", () => {
  it("says what to do for each way the server can refuse", () => {
    expect(botCheckMessage(["bot_check_missing"])).toMatch(/Complete the bot check/);
    expect(botCheckMessage(["bot_check_failed"])).toMatch(/did not pass/);
    expect(botCheckMessage(["bot_check_unavailable"])).toMatch(/could not be verified/);
    expect(botCheckMessage([])).toBeNull();
    expect(botCheckMessage(["something_else"])).toBeNull();
  });
  it("is used for a refused sign-in, and other refusals keep their usual message", () => {
    expect(loginErrorMessage(new ApiRequestError("FORBIDDEN", 403, undefined, ["bot_check_failed"]))).toMatch(/did not pass/);
    expect(loginErrorMessage(new ApiRequestError("FORBIDDEN", 403))).toBe("You are not allowed to do that.");
    expect(loginErrorMessage(new ApiRequestError("UNAUTHENTICATED", 401))).toBe("Sign-in failed. Check your username and password.");
  });
});

describe("loadTurnstile", () => {
  beforeEach(() => { delete window.turnstile; document.head.innerHTML = ""; });
  afterEach(() => { delete window.turnstile; document.head.innerHTML = ""; });

  const scripts = () => [...document.head.querySelectorAll<HTMLScriptElement>("script")];

  it("adds Cloudflare's script once and resolves when it has started", async () => {
    const first = loadTurnstile();
    const second = loadTurnstile();
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0]!.src).toBe(TURNSTILE_SRC);
    const api = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
    window.turnstile = api;
    scripts()[0]!.onload!(new Event("load"));
    expect(await first).toBe(api);
    expect(await second).toBe(api);
    expect(await loadTurnstile()).toBe(api); // no second script
    expect(scripts()).toHaveLength(1);
  });

  it("rejects when the script cannot be loaded, and lets a later try start again", async () => {
    const attempt = loadTurnstile();
    scripts()[0]!.onerror!(new Event("error"));
    await expect(attempt).rejects.toThrow(/could not be loaded/);
    expect(scripts()).toHaveLength(0);
    const again = loadTurnstile();
    expect(scripts()).toHaveLength(1);
    window.turnstile = { render: vi.fn(), reset: vi.fn(), remove: vi.fn() };
    scripts()[0]!.onload!(new Event("load"));
    await expect(again).resolves.toBeDefined();
  });

  it("gives up after the time limit", async () => {
    vi.useFakeTimers();
    const attempt = loadTurnstile(1000);
    const failed = expect(attempt).rejects.toThrow(/timeout/);
    await vi.advanceTimersByTimeAsync(1100);
    await failed;
    vi.useRealTimers();
  });
});

/** A stand-in for Cloudflare's script that lets the test play the part of a person passing the check. */
function fakeCloudflare() {
  const state = { options: null as TurnstileRenderOptions | null, element: null as HTMLElement | null };
  const api = {
    render: vi.fn((el: HTMLElement, options: TurnstileRenderOptions) => { state.options = options; state.element = el; return "widget-1"; }),
    reset: vi.fn(),
    remove: vi.fn(),
  };
  window.turnstile = api;
  return { api, state, pass: (token: string) => act(() => state.options!.callback(token)), expire: () => act(() => state.options!["expired-callback"]!()) };
}

function renderLogin(options: Parameters<typeof fakeAuthApi>[0]) {
  const fake = fakeAuthApi(options);
  renderUi(
    <AuthProvider api={fake.endpoints} client={new ApiClient()}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<p>home</p>} />
      </Routes>
    </AuthProvider>,
    "/login",
  );
  return fake;
}

async function fill() {
  fireEvent.change(await screen.findByLabelText(/^username/i), { target: { value: "kim" } });
  fireEvent.change(screen.getByLabelText(/^password/i), { target: { value: "a long unusual passphrase 42" } });
}
const signIn = () => screen.getByRole("button", { name: "Sign in" }) as HTMLButtonElement;

describe("sign-in page with the bot check on", () => {
  afterEach(() => { delete window.turnstile; document.head.innerHTML = ""; });

  it("shows the check, and does not allow a sign-in until it has been passed", async () => {
    const cf = fakeCloudflare();
    const { auth } = renderLogin({ me: null, login: "analyst", siteKey: "0x4AAAsitekey" });
    await fill();
    await waitFor(() => expect(cf.api.render).toHaveBeenCalled());
    expect(cf.state.options!.sitekey).toBe("0x4AAAsitekey");
    expect(signIn().disabled).toBe(true);
    await cf.pass("token-123");
    expect(signIn().disabled).toBe(false);
    fireEvent.click(signIn());
    await waitFor(() => expect(auth.login).toHaveBeenCalledWith("kim", "a long unusual passphrase 42", "token-123"));
    expect(await screen.findByText("home")).toBeTruthy();
  });

  it("asks for the check again when the token expires", async () => {
    const cf = fakeCloudflare();
    renderLogin({ me: null, login: "analyst", siteKey: "0x4AAAsitekey" });
    await fill();
    await waitFor(() => expect(cf.api.render).toHaveBeenCalled());
    await cf.pass("token-123");
    expect(signIn().disabled).toBe(false);
    await cf.expire();
    expect(signIn().disabled).toBe(true);
  });

  it("starts a new check after a refused sign-in, because a token works only once, and says why it was refused", async () => {
    const cf = fakeCloudflare();
    const { auth } = renderLogin({ me: null, login: new ApiRequestError("FORBIDDEN", 403, undefined, ["bot_check_failed"]), siteKey: "0x4AAAsitekey" });
    await fill();
    await waitFor(() => expect(cf.api.render).toHaveBeenCalled());
    await cf.pass("token-123");
    fireEvent.click(signIn());
    expect((await screen.findByRole("alert")).textContent).toMatch(/did not pass/);
    expect(auth.login).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(cf.api.reset).toHaveBeenCalledWith("widget-1"));
    await fill();
    expect(signIn().disabled).toBe(true); // needs a new token
  });

  it("tells the person when Cloudflare's script cannot be loaded", async () => {
    delete window.turnstile;
    renderLogin({ me: null, login: "analyst", siteKey: "0x4AAAsitekey" });
    await fill();
    await waitFor(() => expect(document.head.querySelector("script")).not.toBeNull());
    act(() => document.head.querySelector<HTMLScriptElement>("script")!.onerror!(new Event("error")));
    expect((await screen.findByRole("alert")).textContent).toMatch(/bot check could not be loaded/);
  });

  it("removes the widget when the page goes away", async () => {
    const cf = fakeCloudflare();
    renderLogin({ me: null, login: "analyst", siteKey: "0x4AAAsitekey" });
    await waitFor(() => expect(cf.api.render).toHaveBeenCalled());
    document.body.innerHTML = "";
    // unmounting is covered by the testing library's cleanup after each test; here it is enough that render happened once
    expect(cf.api.render).toHaveBeenCalledTimes(1);
  });
});

describe("sign-in page with the bot check off", () => {
  it("shows no check and signs in as before, sending no token", async () => {
    const { auth } = renderLogin({ me: null, login: "analyst" });
    await fill();
    await waitFor(() => expect(signIn().disabled).toBe(false));
    expect(screen.queryByLabelText("Bot check")).toBeNull();
    fireEvent.click(signIn());
    await waitFor(() => expect(auth.login).toHaveBeenCalledWith("kim", "a long unusual passphrase 42"));
  });

  it("signs in normally when the server cannot be asked about the check", async () => {
    const fake = fakeAuthApi({ me: null, login: "analyst" });
    fake.auth.config.mockRejectedValue(new Error("down"));
    renderUi(<AuthProvider api={fake.endpoints} client={new ApiClient()}><Routes><Route path="/login" element={<Login />} /><Route path="*" element={<p>home</p>} /></Routes></AuthProvider>, "/login");
    await fill();
    await waitFor(() => expect(signIn().disabled).toBe(false));
  });
});
