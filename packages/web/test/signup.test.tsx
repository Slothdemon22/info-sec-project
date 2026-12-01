// @vitest-environment jsdom
import "./setup";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { Route, Routes } from "react-router-dom";
import { ApiClient, ApiRequestError } from "../src/api";
import { ApiProvider } from "../src/api/context";
import type { Endpoints } from "../src/api";
import { AuthProvider } from "../src/auth";
import { Shell } from "../src/components/Shell";
import { useRemembered } from "../src/lib/useRemembered";
import { Admin } from "../src/pages/Admin";
import { Login, loginErrorMessage } from "../src/pages/Login";
import { Register, registerErrorMessage } from "../src/pages/Register";
import type { TurnstileRenderOptions } from "../src/lib/turnstile";
import { fakeAuthApi, renderUi, renderWithApp } from "./utils";

function renderRegister(options: Parameters<typeof fakeAuthApi>[0], route = "/register") {
  const fake = fakeAuthApi(options);
  renderUi(
    <AuthProvider api={fake.endpoints} client={new ApiClient()}>
      <ApiProvider api={fake.endpoints} client={new ApiClient()}>
        <Routes>
          <Route path="/register" element={<Register />} />
          <Route path="/login" element={<Login />} />
          <Route path="*" element={<p>home</p>} />
        </Routes>
      </ApiProvider>
    </AuthProvider>,
    route,
  );
  return fake;
}

const GOOD = "a long unusual passphrase 42";
async function fill(over: { username?: string; password?: string; again?: string; email?: string } = {}) {
  fireEvent.change(await screen.findByLabelText(/^username/i), { target: { value: over.username ?? "kim.lee" } });
  const [first, second] = Array.from(document.querySelectorAll<HTMLInputElement>("input[type=password]"));
  fireEvent.change(first!, { target: { value: over.password ?? GOOD } });
  fireEvent.change(second!, { target: { value: over.again ?? over.password ?? GOOD } });
  fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: over.email ?? "kim@example.com" } });
}
const submit = () => screen.getByRole("button", { name: "Ask for an account" }) as HTMLButtonElement;

describe("registerErrorMessage", () => {
  it("says what to do for each refusal", () => {
    expect(registerErrorMessage(new ApiRequestError("CONFLICT", 409, undefined, ["username: already taken"]))).toMatch(/username is already taken/);
    expect(registerErrorMessage(new ApiRequestError("CONFLICT", 409, undefined, ["email: already used by another account"]))).toMatch(/email address is already used/);
    expect(registerErrorMessage(new ApiRequestError("RATE_LIMITED", 429))).toMatch(/Too many requests/);
    expect(registerErrorMessage(new ApiRequestError("NOT_FOUND", 404))).toBe("Sign-up is closed.");
    expect(registerErrorMessage(new ApiRequestError("FORBIDDEN", 403, undefined, ["bot_check_failed"]))).toMatch(/did not pass/);
  });
  it("tells a person with the right password that the account is waiting", () => {
    expect(loginErrorMessage(new ApiRequestError("FORBIDDEN", 403, undefined, ["account_pending"]))).toMatch(/waiting for an administrator/);
  });
});

