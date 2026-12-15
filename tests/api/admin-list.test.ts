import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/services/consultations", () => ({
  listAdminConsultations: vi.fn(),
}));

import { GET } from "@/app/api/admin/consultations/route";
import type { AdminConsultationsPage } from "@/lib/api/consultations";
import { ServiceError } from "@/lib/api/error";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { listAdminConsultations } from "@/lib/services/consultations";

type AuthedUser = NonNullable<Awaited<ReturnType<typeof requireUser>>>;

const ADMIN_ID = "00000000-0000-0000-0000-000000000001";

function fakeUser(id: string): AuthedUser {
  // Test double: only `id` is read by the handler.
  return { id } as unknown as AuthedUser;
}

function getRequest(query = ""): Request {
  return new Request(`http://localhost/api/admin/consultations${query}`, {
    method: "GET",
  });
}

function asAdmin(): void {
  vi.mocked(requireUser).mockResolvedValue(fakeUser(ADMIN_ID));
  vi.mocked(requireRole).mockResolvedValue(true);
}

const emptyPage: AdminConsultationsPage = {
  data: [],
  pagination: { limit: 20, offset: 0, hasMore: false },
};

beforeEach(() => {
  vi.mocked(requireUser).mockReset();
  vi.mocked(requireRole).mockReset();
  vi.mocked(listAdminConsultations).mockReset();
});

describe("GET /api/admin/consultations", () => {
  it("returns 401 for anonymous requests", async () => {
    vi.mocked(requireUser).mockResolvedValue(null);

    const res = await GET(getRequest());

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "UNAUTHENTICATED" },
    });
    expect(listAdminConsultations).not.toHaveBeenCalled();
  });

  it("returns 403 for a student", async () => {
    vi.mocked(requireUser).mockResolvedValue(fakeUser(ADMIN_ID));
    vi.mocked(requireRole).mockResolvedValue(false);

    const res = await GET(getRequest());

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(listAdminConsultations).not.toHaveBeenCalled();
  });

  it("applies defaults and returns the page unchanged", async () => {
    asAdmin();
    vi.mocked(listAdminConsultations).mockResolvedValue(emptyPage);

    const res = await GET(getRequest());

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(emptyPage);
    expect(listAdminConsultations).toHaveBeenCalledWith({
      statuses: [],
      limit: 20,
      offset: 0,
    });
  });

  it("passes a parsed status filter, limit and offset to the service", async () => {
    asAdmin();
    vi.mocked(listAdminConsultations).mockResolvedValue(emptyPage);

    await GET(getRequest("?status=upcoming,cancelled&limit=5&offset=10"));

    expect(listAdminConsultations).toHaveBeenCalledWith({
      statuses: ["upcoming", "cancelled"],
      limit: 5,
      offset: 10,
    });
  });

  it("returns 400 for a limit above 50", async () => {
    asAdmin();

    const res = await GET(getRequest("?limit=51"));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(listAdminConsultations).not.toHaveBeenCalled();
  });

  it("returns 400 for non-integer limit and negative/non-integer offset", async () => {
    asAdmin();

    for (const query of [
      "?limit=abc",
      "?limit=1.5",
      "?offset=-1",
      "?offset=1.5",
    ]) {
      const res = await GET(getRequest(query));
      expect(res.status).toBe(400);
    }
    expect(listAdminConsultations).not.toHaveBeenCalled();
  });

  it("returns 400 for an unknown status value", async () => {
    asAdmin();

    const res = await GET(getRequest("?status=upcoming,bogus"));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(listAdminConsultations).not.toHaveBeenCalled();
  });

  it("maps a ServiceError returned by the service", async () => {
    asAdmin();
    vi.mocked(listAdminConsultations).mockRejectedValue(
      new ServiceError(500, "INTERNAL_ERROR", "Something went wrong."),
    );

    const res = await GET(getRequest());

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "INTERNAL_ERROR" },
    });
  });

  it("returns a generic 500 for unexpected errors, without leaking internals", async () => {
    asAdmin();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    vi.mocked(listAdminConsultations).mockRejectedValue(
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
