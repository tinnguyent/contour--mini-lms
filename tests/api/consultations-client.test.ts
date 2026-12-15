import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LOGIN_PATH } from "@/lib/auth/routes";
import {
  PAGE_SIZE,
  cancelConsultation,
  createConsultation,
  fetchAdminConsultations,
  fetchConsultations,
  rescheduleConsultation,
  setConsultationCompleted,
} from "@/lib/api/consultations-client";

const PAGE_BODY = {
  data: [],
  pagination: { limit: 20, offset: 0, hasMore: false },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(code: string, status: number): Response {
  return jsonResponse(
    { error: { code, message: "ignored by the client" } },
    status,
  );
}

/** A minimal browser-like window for the 401 redirect path. */
function stubWindow(): { assign: ReturnType<typeof vi.fn> } {
  const assign = vi.fn();
  vi.stubGlobal("window", { location: { assign } });
  return { assign };
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchConsultations (GET /api/consultations)", () => {
  it("builds the query string from the UI state and returns the page", async () => {
    fetchMock.mockResolvedValue(jsonResponse(PAGE_BODY));

    const page = await fetchConsultations({
      statuses: ["upcoming", "cancelled"],
      limit: PAGE_SIZE,
      offset: 20,
    });

    expect(page).toEqual(PAGE_BODY);
    const url = new URL(String(fetchMock.mock.calls[0][0]), "http://x");
    expect(url.pathname).toBe("/api/consultations");
    expect(url.searchParams.get("limit")).toBe("20");
    expect(url.searchParams.get("offset")).toBe("20");
    expect(url.searchParams.get("status")).toBe("upcoming,cancelled");
  });

  it("omits the status parameter when no filter is selected (STU-02)", async () => {
    fetchMock.mockResolvedValue(jsonResponse(PAGE_BODY));

    await fetchConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 });

    const url = new URL(String(fetchMock.mock.calls[0][0]), "http://x");
    expect(url.searchParams.has("status")).toBe(false);
  });

  it("forwards the AbortSignal and disables HTTP caching", async () => {
    fetchMock.mockResolvedValue(jsonResponse(PAGE_BODY));
    const controller = new AbortController();

    await fetchConsultations(
      { statuses: [], limit: PAGE_SIZE, offset: 0 },
      controller.signal,
    );

    const init = fetchMock.mock.calls[0][1];
    expect(init.signal).toBe(controller.signal);
    expect(init.cache).toBe("no-store");
  });

  it("rethrows an aborted request unchanged so TanStack Query sees the cancellation", async () => {
    const abortError = new Error("The operation was aborted.");
    abortError.name = "AbortError";
    fetchMock.mockRejectedValue(abortError);
    const controller = new AbortController();
    controller.abort();

    await expect(
      fetchConsultations(
        { statuses: [], limit: PAGE_SIZE, offset: 0 },
        controller.signal,
      ),
    ).rejects.toBe(abortError);
  });

  it("maps a network failure to a generic ApiError (API-23)", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(
      fetchConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("maps an API-20 error body to the public code", async () => {
    fetchMock.mockResolvedValue(errorResponse("VALIDATION_ERROR", 400));

    await expect(
      fetchConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ status: 400, code: "VALIDATION_ERROR" });
  });

  it("falls back to INTERNAL_ERROR for a non-JSON error body", async () => {
    fetchMock.mockResolvedValue(
      new Response("<html>oops</html>", { status: 500 }),
    );

    await expect(
      fetchConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ status: 500, code: "INTERNAL_ERROR" });
  });

  it("rejects a malformed success body instead of leaking it to the UI", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ unexpected: true }));

    await expect(
      fetchConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("redirects to the login page on an unauthenticated response", async () => {
    const { assign } = stubWindow();
    fetchMock.mockResolvedValue(errorResponse("UNAUTHENTICATED", 401));

    await expect(
      fetchConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(assign).toHaveBeenCalledWith(LOGIN_PATH);
  });
});

describe("consultation mutations (PATCH /api/consultations/{id})", () => {
  const ID = "00000000-0000-4000-8000-000000000101";

  it("completes a consultation with a JSON PATCH body", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: ID }, 200));

    await setConsultationCompleted(ID, true);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`/api/consultations/${ID}`);
    expect(init.method).toBe("PATCH");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual({ completed: true });
  });

  it("uncompletes a consultation with completed: false", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: ID }, 200));

    await setConsultationCompleted(ID, false);

    const init = fetchMock.mock.calls[0][1];
    expect(JSON.parse(String(init.body))).toEqual({ completed: false });
  });

  it("cancels a consultation with the cancel body (API-10)", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: ID }, 200));

    await cancelConsultation(ID);

    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ status: "cancelled" });
  });

  it("surfaces the lifecycle code from a rejected mutation", async () => {
    fetchMock.mockResolvedValue(errorResponse("INVALID_STATE", 409));

    await expect(setConsultationCompleted(ID, true)).rejects.toMatchObject({
      status: 409,
      code: "INVALID_STATE",
    });
  });
});

describe("createConsultation (POST /api/consultations)", () => {
  const INPUT = {
    firstName: "Alice",
    lastName: "Nguyen",
    reason: "Course selection",
    scheduledAt: "2030-01-01T10:00:00.000Z",
  };

  it("posts the validated payload as JSON without HTTP caching", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: "created" }, 201));

    await createConsultation(INPUT);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("/api/consultations");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/json" });
    expect(JSON.parse(String(init.body))).toEqual(INPUT);
    expect(init.cache).toBe("no-store");
  });

  it("maps a slot conflict to SLOT_TAKEN", async () => {
    fetchMock.mockResolvedValue(errorResponse("SLOT_TAKEN", 409));

    await expect(createConsultation(INPUT)).rejects.toMatchObject({
      status: 409,
      code: "SLOT_TAKEN",
    });
  });
});

