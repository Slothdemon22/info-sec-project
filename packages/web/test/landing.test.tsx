// @vitest-environment jsdom
import "./setup";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ApiClient } from "../src/api";
import { ApiProvider } from "../src/api/context";
import type { Endpoints } from "../src/api";
import { App } from "../src/App";
import { AuthProvider } from "../src/auth";
import { DEMO_FINDINGS, STRIDE } from "../src/pages/Landing";
import { fakeAuthApi, renderUi } from "./utils";

function renderHome(options: Parameters<typeof fakeAuthApi>[0], route = "/") {
  const fake = fakeAuthApi(options);
  const endpoints = { ...fake.endpoints, models: { list: vi.fn(async () => ({ models: [] })) }, reviews: { list: vi.fn(async () => ({ reviews: [] })) } } as unknown as Endpoints;
  renderUi(
    <AuthProvider api={endpoints} client={new ApiClient()}>
      <ApiProvider api={endpoints} client={new ApiClient()}>
        <App />
      </ApiProvider>
    </AuthProvider>,
    route,
  );
  return fake;
}

describe("front page", () => {
  it("is what a signed-out visitor sees at the root, with the way in", async () => {
    renderHome({ me: null, signupMode: "both" });
    expect(await screen.findByRole("heading", { level: 1, name: "Six questions for every data flow in your system." })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Sign in" }).getAttribute("href")).toBe("/login");
    expect(within(nav).getByRole("link", { name: "Get access" }).getAttribute("href")).toBe("/register");
    await waitFor(() => expect(document.title).toMatch(/^PolicyTwin: threat modeling/));
  });

  it("offers only sign-in when sign-up is off, and says how accounts are given out", async () => {
    renderHome({ me: null, signupMode: "off" });
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByRole("link", { name: "Get access" })).toBeNull();
    expect(screen.getByText("Accounts are given out by an administrator.")).toBeTruthy();
  });

  it("keeps other addresses behind sign-in", async () => {
    renderHome({ me: null }, "/reviews");
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: /Six questions/ })).toBeNull();
  });

  it("is skipped for a signed-in person, who gets the app at the root", async () => {
    renderHome({ me: "analyst" });
    expect(await screen.findByRole("heading", { name: "Models", exact: true } as never)).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: /Six questions/ })).toBeNull();
  });

  it("lets a person pick any of the six letters, and stops turning them by itself after that", async () => {
    vi.useFakeTimers();
    try {
      renderHome({ me: null });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      const group = screen.getByRole("group", { name: "The six STRIDE questions" });
      const letters = within(group).getAllByRole("button");
      expect(letters.map((b) => b.getAttribute("aria-label"))).toEqual(STRIDE.map((s) => s.word));
      expect(letters[0]!.getAttribute("aria-pressed")).toBe("true");
      await act(async () => { await vi.advanceTimersByTimeAsync(3700); });
      expect(letters[1]!.getAttribute("aria-pressed")).toBe("true"); // turns on its own at first

      fireEvent.click(letters[4]!);
      expect(letters[4]!.getAttribute("aria-pressed")).toBe("true");
      const hero = within(document.querySelector<HTMLElement>(".lp-stride")!);
      expect(hero.getByText(STRIDE[4]!.question)).toBeTruthy();
      expect(hero.getByText(STRIDE[4]!.finding)).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
      expect(letters[4]!.getAttribute("aria-pressed")).toBe("true"); // the person's choice stays
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the engine's findings for the demo, and adding TLS lowers only the two it affects", async () => {
    renderHome({ me: null });
    const toggle = await screen.findByRole("button", { name: "Add TLS to Web app" });
    fireEvent.click(toggle); // a person took over: everything is shown, with TLS
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("status").textContent).toMatch(/TLS added to Web app/);
    const rows = screen.getAllByRole("listitem").filter((li) => li.classList.contains("lp-finding"));
    expect(rows).toHaveLength(DEMO_FINDINGS.length);
    expect(rows[0]!.textContent).toContain("12 High");
    expect(within(rows[0]!).getByLabelText("was 16")).toBeTruthy();
    expect(rows[1]!.textContent).toContain("4 Low");
    expect(rows[2]!.textContent).toContain("12 High");
    expect(within(rows[2]!).queryByLabelText(/^was/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Remove TLS from Web app" }));
    expect(rows[0]!.textContent).toContain("16 High");
    expect(rows[1]!.textContent).toContain("8 Medium");
  });

  it("can pause all motion from the top bar", async () => {
    renderHome({ me: null });
    const pause = await screen.findByRole("button", { name: "Pause motion" });
    fireEvent.click(pause);
    expect(pause.getAttribute("aria-pressed")).toBe("true");
    expect(pause.textContent).toBe("Play motion");
    expect(document.querySelector(".lp")!.getAttribute("data-motion")).toBe("paused");
  });

  it("describes the demo diagram in words for people who cannot see it", async () => {
    renderHome({ me: null });
    const img = await screen.findByRole("img", { name: /Data flow diagram of a small shop/ });
    expect(img.getAttribute("aria-label")).toMatch(/plain HTTP \(flow f3\)/);
  });
});
