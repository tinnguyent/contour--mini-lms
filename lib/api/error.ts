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