describe("sign-up page", () => {
  afterEach(() => { delete window.turnstile; document.head.innerHTML = ""; });

  it("says sign-up is closed when the server has it off", async () => {
    renderRegister({ me: null, signupEnabled: false });
    expect(await screen.findByText("Sign-up is closed")).toBeTruthy();
    expect(screen.queryByLabelText(/^username/i)).toBeNull();
    expect((screen.getByRole("link", { name: "Back to sign in" }) as HTMLAnchorElement).getAttribute("href")).toBe("/login");
  });

  it("sends the request and then says it is waiting for approval", async () => {
    const { auth } = renderRegister({ me: null, signupEnabled: true });
    await fill({ email: "Kim@Example.com" });
    await waitFor(() => expect(submit().disabled).toBe(false));
    fireEvent.click(submit());
    await waitFor(() => expect(auth.register).toHaveBeenCalledWith({ username: "kim.lee", password: GOOD, email: "Kim@Example.com" }));
    expect(await screen.findByText("Request sent")).toBeTruthy();
    expect(screen.getByText(/get an email when that happens/)).toBeTruthy();
  });

  it("needs an email address, and says so before anything is sent", async () => {
    const { auth } = renderRegister({ me: null, signupEnabled: true });
    await fill({ email: "" });
    expect((screen.getByLabelText(/email address/i) as HTMLInputElement).required).toBe(true);
    fireEvent.click(submit());
    expect(await screen.findByText("Enter your email address.")).toBeTruthy();
    expect(auth.register).not.toHaveBeenCalled();
    expect(registerErrorMessage(new ApiRequestError("VALIDATION_FAILED", 400, undefined, ["email: required, as an address like name@example.com"]))).toMatch(/valid email address/);
  });

  it("calls the form 'Create your account' when the access code is the only way in", async () => {
    renderRegister({ me: null, signupMode: "code" });
    expect(await screen.findByRole("heading", { level: 1, name: "Create your account" })).toBeTruthy();
  });

  it("shows what is wrong before anything is sent: name, password rules, mismatch and address", async () => {
    const { auth } = renderRegister({ me: null, signupEnabled: true });
    await fill({ username: "a", password: "short", again: "different", email: "nope" });
    fireEvent.click(submit());
    expect(await screen.findByText(/3 to 40 letters/)).toBeTruthy();
    expect(screen.getAllByText(/at least 12 characters/).length).toBeGreaterThan(0);
    expect(screen.getByText("The two passwords are not the same.")).toBeTruthy();
    expect(screen.getByText(/address like/)).toBeTruthy();
    expect(auth.register).not.toHaveBeenCalled();
  });

  it("keeps the person's name out of the password", async () => {
    renderRegister({ me: null, signupEnabled: true });
    await fill({ username: "kim.lee", password: "kim.lee-is-my-password" });
    expect(screen.getAllByText(/Do not include your username/).length).toBeGreaterThan(0);
  });

  it("shows the server's refusal in words, and keeps the form", async () => {
    const fake = renderRegister({ me: null, signupEnabled: true });
    fake.auth.register.mockRejectedValue(new ApiRequestError("CONFLICT", 409, undefined, ["username: already taken"]));
    await fill();
    fireEvent.click(submit());
    expect((await screen.findByRole("alert")).textContent).toMatch(/username is already taken/);
    expect(screen.getByLabelText(/^username/i)).toBeTruthy();
  });

  it("needs the bot check when it is on, and asks for a new one after a refusal", async () => {
    const state = { options: null as TurnstileRenderOptions | null };
    const api = { render: vi.fn((_el: HTMLElement, o: TurnstileRenderOptions) => { state.options = o; return "w1"; }), reset: vi.fn(), remove: vi.fn() };
    window.turnstile = api;
    const fake = renderRegister({ me: null, signupEnabled: true, siteKey: "0x4AAAsitekey" });
    fake.auth.register.mockRejectedValue(new ApiRequestError("FORBIDDEN", 403, undefined, ["bot_check_failed"]));
    await fill();
    await waitFor(() => expect(api.render).toHaveBeenCalled());
    expect(submit().disabled).toBe(true);
    await act(async () => state.options!.callback("tok"));
    expect(submit().disabled).toBe(false);
    fireEvent.click(submit());
    await waitFor(() => expect(fake.auth.register).toHaveBeenCalledWith({ username: "kim.lee", password: GOOD, email: "kim@example.com", turnstileToken: "tok" }));
    await waitFor(() => expect(api.reset).toHaveBeenCalledWith("w1"));
    expect(submit().disabled).toBe(true);
  });

  it("sends a person who is already signed in to the start page", async () => {
    renderRegister({ me: "analyst", signupEnabled: true });
    expect(await screen.findByText("home")).toBeTruthy();
  });

  it("sets its own tab title", async () => {
    renderRegister({ me: null, signupEnabled: true });
    await screen.findByText("Ask for an account", { selector: "h1" });
    expect(document.title).toBe("Get access · PolicyTwin");
  });
});