describe("rescheduleConsultation (PATCH /api/consultations/{id})", () => {
  const ID = "00000000-0000-4000-8000-000000000101";
  const ISO = "2030-01-02T10:00:00.000Z";

  it("sends scheduledAt as the only PATCH field", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: ID }, 200));

    await rescheduleConsultation(ID, ISO);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(`/api/consultations/${ID}`);
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(String(init.body))).toEqual({ scheduledAt: ISO });
  });

  it("surfaces a past/alignment rejection", async () => {
    fetchMock.mockResolvedValue(errorResponse("SLOT_IN_PAST", 422));

    await expect(rescheduleConsultation(ID, ISO)).rejects.toMatchObject({
      status: 422,
      code: "SLOT_IN_PAST",
    });
  });
});
describe("fetchAdminConsultations (GET /api/admin/consultations)", () => {
  const STUDENT_ID = "00000000-0000-0000-0000-00000000000a";

  /** An API-11 admin item: the consultation plus the embedded student. */
  function adminRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "00000000-0000-4000-8000-000000000101",
      firstName: "Alice",
      lastName: "Nguyen",
      reason: "Course selection",
      scheduledAt: "2027-12-15T14:00:00+00:00",
      status: "scheduled",
      completedAt: null,
      displayStatus: "upcoming",
      createdAt: "2026-12-15T10:00:00+00:00",
      student: { id: STUDENT_ID, email: "student.a@example.com" },
      ...overrides,
    };
  }

  function pageBody(data: unknown[], offset = 0, hasMore = false) {
    return { data, pagination: { limit: PAGE_SIZE, offset, hasMore } };
  }

  it("builds the admin query string and returns the page", async () => {
    const body = pageBody([adminRow()]);
    fetchMock.mockResolvedValue(jsonResponse(body));

    const page = await fetchAdminConsultations({
      statuses: ["upcoming", "cancelled"],
      limit: PAGE_SIZE,
      offset: 20,
    });

    expect(page).toEqual(body);
    const url = new URL(String(fetchMock.mock.calls[0][0]), "http://x");
    expect(url.pathname).toBe("/api/admin/consultations");
    expect(url.searchParams.get("limit")).toBe("20");
    expect(url.searchParams.get("offset")).toBe("20");
    expect(url.searchParams.get("status")).toBe("upcoming,cancelled");
  });

  it("omits the status parameter when no filter is selected (ADM-04)", async () => {
    fetchMock.mockResolvedValue(jsonResponse(pageBody([])));

    await fetchAdminConsultations({
      statuses: [],
      limit: PAGE_SIZE,
      offset: 0,
    });

    const url = new URL(String(fetchMock.mock.calls[0][0]), "http://x");
    expect(url.searchParams.has("status")).toBe(false);
  });

  it("forwards the AbortSignal and disables HTTP caching", async () => {
    fetchMock.mockResolvedValue(jsonResponse(pageBody([])));
    const controller = new AbortController();

    await fetchAdminConsultations(
      { statuses: [], limit: PAGE_SIZE, offset: 0 },
      controller.signal,
    );

    const init = fetchMock.mock.calls[0][1];
    expect(init.signal).toBe(controller.signal);
    expect(init.cache).toBe("no-store");
  });

  it("maps a forbidden response to FORBIDDEN without navigating (API-05)", async () => {
    const { assign } = stubWindow();
    fetchMock.mockResolvedValue(errorResponse("FORBIDDEN", 403));

    await expect(
      fetchAdminConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(assign).not.toHaveBeenCalled();
  });

  it("redirects to the login page on an unauthenticated response", async () => {
    const { assign } = stubWindow();
    fetchMock.mockResolvedValue(errorResponse("UNAUTHENTICATED", 401));

    await expect(
      fetchAdminConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHENTICATED" });
    expect(assign).toHaveBeenCalledWith(LOGIN_PATH);
  });

  it("rejects a malformed envelope instead of leaking it to the UI", async () => {
    for (const body of [
      { data: "not-an-array", pagination: pageBody([]).pagination },
      { data: [] },
      { data: [], pagination: { limit: 20, offset: 0 } },
    ]) {
      fetchMock.mockResolvedValue(jsonResponse(body));

      await expect(
        fetchAdminConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
      ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
    }
  });

  it("rejects a row without the embedded student", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(pageBody([adminRow({ student: null })])),
    );

    await expect(
      fetchAdminConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("rejects an unparseable scheduledAt so the table cannot throw while rendering", async () => {
    // A date string passes a type-only check but makes
    // Intl.DateTimeFormat.format() throw, so it must be rejected here.
    fetchMock.mockResolvedValue(
      jsonResponse(pageBody([adminRow({ scheduledAt: "not-a-date" })])),
    );

    await expect(
      fetchAdminConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("rejects a row with an unknown display status", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(pageBody([adminRow({ displayStatus: "bogus" })])),
    );

    await expect(
      fetchAdminConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("rejects a row with a wrongly typed field", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(pageBody([adminRow({ reason: 42 })])),
    );

    await expect(
      fetchAdminConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });

  it("maps a network failure to a generic ApiError (API-23)", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    await expect(
      fetchAdminConsultations({ statuses: [], limit: PAGE_SIZE, offset: 0 }),
    ).rejects.toMatchObject({ code: "INTERNAL_ERROR" });
  });
});

