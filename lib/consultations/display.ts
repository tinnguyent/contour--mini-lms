import type { DisplayStatus } from "@/lib/api/consultations";

/** Canonical order for filters, query keys and the table's status column. */
export const STATUS_ORDER: readonly DisplayStatus[] = [
  "upcoming",
  "past",
  "completed",
  "cancelled",
];

const STATUS_LABELS = {
  upcoming: "Upcoming",
  past: "Past",
  completed: "Completed",
  cancelled: "Cancelled",
} satisfies Record<DisplayStatus, string>;

export function statusLabel(status: DisplayStatus): string {
  return STATUS_LABELS[status];
}

type FormatOptions = {
  /** Defaults to the runtime locale (the browser's in the app). */
  locale?: string;
  /** Defaults to the runtime time zone (the browser's in the app). */
  timeZone?: string;
};

/**
 * Renders a UTC ISO timestamp in the browser's locale and time zone (CONS-07).
 * Times are stored and transported in UTC; only the presentation is local.
 * The locale/time zone can be injected for deterministic tests.
 */
export function formatScheduledAt(
  iso: string,
  options: FormatOptions = {},
): string {
  return new Intl.DateTimeFormat(options.locale, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: options.timeZone,
  }).format(new Date(iso));
}

/** STU-04 / section 5: only past and completed rows can be marked complete. */
export function canToggleComplete(status: DisplayStatus): boolean {
  return status === "past" || status === "completed";
}

/** STU-04 / CONS-03: only upcoming rows can be cancelled. */
export function canCancel(status: DisplayStatus): boolean {
  return status === "upcoming";
}

/** STU-04 / CONS-02: only upcoming rows can be rescheduled. */
export function canReschedule(status: DisplayStatus): boolean {
  return status === "upcoming";
}
