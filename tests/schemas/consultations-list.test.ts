import { describe, expect, it } from "vitest";

import { listConsultationsSchema } from "@/lib/schemas/consultations";

describe("listConsultationsSchema (T6 query validation)", () => {
  it("applies defaults when no query params are provided", () => {
    expect(listConsultationsSchema.parse({})).toEqual({
      statuses: [],
      limit: 20,
      offset: 0,
    });
  });

  it("treats every key present but undefined as the defaults", () => {
    expect(
      listConsultationsSchema.parse({
        status: undefined,
        limit: undefined,
        offset: undefined,
      }),
    ).toEqual({ statuses: [], limit: 20, offset: 0 });
  });

  it("parses a comma-separated status filter, trimming tokens and dropping empties", () => {
    expect(
      listConsultationsSchema.parse({ status: " upcoming , cancelled " }).statuses,
    ).toEqual(["upcoming", "cancelled"]);
    expect(
      listConsultationsSchema.parse({ status: "upcoming," }).statuses,
    ).toEqual(["upcoming"]);
    expect(
      listConsultationsSchema.parse({ status: "past,completed" }).statuses,
    ).toEqual(["past", "completed"]);
  });

  it("treats an empty status value as no filter (all statuses)", () => {
    expect(listConsultationsSchema.parse({ status: "" }).statuses).toEqual([]);
    expect(listConsultationsSchema.parse({ status: "," }).statuses).toEqual([]);
  });

  it("rejects an unknown status value", () => {
    expect(listConsultationsSchema.safeParse({ status: "bogus" }).success).toBe(
      false,
    );
    expect(
      listConsultationsSchema.safeParse({ status: "upcoming,bogus" }).success,
    ).toBe(false);
  });

  it("accepts the limit boundaries 1 and 50", () => {
    expect(listConsultationsSchema.parse({ limit: "1" }).limit).toBe(1);
    expect(listConsultationsSchema.parse({ limit: "50" }).limit).toBe(50);
  });

  it("rejects limit above 50, below 1, non-integer and non-numeric", () => {
    for (const limit of ["51", "0", "-1", "1.5", "abc", "1e3", ""]) {
      expect(listConsultationsSchema.safeParse({ limit }).success).toBe(false);
    }
  });

  it("accepts a non-negative integer offset", () => {
    expect(listConsultationsSchema.parse({ offset: "0" }).offset).toBe(0);
    expect(listConsultationsSchema.parse({ offset: "40" }).offset).toBe(40);
  });

  it("rejects a negative, non-integer or non-numeric offset", () => {
    for (const offset of ["-1", "1.5", "abc", "1e3", ""]) {
      expect(listConsultationsSchema.safeParse({ offset }).success).toBe(false);
    }
  });

  // Regression: a huge numeric string is still all digits but converts to a
  // non-finite Number, which must be rejected as out-of-range (400) instead of
  // reaching the PostgREST range as offset=Infinity&limit=NaN (which would be a
  // 500).
  it("rejects an offset whose numeric value is Infinity", () => {
    const huge = "9".repeat(400);
    expect(Number(huge)).toBe(Infinity);
    expect(listConsultationsSchema.safeParse({ offset: huge }).success).toBe(
      false,
    );
  });

  it("rejects an offset exceeding Number.MAX_SAFE_INTEGER", () => {
    const beyond = (Number.MAX_SAFE_INTEGER + 1).toString();
    expect(listConsultationsSchema.safeParse({ offset: beyond }).success).toBe(
      false,
    );
  });

  it("rejects a safe offset whose offset + limit exceeds the safe integer range", () => {
    const offset = Number.MAX_SAFE_INTEGER; // safe on its own
    expect(Number.isSafeInteger(offset)).toBe(true);
    // The default limit (20) pushes offset + limit past the safe range.
    expect(
      listConsultationsSchema.safeParse({ offset: offset.toString() }).success,
    ).toBe(false);
  });

  it("accepts an offset whose offset + limit stays within the safe integer range", () => {
    const offset = Number.MAX_SAFE_INTEGER - 5;
    const parsed = listConsultationsSchema.safeParse({
      offset: offset.toString(),
      limit: "5",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.offset).toBe(offset);
      expect(parsed.data.limit).toBe(5);
      expect(
        Number.isSafeInteger(parsed.data.offset + parsed.data.limit),
      ).toBe(true);
    }
  });

  it("keeps a normal pagination window valid", () => {
    const parsed = listConsultationsSchema.safeParse({
      offset: "100",
      limit: "50",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ statuses: [], limit: 50, offset: 100 });
    }
  });
});
