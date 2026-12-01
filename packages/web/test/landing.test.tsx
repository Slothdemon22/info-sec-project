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
import { smoothPath } from "../src/site/Ribbon";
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
    expect(await screen.findByRole("heading", { level: 1, name: "Find the weak flow before it ships." })).toBeTruthy();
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
    expect(screen.queryByRole("heading", { level: 1, name: /Find the weak flow/ })).toBeNull();
  });

  it("is skipped for a signed-in person, who gets the app at the root", async () => {
    renderHome({ me: "analyst" });
    expect(await screen.findByRole("heading", { name: "Models", exact: true } as never)).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1, name: /Find the weak flow/ })).toBeNull();
  });

  it("shows the letter under the pointer, holds it while the pointer stays, and carries on turning after", async () => {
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

      fireEvent.mouseEnter(letters[4]!);
      expect(letters[4]!.getAttribute("aria-pressed")).toBe("true");
      const hero = within(document.querySelector<HTMLElement>(".lp-stride")!);
      expect(hero.getByText(STRIDE[4]!.question)).toBeTruthy();
      expect(hero.getByText(STRIDE[4]!.finding)).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(8000); });
      expect(letters[4]!.getAttribute("aria-pressed")).toBe("true"); // holds while the pointer is there

      fireEvent.mouseLeave(group);
      await act(async () => { await vi.advanceTimersByTimeAsync(3700); });
      expect(letters[5]!.getAttribute("aria-pressed")).toBe("true"); // and moves on from there once it leaves
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a letter that gets keyboard focus, so it works without a mouse", async () => {
    renderHome({ me: null });
    const group = await screen.findByRole("group", { name: "The six STRIDE questions" });
    const letters = within(group).getAllByRole("button");
    fireEvent.focus(letters[2]!);
    expect(letters[2]!.getAttribute("aria-pressed")).toBe("true");
    expect(within(document.querySelector<HTMLElement>(".lp-stride")!).getByText(STRIDE[2]!.question)).toBeTruthy();
  });

  it("does nothing different on a click than on the hover before it", async () => {
    vi.useFakeTimers();
    try {
      renderHome({ me: null });
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      const letters = within(screen.getByRole("group", { name: "The six STRIDE questions" })).getAllByRole("button");
      fireEvent.click(letters[3]!);
      expect(letters[3]!.getAttribute("aria-pressed")).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the engine's findings for the demo, and adding TLS lowers only the two it affects", async () => {
    renderHome({ me: null });
    const toggle = await screen.findByRole("button", { name: "Add TLS to Web app" });
    fireEvent.click(toggle); // a person took over: everything is shown, with TLS
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    const tryIt = within(document.getElementById("try")!);
    expect(tryIt.getByText(/TLS added to Web app/)).toBeTruthy();
    const rows = tryIt.getAllByRole("listitem").filter((li) => li.classList.contains("lp-finding"));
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
    expect(pause.getAttribute("aria-label")).toBe("Play motion");
    expect(document.querySelector(".lp")!.getAttribute("data-motion")).toBe("paused");
  });

  it("describes the demo diagram in words for people who cannot see it", async () => {
    renderHome({ me: null });
    const img = await screen.findByRole("img", { name: /Data flow diagram of a small shop/ });
    expect(img.getAttribute("aria-label")).toMatch(/plain HTTP \(flow f3\)/);
  });

  it("is also at /welcome for a signed-in person, who is offered the way back into the app", async () => {
    renderHome({ me: "analyst" }, "/welcome");
    expect(await screen.findByRole("heading", { level: 1, name: "Find the weak flow before it ships." })).toBeTruthy();
    const nav = screen.getByRole("navigation", { name: "Main" });
    expect(within(nav).getByRole("link", { name: "Open PolicyTwin" }).getAttribute("href")).toBe("/");
    expect(within(nav).queryByRole("link", { name: "Sign in" })).toBeNull();
  });

  it("lists the tools around the model, and links to the source code in a new tab without handing it this page", async () => {
    renderHome({ me: null });
    await screen.findByRole("heading", { level: 1 });
    const kit = within(screen.getByRole("heading", { name: "Around the model." }).closest("section")!);
    for (const name of ["Compare versions", "Threat table", "Score bands", "Sample models", "Import and export"]) expect(kit.getByText(name)).toBeTruthy();
    const source = screen.getByRole("link", { name: "Source code on GitHub" });
    expect(source.getAttribute("href")).toBe("https://github.com/Slothdemon22/info-sec-project");
    expect(source.getAttribute("rel")).toContain("noopener");
  });

  it("keeps the tape out of the way of screen readers and pointers", async () => {
    renderHome({ me: null });
    await screen.findByRole("heading", { level: 1 });
    for (const svg of document.querySelectorAll("svg.rb")) expect(svg.getAttribute("aria-hidden")).toBe("true");
  });
});

describe("the tape's curve", () => {
  it("runs smoothly through every point, starting at the first and ending at the last", () => {
    const d = smoothPath([[0, 0], [100, 50], [200, 0]]);
    expect(d.startsWith("M0 0 C")).toBe(true);
    expect(d.match(/C/g)).toHaveLength(2);
    expect(d.endsWith("200 0")).toBe(true);
    expect(smoothPath([[1, 1]])).toBe("");
  });
});