describe("bar above the sign-in and sign-up pages", () => {
  it("is the front page's bar: its sections, then sign-in and the way to get access, with this page marked", async () => {
    renderRegister({ me: null, signupMode: "approval" });
    const nav = await screen.findByRole("navigation", { name: "Main" });
    const links = Array.from(nav.querySelectorAll("a"));
    expect(links.map((a) => a.textContent)).toEqual(["How it works", "Try it", "Security", "Sign in", "Get access"]);
    expect(links.slice(0, 3).map((a) => a.getAttribute("href"))).toEqual(["/#how", "/#try", "/#security"]); // back to the front page's sections
    expect(nav.querySelector("[aria-current=page]")?.textContent).toBe("Get access");
    expect(screen.getByRole("link", { name: "PolicyTwin, front page" }).getAttribute("href")).toBe("/");
  });

  it("leaves out the way to get access when sign-up is off", async () => {
    renderRegister({ me: null, signupMode: "off" }, "/login");
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(Array.from(nav.querySelectorAll("a")).map((a) => a.textContent)).toEqual(["How it works", "Try it", "Security", "Sign in"]);
  });
});

describe("sign-up with an access code", () => {
  const codeField = () => screen.getByLabelText(/^access code/i) as HTMLInputElement;

  it("asks for the code, requires it when the code is the only way in, and sends it", async () => {
    const { auth } = renderRegister({ me: null, signupMode: "code" });
    expect(await screen.findByText(/Enter the access code you were given/)).toBeTruthy();
    await fill();
    const button = () => screen.getByRole("button", { name: "Create my account" }) as HTMLButtonElement;
    fireEvent.click(button());
    expect(await screen.findByText("Enter the access code you were given.")).toBeTruthy(); // the field says so
    expect(auth.register).not.toHaveBeenCalled();
    fireEvent.change(codeField(), { target: { value: "  open-sesame-2026  " } });
    fireEvent.click(button());
    await waitFor(() => expect(auth.register).toHaveBeenCalledWith({ username: "kim.lee", password: GOOD, email: "kim@example.com", code: "open-sesame-2026" }));
  });

  it("signs the person in and sends them on when the code opens the account", async () => {
    const fake = fakeAuthApi({ me: null, signupMode: "code" });
    fake.auth.register.mockResolvedValue({ status: "active", username: "kim.lee", role: "viewer", csrfToken: "T", email: null, notifyEmail: true } as never);
    let signedIn = false;
    fake.auth.permissions.mockImplementation(async () => { signedIn = true; return { role: "viewer", permissions: ["model:read"] } as never; });
    renderUi(
      <AuthProvider api={fake.endpoints} client={new ApiClient()}>
        <Routes><Route path="/register" element={<Register />} /><Route path="*" element={<p>home</p>} /></Routes>
      </AuthProvider>,
      "/register",
    );
    await fill();
    fireEvent.change(codeField(), { target: { value: "open-sesame-2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Create my account" }));
    expect(await screen.findByText("home")).toBeTruthy();
    expect(signedIn).toBe(true);
    expect(screen.queryByText("Request sent")).toBeNull();
  });

  it("offers the code as an extra when an approval request is also possible, and asks for approval without one", async () => {
    const { auth } = renderRegister({ me: null, signupMode: "both" });
    await fill();
    expect(screen.getByLabelText(/Access code \(optional\)/)).toBeTruthy();
    expect(screen.getByText(/Leave empty to ask an administrator instead/)).toBeTruthy();
    fireEvent.click(submit());
    await waitFor(() => expect(auth.register).toHaveBeenCalledWith({ username: "kim.lee", password: GOOD, email: "kim@example.com" }));
    expect(await screen.findByText("Request sent")).toBeTruthy();
  });

  it("does not show a code field when only approval requests are possible", async () => {
    renderRegister({ me: null, signupMode: "approval" });
    await screen.findByLabelText(/^username/i);
    expect(screen.queryByLabelText(/access code/i)).toBeNull();
  });

  it("says plainly when the code is wrong, and keeps the form", async () => {
    const fake = renderRegister({ me: null, signupMode: "code" });
    fake.auth.register.mockRejectedValue(new ApiRequestError("FORBIDDEN", 403, undefined, ["invalid_code"]));
    await fill();
    fireEvent.change(codeField(), { target: { value: "wrong-wrong-wrong" } });
    fireEvent.click(screen.getByRole("button", { name: "Create my account" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/access code is not right/);
    expect(codeField().value).toBe("wrong-wrong-wrong");
  });

  it("explains the two code refusals in words", () => {
    expect(registerErrorMessage(new ApiRequestError("FORBIDDEN", 403, undefined, ["invalid_code"]))).toMatch(/not right/);
    expect(registerErrorMessage(new ApiRequestError("FORBIDDEN", 403, undefined, ["code_required"]))).toMatch(/Enter the access code/);
    expect(registerErrorMessage(new ApiRequestError("RATE_LIMITED", 429, undefined, ["code_locked"], 1800))).toBe("Too many wrong access codes were tried on this site, so codes are paused for a while. Try again in 30 minutes.");
  });
});

describe("sign-in page and sign-up", () => {
  it("offers the way to ask for an account only when sign-up is on", async () => {
    renderRegister({ me: null, signupEnabled: true }, "/login");
    const links = await screen.findAllByRole("link", { name: "Get access" });
    expect(links.length).toBe(2); // in the bar, and under the form
    for (const link of links) expect(link.getAttribute("href")).toBe("/register");
  });
  it("hides it when sign-up is off", async () => {
    renderRegister({ me: null, signupEnabled: false }, "/login");
    await screen.findByLabelText(/^username/i);
    expect(screen.queryByRole("link", { name: "Get access" })).toBeNull();
  });
});

describe("admin: approving a request", () => {
  const user = (name: string, over: object = {}) => ({ id: `id-${name}`, username: name, role: "viewer", disabled: false, createdAt: "2026-11-30T10:00:00Z", email: null, notifyEmail: true, pending: false, ...over });
  it("shows who is waiting, and opens the account only after confirming", async () => {
    const api = {
      audit: { list: vi.fn().mockResolvedValue({ events: [], nextBefore: null }), verify: vi.fn() },
      config: { get: vi.fn() },
      users: { list: vi.fn().mockResolvedValue({ users: [user("admin-user", { role: "admin" }), user("newbie", { pending: true })] }), create: vi.fn(), update: vi.fn().mockResolvedValue({}), resetPassword: vi.fn() },
    };
    renderWithApp(<Admin />, { role: "admin", api });
    fireEvent.click(await screen.findByRole("tab", { name: "Users" }));
    expect(await screen.findByText("Waiting for approval")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve admin-user" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve newbie" }));
    expect(screen.getByText(/Open the account of newbie/)).toBeTruthy();
    expect(api.users.update).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(api.users.update).toHaveBeenCalledWith("id-newbie", { approved: true }));
  });
});

