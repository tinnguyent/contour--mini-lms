import { describe, expect, it } from "vitest";

import {
  btrim,
  codePointLength,
  createConsultationSchema,
  isAlignedTo15Minutes,
  parseIsoWithTimezone,
} from "@/lib/schemas/consultations";

const valid = {
  firstName: "Alice",
  lastName: "Nguyen",
  reason: "Course selection",
  scheduledAt: "2027-12-15T14:00:00Z",
};

describe("btrim (PostgreSQL semantics)", () => {
  it("removes only spaces, not tabs or other whitespace", () => {
    expect(btrim("  Alice  ")).toBe("Alice");
    expect(btrim("\tAlice\t")).toBe("\tAlice\t");
    expect(btrim("   ")).toBe("");
  });
});

describe("codePointLength", () => {
  it("counts code points, not UTF-16 code units", () => {
    expect("😀".length).toBe(2);
    expect(codePointLength("😀")).toBe(1);
    expect(codePointLength("ab")).toBe(2);
  });
});

describe("parseIsoWithTimezone", () => {
  it("accepts Z and explicit offsets", () => {
    expect(parseIsoWithTimezone("2027-12-15T14:00:00Z")).toBeInstanceOf(Date);
    expect(parseIsoWithTimezone("2027-12-15T14:00:00+07:00")).toBeInstanceOf(
      Date,
    );
  });

  it("rejects timestamps without an explicit timezone", () => {
    expect(parseIsoWithTimezone("2027-12-15T14:00:00")).toBeNull();
    expect(parseIsoWithTimezone("2027-12-15T14:00")).toBeNull();
    expect(parseIsoWithTimezone("2027-12-15")).toBeNull();
  });

  it("rejects values that do not denote a real instant", () => {
    expect(parseIsoWithTimezone("2027-13-40T00:00:00Z")).toBeNull();
  });

  it("accepts one to three fractional-second digits", () => {
    expect(parseIsoWithTimezone("2027-12-15T14:00:00.1Z")).toBeInstanceOf(Date);
    expect(parseIsoWithTimezone("2027-12-15T14:00:00.12Z")).toBeInstanceOf(
      Date,
    );
    expect(parseIsoWithTimezone("2027-12-15T14:00:00.123Z")).toBeInstanceOf(
      Date,
    );
  });

  it("rejects non-zero precision finer than milliseconds", () => {
    for (const value of [
      "2027-12-15T14:00:00.0001Z",
      "2027-12-15T14:00:00.1234Z",
      "2027-12-15T14:00:00.000001Z",
      "2027-12-15T14:00:00.123456Z",
    ]) {
      expect(parseIsoWithTimezone(value)).toBeNull();
    }
  });

  it("accepts extra fractional digits that are all zero (no precision loss)", () => {
    for (const value of [
      "2027-12-15T14:00:00.1230Z",
      "2027-12-15T14:00:00.123000Z",
      "2027-12-15T14:00:00.000000Z",
    ]) {
      expect(parseIsoWithTimezone(value)).toBeInstanceOf(Date);
    }
    expect(parseIsoWithTimezone("2027-12-15T14:00:00.1230Z")?.getTime()).toBe(
      parseIsoWithTimezone("2027-12-15T14:00:00.123Z")?.getTime(),
    );
  });
});

describe("isAlignedTo15Minutes", () => {
  it("accepts whole 15-minute boundaries", () => {
    expect(isAlignedTo15Minutes(new Date("2027-12-15T00:00:00Z"))).toBe(true);
    expect(isAlignedTo15Minutes(new Date("2027-12-15T14:00:00Z"))).toBe(true);
    expect(isAlignedTo15Minutes(new Date("2027-12-15T14:45:00Z"))).toBe(true);
  });

  it("rejects non-zero seconds, milliseconds and off-boundary minutes", () => {
    expect(isAlignedTo15Minutes(new Date("2027-12-15T14:00:30Z"))).toBe(false);
    expect(isAlignedTo15Minutes(new Date("2027-12-15T14:00:00.500Z"))).toBe(
      false,
    );
    expect(isAlignedTo15Minutes(new Date("2027-12-15T14:07:00Z"))).toBe(false);
  });
});

describe("createConsultationSchema", () => {
  it("accepts a valid body and trims surrounding spaces", () => {
    const parsed = createConsultationSchema.parse({
      ...valid,
      firstName: "  Alice  ",
      reason: "  Help me  ",
    });
    expect(parsed.firstName).toBe("Alice");
    expect(parsed.reason).toBe("Help me");
  });

  it("trims spaces only (btrim, not String.trim)", () => {
    const parsed = createConsultationSchema.parse({
      ...valid,
      firstName: "\tAlice\t",
    });
    expect(parsed.firstName).toBe("\tAlice\t");
  });

  it("counts code points for length limits (100 emoji accepted, 101 rejected)", () => {
    const hundred = "😀".repeat(100);
    const hundredOne = "😀".repeat(101);
    expect(hundred.length).toBe(200);
    expect(
      createConsultationSchema.safeParse({ ...valid, firstName: hundred })
        .success,
    ).toBe(true);
    expect(
      createConsultationSchema.safeParse({ ...valid, firstName: hundredOne })
        .success,
    ).toBe(false);
  });

  it("rejects blank or over-length text", () => {
    expect(
      createConsultationSchema.safeParse({ ...valid, firstName: "   " }).success,
    ).toBe(false);
    expect(
      createConsultationSchema.safeParse({ ...valid, reason: "a".repeat(501) })
        .success,
    ).toBe(false);
  });

  it("rejects malformed or timezone-less scheduledAt", () => {
    for (const scheduledAt of [
      "not-a-date",
      "2027-12-15T14:00:00",
      "2027-12-15",
    ]) {
      expect(
        createConsultationSchema.safeParse({ ...valid, scheduledAt }).success,
      ).toBe(false);
    }
  });

  it("accepts a well-formed but misaligned timestamp (alignment is 422, not 400)", () => {
    expect(
      createConsultationSchema.safeParse({
        ...valid,
        scheduledAt: "2027-12-15T14:07:00Z",
      }).success,
    ).toBe(true);
  });

  it("rejects sub-millisecond precision instead of truncating it", () => {
    expect(
      createConsultationSchema.safeParse({
        ...valid,
        scheduledAt: "2027-12-15T14:00:00.000001Z",
      }).success,
    ).toBe(false);
  });

  it("accepts up to millisecond precision", () => {
    for (const scheduledAt of [
      "2027-12-15T14:00:00.1Z",
      "2027-12-15T14:00:00.12Z",
      "2027-12-15T14:00:00.123Z",
    ]) {
      expect(
        createConsultationSchema.safeParse({ ...valid, scheduledAt }).success,
      ).toBe(true);
    }
  });

  it("rejects unknown fields, including ownership and derived state", () => {
    for (const key of [
      "studentId",
      "status",
      "completedAt",
      "createdAt",
      "updatedAt",
    ]) {
      expect(
        createConsultationSchema.safeParse({ ...valid, [key]: "x" }).success,
      ).toBe(false);
    }
  });

  it("rejects a missing field", () => {
    expect(
      createConsultationSchema.safeParse({
        firstName: "Alice",
        lastName: "Nguyen",
        reason: "Course selection",
      }).success,
    ).toBe(false);
  });
});
