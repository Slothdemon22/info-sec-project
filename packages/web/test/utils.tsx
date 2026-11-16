import type { ReactElement } from "react";
import { MemoryRouter } from "react-router-dom";
import { render } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { vi } from "vitest";
import type { Permission, Role } from "@policytwin/shared";
import { ApiRequestError, type Endpoints } from "../src/api";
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
export function fakeAuthApi(options: { me?: Role | null | Error; login?: Role | Error; logout?: Error } = {}) {
  const session = (role: Role) => ({ username: `${role}-user`, role, csrfToken: "TOKEN" });
  const me = options.me === undefined ? null : options.me;
  const auth = {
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
