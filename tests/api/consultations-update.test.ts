import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth/require-user", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/services/consultations", () => ({ updateConsultation: vi.fn() }));

import { PATCH } from "@/app/api/consultations/[id]/route";
import type { ConsultationJson } from "@/lib/api/consultations";
import { ServiceError } from "@/lib/api/error";
import { requireRole } from "@/lib/auth/require-role";
import { requireUser } from "@/lib/auth/require-user";
import { updateConsultation } from "@/lib/services/consultations";

type AuthedUser = NonNullable<Awaited<ReturnType<typeof requireUser>>>;

const STUDENT_ID = "00000000-0000-4000-8000-0000000000a1";
const VALID_ID = "00000000-0000-4000-8000-000000000101";

function fakeUser(id: string): AuthedUser {
  return { id } as unknown as AuthedUser;
}

function asStudent(): void {
  vi.mocked(requireUser).mockResolvedValue(fakeUser(STUDENT_ID));
  vi.mocked(requireRole).mockResolvedValue(true);
}

function patch(
  body: string,
  options: { id?: string; contentType?: string } = {},
) {
  const { id = VALID_ID, contentType = "application/json" } = options;
  const request = new Request(`http://localhost/api/consultations/${id}`, {
    method: "PATCH",
    headers: { "content-type": contentType },
    body,
  });
  return PATCH(request, { params: Promise.resolve({ id }) });
}

const consultation: ConsultationJson = {
  id: VALID_ID,
  firstName: "Alice",
  lastName: "Nguyen",
  reason: "Course selection",
  scheduledAt: "2027-12-15T15:00:00+00:00",
  status: "scheduled",
  completedAt: null,
  displayStatus: "upcoming",
  createdAt: "2026-12-15T10:00:00+00:00",
};

beforeEach(() => {
  vi.mocked(requireUser).mockReset();
  vi.mocked(requireRole).mockReset();
  vi.mocked(updateConsultation).mockReset();
});

describe("PATCH /api/consultations/{id}", () => {
  it("returns 401 for anonymous requests", async () => {
    vi.mocked(requireUser).mockResolvedValue(null);

    const res = await patch(JSON.stringify({ status: "cancelled" }));

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "UNAUTHENTICATED" },
    });
    expect(updateConsultation).not.toHaveBeenCalled();
  });

  it("returns 403 for an admin", async () => {
    vi.mocked(requireUser).mockResolvedValue(fakeUser(STUDENT_ID));
    vi.mocked(requireRole).mockResolvedValue(false);

    const res = await patch(JSON.stringify({ status: "cancelled" }));

    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(updateConsultation).not.toHaveBeenCalled();
  });

  it("returns 404 for a non-UUID id (decided: 404, not 400)", async () => {
    asStudent();

    const res = await patch(JSON.stringify({ status: "cancelled" }), {
      id: "not-a-uuid",
    });

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "NOT_FOUND" },
    });
    expect(updateConsultation).not.toHaveBeenCalled();
  });

  it("rejects a non-JSON content type with 400", async () => {
    asStudent();

    const res = await patch(JSON.stringify({ status: "cancelled" }), {
      contentType: "text/plain",
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
    expect(updateConsultation).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON with 400", async () => {
    asStudent();

    const res = await patch("{");

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    });
  });

  it("rejects an invalid body shape with 400", async () => {
    asStudent();

    for (const body of [
      "{}",
      JSON.stringify({ studentId: STUDENT_ID }),
      JSON.stringify({ scheduledAt: "2027-12-15T14:00:00Z", status: "cancelled" }),
      JSON.stringify({ status: "scheduled" }),
    ]) {
      const res = await patch(body);
      expect(res.status).toBe(400);
    }
    expect(updateConsultation).not.toHaveBeenCalled();
  });

  it("passes the parsed action to the service and returns 200", async () => {
    asStudent();
    vi.mocked(updateConsultation).mockResolvedValue(consultation);

    const res = await patch(
      JSON.stringify({ scheduledAt: "2027-12-15T15:00:00Z" }),
    );

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(consultation);
    expect(updateConsultation).toHaveBeenCalledWith(STUDENT_ID, VALID_ID, {
      type: "reschedule",
      scheduledAt: "2027-12-15T15:00:00Z",
    });
  });

  it("maps a NOT_FOUND ServiceError to 404", async () => {
    asStudent();
    vi.mocked(updateConsultation).mockRejectedValue(
      new ServiceError(404, "NOT_FOUND", "Consultation not found."),
    );

    const res = await patch(JSON.stringify({ status: "cancelled" }));

    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({
      error: { code: "NOT_FOUND" },
    });
  });

  it("maps SLOT_TAKEN to 409 without leaking the constraint", async () => {
    asStudent();
    vi.mocked(updateConsultation).mockRejectedValue(
      new ServiceError(
        409,
        "SLOT_TAKEN",
        "You already have a consultation at this time.",
      ),
    );

    const res = await patch(
      JSON.stringify({ scheduledAt: "2027-12-15T15:00:00Z" }),
    );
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

  it("maps INVALID_STATE, SLOT_IN_PAST and SLOT_NOT_ALIGNED", async () => {
    asStudent();

    vi.mocked(updateConsultation).mockRejectedValueOnce(
      new ServiceError(409, "INVALID_STATE", "not allowed"),
    );
    expect((await patch(JSON.stringify({ completed: true }))).status).toBe(409);

    vi.mocked(updateConsultation).mockRejectedValueOnce(
      new ServiceError(422, "SLOT_IN_PAST", "past"),
    );
    expect(
      (await patch(JSON.stringify({ scheduledAt: "2000-01-01T00:00:00Z" })))
        .status,
    ).toBe(422);

    vi.mocked(updateConsultation).mockRejectedValueOnce(
      new ServiceError(422, "SLOT_NOT_ALIGNED", "misaligned"),
    );
    expect(
      (await patch(JSON.stringify({ scheduledAt: "2027-12-15T14:07:00Z" })))
        .status,
    ).toBe(422);
  });

  it("returns a generic 500 for unexpected errors, without leaking internals", async () => {
    asStudent();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    vi.mocked(updateConsultation).mockRejectedValue(
      new Error('boom: relation "consultations" does not exist'),
    );

    const res = await patch(JSON.stringify({ status: "cancelled" }));
    const payload: unknown = await res.json();

    expect(res.status).toBe(500);
    expect(payload).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Something went wrong." },
    });
    expect(JSON.stringify(payload)).not.toContain("boom");

    consoleError.mockRestore();
  });
});

