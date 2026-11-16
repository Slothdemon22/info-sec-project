// @vitest-environment jsdom
import "./setup";
import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider } from "../src/auth";
import { RequireAuth, RequirePermission } from "../src/components/guards";
import { fakeAuthApi, renderUi } from "./utils";

function LoginStub() {
  const location = useLocation();
  return <p>login page, came from {String((location.state as { from?: string } | null)?.from)}</p>;
}

function renderApp(options: Parameters<typeof fakeAuthApi>[0], route: string) {
  renderUi(
    <AuthProvider api={fakeAuthApi(options).endpoints}>
      <Routes>
        <Route path="/login" element={<LoginStub />} />
        <Route path="/secret" element={<RequireAuth><p>secret content</p></RequireAuth>} />
        <Route path="/admin" element={<RequireAuth><RequirePermission permission="audit:read"><p>admin content</p></RequirePermission></RequireAuth>} />
      </Routes>
    </AuthProvider>,
    route,
  );
}

describe("RequireAuth", () => {
  it("shows a loading indicator while the session is being checked", () => {
    renderApp({ me: "analyst" }, "/secret");
    expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
    expect(screen.queryByText("secret content")).toBeNull();
  });

  it("sends a signed-out visitor to sign in and remembers where they were going", async () => {
    renderApp({ me: null }, "/secret?tab=2");
    await waitFor(() => expect(screen.getByText(/login page/)).toBeTruthy());
    expect(screen.getByText("login page, came from /secret?tab=2")).toBeTruthy();
    expect(screen.queryByText("secret content")).toBeNull();
  });

  it("shows the page to a signed-in user", async () => {
    renderApp({ me: "viewer" }, "/secret");
    await waitFor(() => expect(screen.getByText("secret content")).toBeTruthy());
  });
});

describe("RequirePermission", () => {
  it("lets an administrator in", async () => {
    renderApp({ me: "admin" }, "/admin");
    await waitFor(() => expect(screen.getByText("admin content")).toBeTruthy());
  });

  it("tells a viewer or an analyst they have no access, without showing the page", async () => {
    for (const role of ["viewer", "analyst"] as const) {
      const { unmount } = (() => {
        renderApp({ me: role }, "/admin");
        return { unmount: () => undefined };
      })();
      await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));
      expect(screen.getAllByText("You do not have access to this page").length).toBeGreaterThan(0);
      expect(screen.queryByText("admin content")).toBeNull();
      unmount();
      document.body.innerHTML = "";
    }
  });

  it("offers a way back", async () => {
    renderApp({ me: "viewer" }, "/admin");
    await waitFor(() => expect(screen.getByRole("link", { name: "Back to the start" })).toBeTruthy());
  });
});
