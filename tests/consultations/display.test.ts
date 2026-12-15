import { describe, expect, it } from "vitest";

import type { DisplayStatus } from "@/lib/api/consultations";
import {
  STATUS_ORDER,
  canCancel,
  canReschedule,
  canToggleComplete,
  formatScheduledAt,
  statusLabel,
} from "@/lib/consultations/display";

const ISO = "2026-12-15T14:00:00.000Z";

describe("formatScheduledAt (CONS-07)", () => {
  it("renders the same instant in the given time zone", () => {
    // Times are stored and sent in UTC; the UI renders them in the browser zone.
    expect(
      formatScheduledAt(ISO, { locale: "en-GB", timeZone: "UTC" }),
    ).toBe("15 Dec 2026, 14:00");
    expect(
      formatScheduledAt(ISO, { locale: "en-GB", timeZone: "Asia/Tokyo" }),
    ).toBe("15 Dec 2026, 23:00");
  });

  it("defaults to the runtime locale and time zone", () => {
    const formatted = formatScheduledAt(ISO);
    expect(formatted).toContain("2026");
    expect(formatted).not.toBe("");
  });
});

describe("status helpers (STU-02, STU-04)", () => {
  it("keeps the canonical status order used for query keys and filters", () => {
    expect(STATUS_ORDER).toEqual([
      "upcoming",
      "past",
      "completed",
      "cancelled",
    ]);
  });

  it("labels every display status", () => {
    expect(STATUS_ORDER.map((status) => statusLabel(status))).toEqual([
      "Upcoming",
      "Past",
      "Completed",
      "Cancelled",
    ]);
  });

  it("allows the complete toggle only for past and completed rows", () => {
    const table: Record<DisplayStatus, boolean> = {
      upcoming: false,
      past: true,
      completed: true,
      cancelled: false,
    };
    for (const status of STATUS_ORDER) {
      expect(canToggleComplete(status)).toBe(table[status]);
    }
  });

  it("allows cancel only for upcoming rows", () => {
    const table: Record<DisplayStatus, boolean> = {
      upcoming: true,
      past: false,
      completed: false,
      cancelled: false,
    };
    for (const status of STATUS_ORDER) {
      expect(canCancel(status)).toBe(table[status]);
    }
  });

  it("allows reschedule only for upcoming rows", () => {
    const table: Record<DisplayStatus, boolean> = {
      upcoming: true,
      past: false,
      completed: false,
      cancelled: false,
    };
    for (const status of STATUS_ORDER) {
      expect(canReschedule(status)).toBe(table[status]);
    }
  });
});
