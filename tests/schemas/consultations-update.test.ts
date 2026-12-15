import { describe, expect, it } from "vitest";

import {
  UUID_SYNTAX,
  updateConsultationSchema,
} from "@/lib/schemas/consultations";

describe("updateConsultationSchema (T7 PATCH body, API-10)", () => {
  it("accepts a reschedule body and tags it", () => {
    expect(
      updateConsultationSchema.parse({ scheduledAt: "2027-12-15T14:00:00Z" }),
    ).toEqual({ type: "reschedule", scheduledAt: "2027-12-15T14:00:00Z" });
  });

  it("accepts the cancel body and tags it", () => {
    expect(updateConsultationSchema.parse({ status: "cancelled" })).toEqual({
      type: "cancel",
    });
  });

  it("tags completed:true as complete and completed:false as uncomplete", () => {
    expect(updateConsultationSchema.parse({ completed: true })).toEqual({
      type: "complete",
    });
    expect(updateConsultationSchema.parse({ completed: false })).toEqual({
      type: "uncomplete",
    });
  });

  it("rejects an empty body", () => {
    expect(updateConsultationSchema.safeParse({}).success).toBe(false);
  });

  it("rejects additional or conflicting fields", () => {
    for (const body of [
      { scheduledAt: "2027-12-15T14:00:00Z", status: "cancelled" },
      { scheduledAt: "2027-12-15T14:00:00Z", completed: true },
      { status: "cancelled", completed: true },
      { status: "cancelled", extra: 1 },
      { completed: true, note: "x" },
    ]) {
      expect(updateConsultationSchema.safeParse(body).success).toBe(false);
    }
  });

  it("rejects attempts to set ownership, immutable fields or derived state", () => {
    for (const body of [
      { scheduledAt: "2027-12-15T14:00:00Z", studentId: "x" },
      { scheduledAt: "2027-12-15T14:00:00Z", firstName: "Zed" },
      { scheduledAt: "2027-12-15T14:00:00Z", reason: "changed" },
      { scheduledAt: "2027-12-15T14:00:00Z", createdAt: "2020-01-01T00:00:00Z" },
      { scheduledAt: "2027-12-15T14:00:00Z", updatedAt: "2020-01-01T00:00:00Z" },
      { scheduledAt: "2027-12-15T14:00:00Z", completedAt: "2020-01-01T00:00:00Z" },
    ]) {
      expect(updateConsultationSchema.safeParse(body).success).toBe(false);
    }
  });

  it("rejects a status other than exactly \"cancelled\" (e.g. a revive attempt)", () => {
    expect(updateConsultationSchema.safeParse({ status: "scheduled" }).success).toBe(
      false,
    );
  });

  it("rejects a non-boolean completed", () => {
    expect(updateConsultationSchema.safeParse({ completed: "true" }).success).toBe(
      false,
    );
    expect(updateConsultationSchema.safeParse({ completed: 1 }).success).toBe(
      false,
    );
  });

  it("rejects a malformed or timezone-less scheduledAt", () => {
    for (const scheduledAt of [
      "not-a-date",
      "2027-12-15T14:00:00",
      "2027-12-15",
      "2027-12-15T14:00:00.000001Z",
    ]) {
      expect(
        updateConsultationSchema.safeParse({ scheduledAt }).success,
      ).toBe(false);
    }
  });

  it("accepts a well-formed but misaligned timestamp (alignment is a 422 in the service)", () => {
    expect(
      updateConsultationSchema.safeParse({ scheduledAt: "2027-12-15T14:07:00Z" })
        .success,
    ).toBe(true);
  });
});

describe("UUID_SYNTAX (generic UUID syntax, not RFC-4122 version/variant)", () => {
  it("accepts canonical UUIDs including v4-shaped seed ids", () => {
    for (const id of [
      "00000000-0000-4000-8000-000000000101",
      "00000000-0000-4000-8000-00000000010a",
      "f47ac10b-58cc-4372-a567-0e02b2c3d479",
      "F47AC10B-58CC-4372-A567-0E02B2C3D479",
    ]) {
      expect(UUID_SYNTAX.test(id)).toBe(true);
    }
  });

  it("accepts non-v4 UUIDs (generic syntax, not version/variant validation)", () => {
    // v1-shaped and nil UUID: valid text shape even though version/variant differ.
    expect(UUID_SYNTAX.test("c232ab00-9414-11ec-b3c8-9f6bdeced846")).toBe(true);
    expect(UUID_SYNTAX.test("00000000-0000-0000-0000-000000000000")).toBe(true);
  });

  it("rejects non-UUID strings", () => {
    for (const id of [
      "not-a-uuid",
      "123",
      "00000000-0000-4000-8000-00000000010",
      "00000000-0000-4000-8000-00000000010g",
      "00000000-0000-4000-80000000000101",
    ]) {
      expect(UUID_SYNTAX.test(id)).toBe(false);
    }
  });
});
