import type { ConsultationsPage, DisplayStatus } from "@/lib/api/consultations";
import { ApiError, isApiErrorCode, type ApiErrorCode } from "@/lib/api/error";
import { LOGIN_PATH } from "@/lib/auth/routes";
import type { CreateConsultationInput } from "@/lib/schemas/consultations";

/** API-30: the list endpoints default to (and this UI uses) 20 rows per page. */
export const PAGE_SIZE = 20;

/** The list query built from the dashboard's UI state. */
export type ConsultationsQuery = {
  statuses: DisplayStatus[];
  limit: number;
  offset: number;
};

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/** Reads the API-20 `{ error: { code } }` envelope without trusting its shape. */
function readErrorCode(body: unknown): ApiErrorCode | null {
  if (typeof body !== "object" || body === null || !("error" in body)) {
    return null;
  }
  const error = body.error;
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }
  return isApiErrorCode(error.code) ? error.code : null;
}

/**
 * Checks the parts of the API-31 envelope the dashboard relies on. Row fields
 * are typed by ConsultationJson; this guard only prevents a malformed response
 * from reaching the render tree.
 */
function isConsultationsPage(value: unknown): value is ConsultationsPage {
  if (typeof value !== "object" || value === null) return false;
  if (!("data" in value) || !Array.isArray(value.data)) return false;
  if (!("pagination" in value)) return false;

  const pagination = value.pagination;
  if (typeof pagination !== "object" || pagination === null) return false;

  return (
    "limit" in pagination &&
    typeof pagination.limit === "number" &&
    "offset" in pagination &&
    typeof pagination.offset === "number" &&
    "hasMore" in pagination &&
    typeof pagination.hasMore === "boolean"
  );
}

/**
 * fetch() wrapper that turns transport failures into ApiError. A request that
 * was cancelled (AbortSignal) is re-thrown unchanged so TanStack Query can
 * recognise the cancellation instead of treating it as a failure.
 */
async function request(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError(0, "INTERNAL_ERROR");
  }
}

/**
 * Returns the parsed body for a successful response; otherwise throws ApiError
 * with the public API-20 code. An unauthenticated response also navigates to
 * the login page (a full navigation, which discards the Query cache) before
 * throwing, so an expired session cannot leave user data on screen.
 */
async function handleResponse(response: Response): Promise<unknown> {
  const body = await readJson(response);
  if (response.ok) return body;

  const code = readErrorCode(body) ?? "INTERNAL_ERROR";
  if (code === "UNAUTHENTICATED" && typeof window !== "undefined") {
    window.location.assign(LOGIN_PATH);
  }
  throw new ApiError(response.status, code);
}

/**
 * GET /api/consultations. The status filter is omitted entirely when nothing is
 * selected, which the API treats as "all statuses" (STU-02, API-32).
 */
export async function fetchConsultations(
  query: ConsultationsQuery,
  signal?: AbortSignal,
): Promise<ConsultationsPage> {
  const params = new URLSearchParams({
    limit: String(query.limit),
    offset: String(query.offset),
  });
  if (query.statuses.length > 0) {
    params.set("status", query.statuses.join(","));
  }

  const response = await request(`/api/consultations?${params.toString()}`, {
    signal,
    cache: "no-store",
  });
  const body = await handleResponse(response);

  if (!isConsultationsPage(body)) {
    throw new ApiError(response.status, "INTERNAL_ERROR");
  }
  return body;
}

/**
 * POST /api/consultations (BOOK-01). The server returns the created
 * consultation, but the list query is invalidated instead of copying that
 * response into state, so the body is not parsed here.
 */
export async function createConsultation(
  input: CreateConsultationInput,
): Promise<void> {
  const response = await request("/api/consultations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    cache: "no-store",
  });
  await handleResponse(response);
}

/** PATCH /api/consultations/{id}; the response body is not needed by the UI. */
async function patchConsultation(
  id: string,
  body: unknown,
): Promise<void> {
  const response = await request(
    `/api/consultations/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    },
  );
  await handleResponse(response);
}

/** Marks a past consultation complete, or a completed one not complete. */
export async function setConsultationCompleted(
  id: string,
  completed: boolean,
): Promise<void> {
  await patchConsultation(id, { completed });
}

/** Cancels an upcoming consultation. Cancellation is irreversible (CONS-03). */
export async function cancelConsultation(id: string): Promise<void> {
  await patchConsultation(id, { status: "cancelled" });
}

/** Reschedules an upcoming consultation to a new 15-minute slot (BOOK-06). */
export async function rescheduleConsultation(
  id: string,
  scheduledAt: string,
): Promise<void> {
  await patchConsultation(id, { scheduledAt });
}
