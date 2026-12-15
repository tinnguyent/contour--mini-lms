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
  | "SLOT_NOT_ALIGNED";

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
