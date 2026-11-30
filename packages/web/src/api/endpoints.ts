import type { ArchitectureModel, Role, RiskThresholds } from "@policytwin/shared";
import { ApiClient } from "./client";
import type {
  AnalysisRun, AnalysisRunSummary, AuditEventView, Comparison, ConfigResponse, ImportResponse, ModelDetail, ModelSummary,
  PermissionsResponse, PublicUser, RegisterResponse, ReviewDetail, ReviewInfo, Session, VersionDetail, VersionInfo,
} from "./types";

/** Owner: account 3. One typed function per server endpoint. Ids are always URL-encoded. */

const id = encodeURIComponent;
const qs = (params: Record<string, string | number | undefined>): string => {
  const parts = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  return parts.length > 0 ? `?${parts.join("&")}` : "";
};

export function createEndpoints(c: ApiClient) {
  return {
    auth: {
      /** What the sign-in page needs before anyone is signed in. Only public values. */
      config: () => c.request<{ turnstileSiteKey: string | null; emailEnabled?: boolean; signupEnabled?: boolean; signupMode?: "off" | "approval" | "code" | "both" }>("GET", "/api/auth/config"),
      login: (username: string, password: string, turnstileToken?: string) =>
        c.request<Session>("POST", "/api/auth/login", turnstileToken ? { username, password, turnstileToken } : { username, password }),
      me: () => c.request<Session>("GET", "/api/auth/me"),
      /** Asks for an account. It starts closed and read-only until an administrator approves it. */
      register: (input: { username: string; password: string; email?: string; code?: string; turnstileToken?: string }) =>
        c.request<RegisterResponse>("POST", "/api/auth/register", input),
      /** Your own email address and whether you want notifications. `email: null` removes the address. */
      setEmail: (change: { email?: string | null; notifyEmail?: boolean }) =>
        c.request<{ email: string | null; notifyEmail: boolean }>("PUT", "/api/auth/email", change),
      testEmail: () => c.request<{ status: string }>("POST", "/api/auth/email/test", {}),
      logout: () => c.request<{ status: string }>("POST", "/api/auth/logout"),
      permissions: () => c.request<PermissionsResponse>("GET", "/api/auth/permissions"),
      changePassword: (currentPassword: string, newPassword: string) =>
        c.request<{ status: string }>("POST", "/api/auth/password", { currentPassword, newPassword }),
    },
    models: {
      list: (limit = 50, offset = 0) => c.request<{ models: ModelSummary[] }>("GET", `/api/models${qs({ limit, offset })}`),
      create: (name: string, body?: ArchitectureModel) => c.request<ModelSummary>("POST", "/api/models", { name, body }),
      /** Uploads a model file's parsed JSON. `filename` is checked by the server to be a plain .json name. */
      import: (model: unknown, options: { name?: string; filename?: string } = {}) =>
        c.request<ImportResponse>("POST", `/api/models/import${qs(options)}`, model),
      get: (modelId: string) => c.request<ModelDetail>("GET", `/api/models/${id(modelId)}`),
      rename: (modelId: string, name: string) => c.request<ModelSummary>("PATCH", `/api/models/${id(modelId)}`, { name }),
      saveBody: (modelId: string, body: ArchitectureModel) => c.request<ModelDetail>("PUT", `/api/models/${id(modelId)}/body`, { body }),
      remove: (modelId: string) => c.request<{ status: string }>("DELETE", `/api/models/${id(modelId)}`),
    },
    versions: {
      list: (modelId: string) => c.request<{ versions: VersionInfo[] }>("GET", `/api/models/${id(modelId)}/versions`),
      get: (modelId: string, version: number) => c.request<VersionDetail>("GET", `/api/models/${id(modelId)}/versions/${version}`),
      create: (modelId: string, body?: ArchitectureModel) => c.request<VersionInfo>("POST", `/api/models/${id(modelId)}/versions`, body ? { body } : {}),
      compare: (modelId: string, from: number, to: number) => c.request<Comparison>("GET", `/api/models/${id(modelId)}/compare${qs({ from, to })}`),
    },
    analysis: {
      run: (modelId: string, version?: number) => c.request<AnalysisRun>("POST", `/api/models/${id(modelId)}/analysis`, version ? { version } : {}),
      list: (modelId: string, options: { version?: number; limit?: number; offset?: number } = {}) =>
        c.request<{ analyses: AnalysisRunSummary[] }>("GET", `/api/models/${id(modelId)}/analyses${qs(options)}`),
      get: (runId: string) => c.request<AnalysisRun>("GET", `/api/analyses/${id(runId)}`),
      reproduce: (runId: string) => c.request<{ reproducible: boolean; reason: string }>("GET", `/api/analyses/${id(runId)}/reproduce`),
    },
    reviews: {
      list: (options: { status?: string; limit?: number; offset?: number } = {}) => c.request<{ reviews: ReviewInfo[] }>("GET", `/api/reviews${qs(options)}`),
      get: (reviewId: string) => c.request<ReviewDetail>("GET", `/api/reviews/${id(reviewId)}`),
      submit: (modelId: string, version: number) => c.request<ReviewInfo>("POST", `/api/models/${id(modelId)}/versions/${version}/submit`, { confirm: true }),
      decide: (reviewId: string, decision: "approve" | "reject", comment?: string) =>
        c.request<ReviewInfo>("POST", `/api/reviews/${id(reviewId)}/decision`, { decision, comment, confirm: true }),
    },
    reports: {
      download: (modelId: string, version: number, format: "json" | "md") =>
        c.download(`/api/models/${id(modelId)}/versions/${version}/report${qs({ format })}`),
    },
    config: {
      get: () => c.request<ConfigResponse>("GET", "/api/config"),
      setThresholds: (t: RiskThresholds) => c.request<ConfigResponse & { changed: boolean }>("PUT", "/api/config/risk-thresholds", t),
      setDisabledRules: (rules: string[]) => c.request<ConfigResponse & { changed: boolean }>("PUT", "/api/config/disabled-rules", { rules }),
    },
    audit: {
      list: (options: { limit?: number; before?: number; action?: string; outcome?: string; actor?: string } = {}) =>
        c.request<{ events: AuditEventView[]; nextBefore: number | null }>("GET", `/api/audit${qs(options)}`),
      verify: () => c.request<{ intact: boolean; brokenAt: number | null; events: number; checkedAt: string }>("GET", "/api/audit/verify"),
    },
    users: {
      list: () => c.request<{ users: PublicUser[] }>("GET", "/api/users"),
      create: (username: string, password: string, role: Role, email?: string) =>
        c.request<PublicUser>("POST", "/api/users", email ? { username, password, role, email } : { username, password, role }),
      update: (userId: string, change: { role?: Role; disabled?: boolean; email?: string | null; notifyEmail?: boolean; approved?: true }) => c.request<PublicUser>("PATCH", `/api/users/${id(userId)}`, change),
      resetPassword: (userId: string, password: string) => c.request<{ status: string }>("POST", `/api/users/${id(userId)}/password`, { password }),
    },
  };
}

export type Endpoints = ReturnType<typeof createEndpoints>;
