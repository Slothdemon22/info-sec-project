/** Stable error codes. Messages are generic; details go to the audit log, not the client. */
export const ERROR_CODES = {
  VALIDATION_FAILED: { status: 400, message: "The request was not valid." },
  UNAUTHENTICATED: { status: 401, message: "Authentication required." },
  FORBIDDEN: { status: 403, message: "Access denied." },
  NOT_FOUND: { status: 404, message: "Resource not found." },
  CONFLICT: { status: 409, message: "The request conflicts with the current state." },
  PAYLOAD_TOO_LARGE: { status: 413, message: "The request is too large." },
  UNSUPPORTED_MEDIA: { status: 415, message: "Unsupported content type." },
  RATE_LIMITED: { status: 429, message: "Too many requests. Try again later." },
  INTERNAL: { status: 500, message: "An internal error occurred." },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ApiError {
  error: {
    code: ErrorCode;
    message: string;
    requestId?: string;
    /** Field-level hints for validation errors (paths and rule names, never submitted values). */
    details?: string[];
  };
}

export function apiError(code: ErrorCode, requestId?: string, details?: string[]): ApiError {
  return {
    error: {
      code,
      message: ERROR_CODES[code].message,
      requestId,
      ...(details && details.length > 0 ? { details } : {}),
    },
  };
}