describe("note for viewers", () => {
  beforeEach(() => localStorage.clear());
  const mountAs = (role: "viewer" | "analyst") => {
    const fake = fakeAuthApi({ me: role });
    renderUi(
      <ApiProvider api={fake.endpoints as Endpoints} client={new ApiClient()}>
        <AuthProvider><Shell><p>content</p></Shell></AuthProvider>
      </ApiProvider>,
      "/",
    );
  };

  it("tells a viewer what read-only means and how to get more, and can be put away for good", async () => {
    mountAs("viewer");
    expect(await screen.findByText("You can read, but not change")).toBeTruthy();
    expect(screen.getByText(/an administrator can make you an analyst/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide this note" }));
    await waitFor(() => expect(screen.queryByText("You can read, but not change")).toBeNull());
    cleanup();
    mountAs("viewer");
    await screen.findByText("content");
    expect(screen.queryByText("You can read, but not change")).toBeNull(); // remembered
  });

  it("is not shown to people who can change things", async () => {
    mountAs("analyst");
    await screen.findByText("content");
    expect(screen.queryByText("You can read, but not change")).toBeNull();
  });
});

describe("collapsible menu", () => {
  beforeEach(() => localStorage.clear());

  function mount() {
    const fake = fakeAuthApi({ me: "analyst" });
    renderUi(
      <ApiProvider api={fake.endpoints as Endpoints} client={new ApiClient()}>
        <AuthProvider><Shell><p>content</p></Shell></AuthProvider>
      </ApiProvider>,
      "/",
    );
  }

  it("has a labelled navigation with a link for each place, and a button to fold it away", async () => {
    mount();
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(nav.textContent).toContain("Models");
    expect(nav.textContent).toContain("Reviews");
    expect(nav.textContent).toContain("Signed in as analyst");
    const wide = await screen.findByRole("button", { name: "Collapse navigation" });
    expect(wide.getAttribute("aria-controls")).toBe("main-nav");
    // The phone version of the button is in the page too; it is only hidden by the screen width.
    const phone = document.querySelector('[aria-label="Toggle navigation"]');
    expect(phone).not.toBeNull();
    expect(phone!.getAttribute("aria-controls")).toBe("main-nav");
  });

  it("folds and unfolds on a wide screen, says which, and remembers it", async () => {
    mount();
    const collapse = await screen.findByRole("button", { name: "Collapse navigation" });
    expect(collapse.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(collapse);
    const expand = await screen.findByRole("button", { name: "Expand navigation" });
    expect(expand.getAttribute("aria-expanded")).toBe("false");
    expect(localStorage.getItem("policytwin:menu-open")).toBe("0");
    fireEvent.click(expand);
    await screen.findByRole("button", { name: "Collapse navigation" });
    expect(localStorage.getItem("policytwin:menu-open")).toBe("1");
  });

  it("starts folded when the person left it folded", async () => {
    localStorage.setItem("policytwin:menu-open", "0");
    mount();
    expect(await screen.findByRole("button", { name: "Expand navigation" })).toBeTruthy();
  });

  it("only offers the admin place to someone who may use it", async () => {
    mount();
    const nav = await screen.findByRole("navigation", { name: "Main" });
    expect(nav.textContent).not.toContain("Admin & audit");
  });
});

describe("useRemembered", () => {
  function Probe({ k, initial }: { k: string; initial: boolean }) {
    const [v, set] = useRemembered(k, initial);
    return <button onClick={() => set((o) => !o)}>{v ? "on" : "off"}</button>;
  }
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("starts from the default, keeps a change, and reads it back", () => {
    const { unmount } = renderUi(<Probe k="t:a" initial={true} />, "/");
    fireEvent.click(screen.getByRole("button", { name: "on" }));
    expect(screen.getByRole("button", { name: "off" })).toBeTruthy();
    unmount();
    renderUi(<Probe k="t:a" initial={true} />, "/");
    expect(screen.getByRole("button", { name: "off" })).toBeTruthy();
  });
  it("ignores a value that is not one of its own", () => {
    localStorage.setItem("t:b", "maybe");
    renderUi(<Probe k="t:b" initial={false} />, "/");
    expect(screen.getByRole("button", { name: "off" })).toBeTruthy();
  });
  it("carries on when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    renderUi(<Probe k="t:c" initial={true} />, "/");
    fireEvent.click(screen.getByRole("button", { name: "on" }));
    expect(screen.getByRole("button", { name: "off" })).toBeTruthy();
  });
});
