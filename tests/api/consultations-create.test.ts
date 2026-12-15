import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/services/consultations", () => ({ createConsultation: vi.fn() }));

import { POST } from "@/app/api/consultations/route";
import { ServiceError } from "@/lib/api/error";
import type { ConsultationJson } from "@/lib/api/consultations";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { createConsultation } from "@/lib/services/consultations";

type AuthedUser = NonNullable<Awaited<ReturnType<typeof requireUser>>>;

const STUDENT_ID = "00000000-0000-4000-8000-0000000000a1";

function fakeUser(id: string): AuthedUser {
  // Test double: only `id` is read by the handler.
  return { id } as unknown as AuthedUser;
}

function jsonRequest(body: string, contentType = "application/json"): Request {
  return new Request("http://localhost/api/consultations", {
    method: "POST",
    headers: { "content-type": contentType },
    body,
  });
}

function asStudent(): void {
  vi.mocked(requireUser).mockResolvedValue(fakeUser(STUDENT_ID));
  vi.mocked(requireRole).mockResolvedValue(true);
}

function body(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    firstName: "Alice",
    lastName: "Nguyen",
    reason: "Course selection",
    scheduledAt: "2027-12-15T14:00:00Z",
    ...overrides,
  });
}

const consultation: ConsultationJson = {
  id: "00000000-0000-4000-8000-000000000101",
  firstName: "Alice",
  lastName: "Nguyen",
  reason: "Course selection",
  scheduledAt: "2027-12-15T14:00:00+00:00",
  status: "scheduled",
  completedAt: null,
  displayStatus: "upcoming",
  createdAt: "2026-12-15T10:00:00+00:00",
};

beforeEach(() => {
  vi.mocked(requireUser).mockReset();
  vi.mocked(requireRole).mockReset();
  vi.mocked(createConsultation).mockReset();
});

describe("POST /api/consultations", () => {
  it("returns 401 for anonymous requests", async () => {
    vi.mocked(requireUser).mockResolvedValue(null);

    const res = await POST(jsonRequest(body()));

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "UNAUTHENTICATED" },
    });
    expect(createConsultation).not.toHaveBeenCalled();
  });

  it("returns 403 for an admin", async () => {
    vi.mocked(requireUser).mockResolvedValue(fakeUser(STUDENT_ID));
    vi.mocked(requireRole).mockResolvedValue(false);

    const res = await POST(jsonRequest(body()));

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(createConsultation).not.toHaveBeenCalled();
  });

  it("rejects a non-JSON content type with 400", async () => {
    asStudent();

    const res = await POST(jsonRequest(body(), "text/plain"));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(createConsultation).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON with 400", async () => {
    asStudent();

    const res = await POST(jsonRequest("{"));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(createConsultation).not.toHaveBeenCalled();
  });

  it("rejects unknown fields such as studentId with 400", async () => {
    asStudent();

    const res = await POST(jsonRequest(body({ studentId: STUDENT_ID })));

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(createConsultation).not.toHaveBeenCalled();
  });

  it("rejects a missing field with 400", async () => {
    asStudent();

    const res = await POST(
      jsonRequest(JSON.stringify({ firstName: "Alice" })),
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });

  it("creates a consultation, deriving student_id from the user and trimming input", async () => {
    asStudent();
    vi.mocked(createConsultation).mockResolvedValue(consultation);

    const res = await POST(jsonRequest(body({ firstName: "  Alice  " })));

    expect(res.status).toBe(201);
    await expect(res.json()).resolves.toEqual(consultation);
    expect(createConsultation).toHaveBeenCalledWith(
      expect.objectContaining({
        firstName: "Alice",
        lastName: "Nguyen",
        reason: "Course selection",
      }),
    );
    // Ownership is derived from auth.uid() inside the RPC, not from request input.
    expect(vi.mocked(createConsultation).mock.calls[0][0]).not.toHaveProperty(
      "studentId",
    );
  });

  it("maps SLOT_TAKEN to 409 without leaking the constraint", async () => {
    asStudent();
    vi.mocked(createConsultation).mockRejectedValue(
      new ServiceError(
        409,
        "SLOT_TAKEN",
        "You already have a consultation at this time.",
      ),
    );

    const res = await POST(jsonRequest(body()));
    const payload: unknown = await res.json();

    expect(res.status).toBe(409);
    expect(payload).toEqual({
      error: {
        code: "SLOT_TAKEN",
        message: "You already have a consultation at this time.",
      },
    });
    expect(JSON.stringify(payload)).not.toContain(
      "consultations_student_scheduled_at_unique",
    );
  });

  it("maps SLOT_NOT_ALIGNED to 422", async () => {
    asStudent();
    vi.mocked(createConsultation).mockRejectedValue(
      new ServiceError(
        422,
        "SLOT_NOT_ALIGNED",
        "scheduledAt must be aligned to a 15-minute slot.",
      ),
    );

    const res = await POST(jsonRequest(body()));

    expect(res.status).toBe(422);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "SLOT_NOT_ALIGNED" },
    });
  });

  it("returns a generic 500 for unexpected errors, without leaking internals", async () => {
    asStudent();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    vi.mocked(createConsultation).mockRejectedValue(
      new Error('boom: relation "consultations" does not exist'),
    );

    const res = await POST(jsonRequest(body()));
    const payload: unknown = await res.json();

    expect(res.status).toBe(500);
    expect(payload).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong." },
    });
    expect(JSON.stringify(payload)).not.toContain("boom");
    expect(consoleError).toHaveBeenCalled();

    consoleError.mockRestore();
  });
});
