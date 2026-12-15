// The one API-20 error shape, produced by this one helper so every Route
// Handler returns identical JSON: { "error": { "code", "message", "details"? } }.

export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "SLOT_TAKEN"
  | "INVALID_STATE"
  | "SLOT_IN_PAST"
  | "SLOT_NOT_ALIGNED"
  | "INTERNAL_ERROR";

/**
 * The one code -> user-facing message map (T9, STU-07). Server and client code
 * share it, so a new ApiErrorCode cannot reach the UI without a message: the
 * `satisfies` clause turns a missing entry into a type error. Messages never
 * contain SQL, table, constraint or stack details (API-23).
 */
export const API_ERROR_MESSAGES = {
  VALIDATION_ERROR:
    "Some of the details you entered are invalid. Please review them and try again.",
  UNAUTHENTICATED: "Your session has expired. Please sign in again.",
  FORBIDDEN: "You do not have permission to do that.",
  NOT_FOUND: "That consultation could not be found.",
  SLOT_TAKEN: "You already have a consultation at this time.",
  INVALID_STATE:
    "This action is not allowed for the consultation's current status.",
  SLOT_IN_PAST: "Choose a time in the future.",
  SLOT_NOT_ALIGNED: "Choose a time on a 15-minute slot.",
  INTERNAL_ERROR: "Something went wrong. Please try again.",
} satisfies Record<ApiErrorCode, string>;

export function apiErrorMessage(code: ApiErrorCode): string {
  return API_ERROR_MESSAGES[code];
}

/** True when a value is one of the public API-20 codes (used when parsing). */
export function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === "string" && Object.hasOwn(API_ERROR_MESSAGES, value);
}

/**
 * An error raised by the browser side of the API layer, carrying the HTTP
 * status and the public API-20 code so callers can render apiErrorMessage(code).
 * Its `message` is diagnostic only and is never shown to the user.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(status: number, code: ApiErrorCode) {
    super(`API request failed with status ${status} (${code})`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function errorResponse(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: unknown,
): Response {
  const body: {
    error: { code: ApiErrorCode; message: string; details?: unknown };
  } = { error: { code, message } };

  if (details !== undefined) {
    body.error.details = details;
  }

  return Response.json(body, { status });
}

/**
 * A business-rule error thrown by lib/services so Route Handlers stay thin.
 * The handler maps it to `errorResponse(status, code, message)`; `code` is a
 * public API-20 code and `message` is safe to show to the client (it is never a
 * database message, SQL, table or constraint name).
 */
export class ServiceError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;

  constructor(
    status: number,
    code: ApiErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "ServiceError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
