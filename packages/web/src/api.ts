/** Owner: account 3. Thin fetch wrapper; the server returns stable error codes, never details. */
export class ApiRequestError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
  ) {
    super(code);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...init.headers },
  });
  if (!res.ok) {
    let code = "INTERNAL";
    try {
      const body = (await res.json()) as { error?: { code?: string } };
      code = body.error?.code ?? code;
    } catch {
      // Non-JSON error body: keep the generic code.
    }
    throw new ApiRequestError(code, res.status);
  }
  return (await res.json()) as T;
}
