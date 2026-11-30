/**
 * Owner: account 3. The one place the browser talks to the server.
 *  - Same-origin only: a path must start with "/api/", so the session cookie and CSRF token can
 *    never be sent anywhere else.
 *  - Sends the CSRF token on every state-changing request and refreshes it once if the server
 *    says it is stale.
 *  - Turns every failure (network, timeout, bad response, error body) into one ApiRequestError.
 */

export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly requestId?: string,
    public readonly details: string[] = [],
    /** Seconds to wait before trying again, from a 429 answer. */
    public readonly retryAfter?: number,
  ) {
    super(code);
    this.name = "ApiRequestError";
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ClientOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  /** Called when a request other than sign-in answers 401, meaning the session has ended. */
  onUnauthenticated?: () => void;
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** A 401 from these only means "not signed in", not "your session expired". */
const AUTH_PATHS = new Set(["/api/auth/login", "/api/auth/me", "/api/auth/logout"]);

const DEFAULT_CODES: Record<number, string> = {
  400: "VALIDATION_FAILED", 401: "UNAUTHENTICATED", 403: "FORBIDDEN", 404: "NOT_FOUND", 409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE", 415: "UNSUPPORTED_MEDIA", 429: "RATE_LIMITED",
};

export function assertSafePath(path: string): void {
  if (!path.startsWith("/api/") || path.includes("//") || /[\r\n\\]/.test(path)) {
    throw new TypeError("API paths must be relative and start with /api/");
  }
}

interface ErrorBody {
  error?: { code?: unknown; requestId?: unknown; details?: unknown };
}

export class ApiClient {
  private csrf: string | null = null;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  onUnauthenticated: (() => void) | undefined;

  constructor(options: ClientOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.onUnauthenticated = options.onUnauthenticated;
  }

  get csrfToken(): string | null {
    return this.csrf;
  }
  setCsrfToken(token: string | null): void {
    this.csrf = token;
  }

  async request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    assertSafePath(path);
    const m = method.toUpperCase();
    try {
      return await this.send<T>(m, path, body, signal);
    } catch (err) {
      // A stale CSRF token (for example after signing in from another tab) is refreshed once.
      if (err instanceof ApiRequestError && err.status === 403 && UNSAFE.has(m) && this.csrf && path !== "/api/auth/me") {
        const before = this.csrf;
        await this.send<unknown>("GET", "/api/auth/me").catch(() => undefined);
        if (this.csrf && this.csrf !== before) return this.send<T>(m, path, body, signal);
      }
      throw err;
    }
  }

  /** Fetches a file (a report). Returns the bytes and the file name the server suggested, if safe. */
  async download(path: string): Promise<{ blob: Blob; filename: string | null }> {
    const res = await this.fetchRaw("GET", path, undefined);
    const header = res.headers.get("content-disposition") ?? "";
    const match = /filename="([A-Za-z0-9._-]{1,100})"/.exec(header);
    return { blob: await res.blob(), filename: match?.[1] ?? null };
  }

  private async send<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const res = await this.fetchRaw(method, path, body, signal);
    if (res.status === 204) return undefined as T;
    let data: unknown;
    try {
      data = await res.json();
    } catch {
      throw new ApiRequestError("INVALID_RESPONSE", res.status, res.headers.get("x-request-id") ?? undefined);
    }
    if (path === "/api/auth/login" || path === "/api/auth/me" || path === "/api/auth/register") {
      const token = (data as { csrfToken?: unknown } | null)?.csrfToken;
      if (typeof token === "string") this.csrf = token;
    }
    if (path === "/api/auth/logout") this.csrf = null;
    return data as T;
  }

  private async fetchRaw(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    assertSafePath(path);
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (UNSAFE.has(method) && this.csrf) headers["X-CSRF-Token"] = this.csrf;

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.timeoutMs);
    signal?.addEventListener("abort", () => controller.abort(), { once: true });

    let res: Response;
    try {
      res = await this.fetchImpl(path, {
        method,
        headers,
        credentials: "same-origin",
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      throw new ApiRequestError(timedOut ? "TIMEOUT" : signal?.aborted ? "ABORTED" : "NETWORK", 0);
    } finally {
      clearTimeout(timer);
    }
    if (res.ok) return res;

    let parsed: ErrorBody = {};
    try {
      parsed = (await res.json()) as ErrorBody;
    } catch {
      // Not JSON: fall back to a code chosen from the status.
    }
    const err = parsed.error ?? {};
    const code = typeof err.code === "string" ? err.code : DEFAULT_CODES[res.status] ?? "INTERNAL";
    const details = Array.isArray(err.details) ? err.details.filter((d): d is string => typeof d === "string") : [];
    const retry = Number(res.headers.get("retry-after"));
    const apiError = new ApiRequestError(
      code, res.status,
      typeof err.requestId === "string" ? err.requestId : res.headers.get("x-request-id") ?? undefined,
      details,
      Number.isFinite(retry) && retry > 0 ? Math.ceil(retry) : undefined,
    );
    if (res.status === 401 && !AUTH_PATHS.has(path)) {
      this.csrf = null;
      this.onUnauthenticated?.();
    }
    throw apiError;
  }
}

export function formatDuration(seconds: number): string {
  if (seconds < 90) return `${seconds} second${seconds === 1 ? "" : "s"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minutes`;
}

/** A sentence a person can act on. Never shows server internals, only a request id for support. */
export function friendlyMessage(err: unknown): string {
  if (!(err instanceof ApiRequestError)) return "Something unexpected happened. Please try again.";
  switch (err.code) {
    case "VALIDATION_FAILED": return "Some of the information is not valid.";
    case "UNAUTHENTICATED": return "Please sign in again.";
    case "FORBIDDEN": return "You are not allowed to do that.";
    case "NOT_FOUND": return "That item no longer exists.";
    case "CONFLICT": return "That clashes with the current state. Refresh and try again.";
    case "PAYLOAD_TOO_LARGE": return "That is too large to send.";
    case "UNSUPPORTED_MEDIA": return "That kind of file is not supported.";
    case "RATE_LIMITED": return err.retryAfter ? `Too many attempts. Try again in ${formatDuration(err.retryAfter)}.` : "Too many attempts. Try again shortly.";
    case "NETWORK": return "Cannot reach the server. Check your connection and try again.";
    case "TIMEOUT": return "The server took too long to answer. Try again.";
    case "ABORTED": return "The request was cancelled.";
    default: return err.requestId ? `Something went wrong on the server. If it keeps happening, quote request ${err.requestId}.` : "Something went wrong on the server.";
  }
}
