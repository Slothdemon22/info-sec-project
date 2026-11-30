import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { render } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { vi } from "vitest";
import type { Permission, Role } from "@policytwin/shared";
import { ApiClient, ApiRequestError, type Endpoints, type ModelDetail, type ModelSummary } from "../src/api";
import { ApiProvider } from "../src/api/context";
import { AuthProvider } from "../src/auth";
import { theme } from "../src/theme";

type Route = string | { pathname: string; state?: unknown };

/** Renders a component inside the app theme and an in-memory router. */
export function renderUi(ui: ReactElement, route: Route = "/") {
  return render(
    <MantineProvider theme={theme} env="test">
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </MantineProvider>,
  );
}

export const PERMISSIONS_BY_ROLE: Record<Role, Permission[]> = {
  admin: ["model:read", "model:write", "analysis:run", "report:export", "review:decide", "config:write", "audit:read", "user:manage"],
  analyst: ["model:read", "model:write", "analysis:run", "report:export", "review:submit"],
  viewer: ["model:read"],
};

export const unauthenticated = () => new ApiRequestError("UNAUTHENTICATED", 401);

/**
 * A fake server for the sign-in calls. `me` says who is signed in: a role, or null for nobody.
 * Every function is a spy, so tests can check what was called.
 */
export function fakeAuthApi(options: { me?: Role | null | Error; login?: Role | Error; logout?: Error; siteKey?: string | null; emailEnabled?: boolean; email?: string | null; signupEnabled?: boolean; signupMode?: "off" | "approval" | "code" | "both" } = {}) {
  const session = (role: Role) => ({ username: `${role}-user`, role, csrfToken: "TOKEN", email: options.email ?? null, notifyEmail: true });
  const me = options.me === undefined ? null : options.me;
  const auth = {
    config: vi.fn(async () => ({ turnstileSiteKey: options.siteKey ?? null, emailEnabled: options.emailEnabled ?? false, signupEnabled: options.signupEnabled ?? (options.signupMode !== undefined && options.signupMode !== "off"), signupMode: options.signupMode ?? (options.signupEnabled ? "approval" : "off") })),
    register: vi.fn(async () => ({ status: "pending" })),
    setEmail: vi.fn(async (change: { email?: string | null; notifyEmail?: boolean }) => ({ email: change.email ?? null, notifyEmail: change.notifyEmail ?? true })),
    testEmail: vi.fn(async () => ({ status: "sent" })),
    me: vi.fn(async () => {
      if (me instanceof Error) throw me;
      if (me === null) throw unauthenticated();
      return session(me);
    }),
    login: vi.fn(async (username: string) => {
      if (options.login instanceof Error) throw options.login;
      return { ...session(options.login ?? "analyst"), username };
    }),
    logout: vi.fn(async () => {
      if (options.logout) throw options.logout;
      return { status: "ok" };
    }),
    permissions: vi.fn(async () => {
      const role = typeof me === "string" ? me : typeof options.login === "string" ? options.login : "analyst";
      return { role, permissions: PERMISSIONS_BY_ROLE[role] };
    }),
    changePassword: vi.fn(async () => ({ status: "ok" })),
  };
  return { auth, endpoints: { auth } as unknown as Endpoints };
}

export const summary = (over: Partial<ModelSummary> = {}): ModelSummary => ({
  id: "m1", name: "Alpha", owner: "analyst-user", ownerId: "u1", latestVersion: 1, latestStatus: "draft",
  createdAt: "2026-11-16T10:00:00.000Z", updatedAt: "2026-11-16T12:00:00.000Z", ...over,
});

export const detail = (over: Partial<ModelDetail> = {}): ModelDetail => ({
  ...summary(),
  body: { name: "Alpha", components: [], boundaries: [], flows: [] },
  ...over,
});

/**
 * Renders a screen as a signed-in user of the given role, talking to a fake server. `api` holds
 * only the groups the screen under test uses (for example `{ models: { list: vi.fn() } }`).
 */
export function renderWithApp(ui: ReactElement, options: { api?: Record<string, unknown>; role?: Role; route?: Route } = {}) {
  const fake = fakeAuthApi({ me: options.role ?? "analyst" });
  const endpoints = { auth: fake.auth, ...options.api } as unknown as Endpoints;
  const client = new ApiClient();
  const result = renderUi(
    <ApiProvider api={endpoints} client={client}>
      <AuthProvider>{ui}</AuthProvider>
    </ApiProvider>,
    options.route ?? "/",
  );
  return { ...result, client, endpoints };
}
