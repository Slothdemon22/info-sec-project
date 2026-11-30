import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Permission, Role } from "@policytwin/shared";
import { ApiRequestError, type ApiClient, type Endpoints } from "./api";
import { useApi } from "./api/context";

/**
 * Owner: account 3. Who is signed in. The server owns the session (an HttpOnly cookie); this keeps
 * only what the screens need: the username, the role and the permissions the server reported.
 * Hiding a button is a convenience; the server still checks every request.
 */

export interface User {
  username: string;
  role: Role;
  email: string | null;
  notifyEmail: boolean;
}

export type AuthStatus = "loading" | "signedOut" | "signedIn";

export interface AuthState {
  status: AuthStatus;
  user: User | null;
  permissions: readonly Permission[];
  /** A message for the sign-in screen, for example "Your session ended". */
  notice: string | null;
  has: (permission: Permission) => boolean;
  login: (username: string, password: string, botCheckToken?: string) => Promise<void>;
  /** The Cloudflare Turnstile site key, or null when the bot check is off. `ready` is false until the server has answered. */
  botCheck: { siteKey: string | null; ready: boolean };
  /** True when the server can send email (so the settings and the test button make sense). */
  emailEnabled: boolean;
  /** True when people may ask for an account themselves. */
  signupEnabled: boolean;
  /** How: an approval request, an access code that opens the account at once, or either. */
  signupMode: "off" | "approval" | "code" | "both";
  /** Asks for an account. With a right access code the account is open and the person is signed in at once. */
  register: (input: { username: string; password: string; email?: string; code?: string; turnstileToken?: string }) => Promise<"pending" | "active">;
  /** Saves the person's own address and notification choice, and updates what the screens show. */
  updateEmail: (change: { email?: string | null; notifyEmail?: boolean }) => Promise<void>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  clearNotice: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export const SESSION_ENDED = "Your session ended. Please sign in again.";
export const SERVER_UNREACHABLE = "Cannot reach the server. Check your connection and try again.";
export const PASSWORD_CHANGED = "Your password was changed. Please sign in again.";

export function AuthProvider({ children, api: apiProp, client: clientProp }: { children: ReactNode; api?: Endpoints; client?: ApiClient }) {
  const context = useApi();
  const api = apiProp ?? context.api;
  const client = clientProp ?? context.client;
  const [status, setStatus] = useState<AuthStatus>("loading");
  const [user, setUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<readonly Permission[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [emailEnabled, setEmailEnabled] = useState(false);
  const [signupMode, setSignupMode] = useState<"off" | "approval" | "code" | "both">("off");
  const [botCheck, setBotCheck] = useState<{ siteKey: string | null; ready: boolean }>({ siteKey: null, ready: false });

  const signedOut = useCallback((message: string | null) => {
    setUser(null);
    setPermissions([]);
    setStatus("signedOut");
    setNotice(message);
  }, []);

  const signedIn = useCallback(async (session: { username: string; role: Role; email?: string | null; notifyEmail?: boolean }) => {
    const granted = await api.auth.permissions();
    setUser({ username: session.username, role: session.role, email: session.email ?? null, notifyEmail: session.notifyEmail ?? true });
    setPermissions(granted.permissions);
    setStatus("signedIn");
    setNotice(null);
  }, [api]);

  // A request that answers 401 while signed in means the session ended (idle or absolute timeout).
  useEffect(() => {
    client.onUnauthenticated = () => signedOut(SESSION_ENDED);
    return () => {
      client.onUnauthenticated = undefined;
    };
  }, [client, signedOut]);

  // On start, ask the server whether the cookie still holds a valid session.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const session = await api.auth.me();
        if (!cancelled) await signedIn(session);
      } catch (err) {
        if (cancelled) return;
        const unreachable = err instanceof ApiRequestError && (err.code === "NETWORK" || err.code === "TIMEOUT");
        signedOut(unreachable ? SERVER_UNREACHABLE : null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, signedIn, signedOut]);

  // Whether the sign-in page must show the bot check. If the question cannot be answered, show none:
  // the server still refuses a sign-in that needs a token, and the person is told so.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const config = await api.auth.config();
        if (!cancelled) {
          setBotCheck({ siteKey: config.turnstileSiteKey, ready: true });
          setEmailEnabled(config.emailEnabled === true);
          setSignupMode(config.signupMode ?? (config.signupEnabled === true ? "approval" : "off"));
        }
      } catch {
        if (!cancelled) setBotCheck({ siteKey: null, ready: true });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      user,
      permissions,
      notice,
      has: (permission) => permissions.includes(permission),
      botCheck,
      emailEnabled,
      signupEnabled: signupMode !== "off",
      signupMode,
      async register(input) {
        const result = await api.auth.register(input);
        if (result.status === "active") {
          await signedIn(result);
          return "active";
        }
        return "pending";
      },
      async updateEmail(change) {
        const saved = await api.auth.setEmail(change);
        setUser((u) => (u ? { ...u, email: saved.email, notifyEmail: saved.notifyEmail } : u));
      },
      async login(username, password, botCheckToken) {
        await signedIn(await (botCheckToken ? api.auth.login(username, password, botCheckToken) : api.auth.login(username, password)));
      },
      async logout() {
        await api.auth.logout().catch(() => undefined); // signed out locally even if the server cannot be reached
        client.setCsrfToken(null);
        signedOut(null);
      },
      async changePassword(currentPassword, newPassword) {
        await api.auth.changePassword(currentPassword, newPassword);
        client.setCsrfToken(null); // the server ended every session, including this one
        signedOut(PASSWORD_CHANGED);
      },
      clearNotice: () => setNotice(null),
    }),
    [status, user, permissions, notice, botCheck, emailEnabled, signupMode, api, client, signedIn, signedOut],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
