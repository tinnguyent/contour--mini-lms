import { describe, expect, it } from "vitest";

import { apiErrorMessage } from "@/lib/api/error";
import {
  availableSlotTimes,
  changeSlotDate,
  nextSlotBoundary,
  reconcileSlotValue,
  toSlotFields,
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

describe("toSlotFields", () => {
  it("splits local date and time components", () => {
    expect(toSlotFields(new Date(2030, 0, 5, 9, 5))).toEqual({
      date: "2030-01-05",
      time: "09:05",
    });
    expect(toSlotFields(new Date(2030, 11, 31, 23, 45))).toEqual({
      date: "2030-12-31",
      time: "23:45",
    });
  });
});

describe("availableSlotTimes", () => {
  it("offers only 15-minute values accepted by validateSlotInput", () => {
    const date = "2030-01-02";
    const times = availableSlotTimes(date, NOW);

    expect(times.length).toBeGreaterThan(0);
    expect(times[0]).toBe("00:00");
    expect(times[times.length - 1]).toBe("23:45");
    expect(times).toEqual([...times].sort());

    for (const time of times) {
      expect(time).toMatch(/^\d{2}:(00|15|30|45)$/);
      expect(validateSlotInput(`${date}T${time}`, NOW).ok).toBe(true);
    }
  });

  it("starts at the next future slot for today", () => {
    const date = "2030-01-01";
    const times = availableSlotTimes(date, NOW);

    expect(times[0]).toBe("09:15");
    expect(times).not.toContain("09:00");
    expect(times).not.toContain("08:45");

    for (const time of times) {
      expect(validateSlotInput(`${date}T${time}`, NOW).ok).toBe(true);
    }
  });

  it("returns no times for past or impossible dates", () => {
    expect(availableSlotTimes("2029-12-31", NOW)).toEqual([]);
    expect(availableSlotTimes("2030-02-30", NOW)).toEqual([]);
    expect(availableSlotTimes("", NOW)).toEqual([]);
    expect(availableSlotTimes("2030-1-2", NOW)).toEqual([]);
  });
});

describe("reconcileSlotValue", () => {
  it("keeps a still-valid time and clears an invalid one", () => {
    expect(
      reconcileSlotValue({ date: "2030-01-02", time: "10:00" }, NOW),
    ).toEqual({ date: "2030-01-02", time: "10:00" });

    expect(
      reconcileSlotValue({ date: "2030-01-01", time: "08:45" }, NOW),
    ).toEqual({ date: "2030-01-01", time: "" });

    expect(
      reconcileSlotValue({ date: "2029-12-31", time: "10:00" }, NOW),
    ).toEqual({ date: "2029-12-31", time: "" });
  });
});

describe("changeSlotDate", () => {
  it("retains a valid time across future dates", () => {
    expect(
      changeSlotDate(
        { date: "2030-01-02", time: "10:00" },
        "2030-01-03",
        NOW,
      ),
    ).toEqual({ date: "2030-01-03", time: "10:00" });
  });

  it("clears a time that is past on the new date", () => {
    expect(
      changeSlotDate(
        { date: "2030-01-02", time: "08:45" },
        "2030-01-01",
        NOW,
      ),
    ).toEqual({ date: "2030-01-01", time: "" });
  });

  it("clears the time when the date is cleared", () => {
    expect(
      changeSlotDate({ date: "2030-01-02", time: "10:00" }, "", NOW),
    ).toEqual({ date: "", time: "" });
  });
});
