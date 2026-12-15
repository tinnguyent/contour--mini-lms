import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/services/consultations", () => ({
  createConsultation: vi.fn(),
  listConsultations: vi.fn(),
}));

import { GET } from "@/app/api/consultations/route";
import type { ConsultationsPage } from "@/lib/api/consultations";
import { ServiceError } from "@/lib/api/error";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { listConsultations } from "@/lib/services/consultations";

type AuthedUser = NonNullable<Awaited<ReturnType<typeof requireUser>>>;

const STUDENT_ID = "00000000-0000-4000-8000-0000000000a1";

function fakeUser(id: string): AuthedUser {
  // Test double: only `id` is read by the handler.
  return { id } as unknown as AuthedUser;
}

function getRequest(query = ""): Request {
  return new Request(`http://localhost/api/consultations${query}`, {
    method: "GET",
  });
}

function asStudent(): void {
  vi.mocked(requireUser).mockResolvedValue(fakeUser(STUDENT_ID));
  vi.mocked(requireRole).mockResolvedValue(true);
}

const emptyPage: ConsultationsPage = {
  data: [],
  pagination: { limit: 20, offset: 0, hasMore: false },
};

beforeEach(() => {
  vi.mocked(requireUser).mockReset();
  vi.mocked(requireRole).mockReset();
  vi.mocked(listConsultations).mockReset();
});

describe("GET /api/consultations", () => {
  it("returns 401 for anonymous requests", async () => {
    vi.mocked(requireUser).mockResolvedValue(null);

    const res = await GET(getRequest());

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "UNAUTHENTICATED" },
    });
    expect(listConsultations).not.toHaveBeenCalled();
  });

  it("returns 403 for an admin", async () => {
    vi.mocked(requireUser).mockResolvedValue(fakeUser(STUDENT_ID));
    vi.mocked(requireRole).mockResolvedValue(false);

    const res = await GET(getRequest());

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(listConsultations).not.toHaveBeenCalled();
  });

  it("applies defaults and derives the owner from the authenticated user", async () => {
    asStudent();
    vi.mocked(listConsultations).mockResolvedValue(emptyPage);

    const res = await GET(getRequest());

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(emptyPage);
    expect(listConsultations).toHaveBeenCalledWith(STUDENT_ID, {
      statuses: [],
      limit: 20,
      offset: 0,
    });
  });

  it("passes a parsed status filter, limit and offset to the service", async () => {
    asStudent();
    vi.mocked(listConsultations).mockResolvedValue(emptyPage);

    await GET(getRequest("?status=upcoming,cancelled&limit=5&offset=10"));

    expect(listConsultations).toHaveBeenCalledWith(STUDENT_ID, {
      statuses: ["upcoming", "cancelled"],
      limit: 5,
      offset: 10,
    });
  });

  it("returns 400 for a limit above 50", async () => {
    asStudent();

    const res = await GET(getRequest("?limit=51"));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(listConsultations).not.toHaveBeenCalled();
  });

  it("returns 400 for non-integer limit and negative/non-integer offset", async () => {
    asStudent();

    for (const query of [
      "?limit=abc",
      "?limit=1.5",
      "?offset=-1",
      "?offset=1.5",
    ]) {
      const res = await GET(getRequest(query));
      expect(res.status).toBe(400);
    }
    expect(listConsultations).not.toHaveBeenCalled();
  });

  it("returns 400 for an unknown status value", async () => {
    asStudent();

    const res = await GET(getRequest("?status=upcoming,bogus"));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(listConsultations).not.toHaveBeenCalled();
  });

  it("maps a ServiceError returned by the service", async () => {
    asStudent();
    vi.mocked(listConsultations).mockRejectedValue(
      new ServiceError(500, "INTERNAL_ERROR", "Something went wrong."),
    );

    const res = await GET(getRequest());

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "INTERNAL_ERROR" },
    });
  });

  it("returns a generic 500 for unexpected errors, without leaking internals", async () => {
    asStudent();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    vi.mocked(listConsultations).mockRejectedValue(
      new Error('boom: relation "consultations" does not exist'),
    );

    const res = await GET(getRequest());
    const payload: unknown = await res.json();

    expect(res.status).toBe(500);
    expect(payload).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong." },
    });
    expect(JSON.stringify(payload)).not.toContain("boom");

    consoleError.mockRestore();
  });
});
