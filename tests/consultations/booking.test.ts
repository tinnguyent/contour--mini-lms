import { describe, expect, it } from "vitest";

import { apiErrorMessage } from "@/lib/api/error";
import {
  nextSlotBoundary,
  toSlotInputValue,
  validateSlotInput,
} from "@/lib/consultations/booking";

// A fixed reference instant so these tests never depend on the real clock.
const NOW = new Date(2030, 0, 1, 9, 0, 0, 0);

function localInput(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second = 0,
): string {
  return toSlotInputValue(new Date(year, month - 1, day, hour, minute, second));
}

describe("toSlotInputValue", () => {
  it("formats a Date as a local datetime-local value", () => {
    expect(toSlotInputValue(new Date(2030, 0, 5, 9, 5))).toBe(
      "2030-01-05T09:05",
    );
    expect(toSlotInputValue(new Date(2030, 11, 31, 23, 45))).toBe(
      "2030-12-31T23:45",
    );
  });
});

describe("nextSlotBoundary", () => {
  it("returns the strictly next 15-minute boundary", () => {
    expect(
      toSlotInputValue(nextSlotBoundary(new Date(2030, 0, 1, 10, 0, 0, 0))),
    ).toBe("2030-01-01T10:15");
    expect(
      toSlotInputValue(nextSlotBoundary(new Date(2030, 0, 1, 10, 14, 59, 999))),
    ).toBe("2030-01-01T10:15");
    expect(
      toSlotInputValue(nextSlotBoundary(new Date(2030, 0, 1, 10, 15, 0, 0))),
    ).toBe("2030-01-01T10:30");
  });

  it("returns an aligned instant strictly after now", () => {
    const now = new Date(2030, 0, 1, 10, 7, 30, 0);
    const boundary = nextSlotBoundary(now);

    expect(boundary.getTime()).toBeGreaterThan(now.getTime());
    expect(boundary.getTime() % 900_000).toBe(0);
  });
});

describe("validateSlotInput", () => {
  it("accepts a future, aligned local time and returns its UTC instant", () => {
    const result = validateSlotInput(localInput(2030, 1, 1, 10, 0), NOW);

    expect(result).toEqual({
      ok: true,
      iso: new Date(2030, 0, 1, 10, 0).toISOString(),
    });
  });

  it("accepts an aligned value with explicit zero seconds", () => {
    expect(validateSlotInput("2030-01-01T10:00:00", NOW)).toMatchObject({
      ok: true,
    });
  });

  it("rejects empty, malformed, date-only and timezone-bearing values", () => {
    for (const value of [
      "",
      "not-a-date",
      "2030-01-01",
      "2030-01-01T10:00Z",
      "2030-01-01T10:00+01:00",
    ]) {
      expect(validateSlotInput(value, NOW)).toEqual({
        ok: false,
        message: "Choose a valid date and time.",
      });
    }
  });

  it("rejects impossible local dates instead of letting them roll over", () => {
    expect(validateSlotInput("2030-02-30T10:00", NOW)).toEqual({
      ok: false,
      message: "Choose a valid date and time.",
    });
  });

  it("rejects a past time", () => {
    expect(validateSlotInput(localInput(2030, 1, 1, 8, 45), NOW)).toEqual({
      ok: false,
      message: apiErrorMessage("SLOT_IN_PAST"),
    });
  });

  it("rejects the current instant (the API requires a strictly future slot)", () => {
    expect(validateSlotInput(localInput(2030, 1, 1, 9, 0), NOW)).toEqual({
      ok: false,
      message: apiErrorMessage("SLOT_IN_PAST"),
    });
  });

  it("rejects minute values that are not multiples of 15", () => {
    expect(validateSlotInput(localInput(2030, 1, 1, 10, 7), NOW)).toEqual({
      ok: false,
      message: apiErrorMessage("SLOT_NOT_ALIGNED"),
    });
  });

  it("rejects non-zero seconds", () => {
    expect(validateSlotInput("2030-01-01T10:00:30", NOW)).toEqual({
      ok: false,
      message: apiErrorMessage("SLOT_NOT_ALIGNED"),
    });
  });
});
