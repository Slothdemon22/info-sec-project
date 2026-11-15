import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import type { Role } from "@policytwin/shared";
import { api } from "./api";

export interface User {
  username: string;
  role: Role;
  /** True only in dev preview mode: no server session exists, so API calls will be refused. */
  preview: boolean;
}

interface AuthState {
  user: User | null;
  login: (username: string, password: string) => Promise<void>;
  previewAs: (role: Role) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);

  const value = useMemo<AuthState>(
    () => ({
      user,
      // Real sign-in. The endpoint is implemented by account 1; until then this fails safely.
      async login(username, password) {
        const res = await api<{ username: string; role: Role }>("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ username, password }),
        });
        setUser({ username: res.username, role: res.role, preview: false });
      },
      previewAs(role) {
        if (import.meta.env.DEV) setUser({ username: `preview-${role}`, role, preview: true });
      },
      logout() {
        void api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
        setUser(null);
      },
    }),
    [user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
