import { apiErrorMessage } from "@/lib/api/error";
import { isAlignedTo15Minutes } from "@/lib/schemas/consultations";

/**
 * A local wall-clock date and time string (`YYYY-MM-DDTHH:mm`), built from the
 * separate date and time controls; it never carries a timezone. Seconds are
 * optional; fractional seconds are rejected.
 */
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

/** The date-only value produced by an `<input type="date">`. */
const DATE_VALUE = /^\d{4}-\d{2}-\d{2}$/;

const INVALID_MESSAGE = "Choose a valid date and time.";

/** The two local controls that together identify a slot (BOOK-04). */
export type SlotValue = { date: string; time: string };

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Formats a Date as the local `YYYY-MM-DDTHH:mm` wall-clock value used by the
 * picker and validation. Browser-local components are deliberate: the controls
 * are a wall clock, while the API receives the absolute instant.
 */
export function toSlotInputValue(date: Date): string {
  return [
    String(date.getFullYear()).padStart(4, "0"),
    "-",
    pad2(date.getMonth() + 1),
    "-",
    pad2(date.getDate()),
    "T",
    pad2(date.getHours()),
    ":",
    pad2(date.getMinutes()),
  ].join("");
}

/**
 * Splits a local instant into the date and time controls. The components are
 * local, matching the native date input and the time dropdown (CONS-07).
 */
export function toSlotFields(date: Date): SlotValue {
  const value = toSlotInputValue(date);
  return { date: value.slice(0, 10), time: value.slice(11, 16) };
}

/**
 * The first 15-minute boundary strictly after `now`. Kept as a small domain
 * helper and covered by unit tests; the split picker derives its options from
 * `availableSlotTimes` instead.
 */
export function nextSlotBoundary(now: Date = new Date()): Date {
  const SLOT_MS = 900_000;
  return new Date(Math.floor(now.getTime() / SLOT_MS) * SLOT_MS + SLOT_MS);
}

export type SlotValidation =
  | { ok: true; iso: string }
  | { ok: false; message: string };

/**
 * Validates a combined local date/time value (`YYYY-MM-DDTHH:mm`) in the
 * browser's time zone (BOOK-04) and returns the UTC ISO timestamp to send to
 * the API (CONS-07).
 *
 * `new Date("YYYY-MM-DDTHH:mm")` is defined by ECMAScript as a *local* time
 * (only date-only forms are UTC), so no manual offset arithmetic is needed.
 * The round-trip check catches DST spring-forward gaps and impossible dates:
 * the engine shifts e.g. 02:30 to 03:30, which no longer matches the value the
 * user picked. `valueAsDate`/`valueAsNumber` are deliberately not used:
 * valueAsNumber treats the wall clock as UTC and valueAsDate has no meaning for
 * the split local date/time controls.
 *
 * Alignment and "must be future" mirror the API's 422 business rules; the
 * server remains authoritative and its errors are displayed by the caller.
 */
export function validateSlotInput(
  value: string,
  now: Date = new Date(),
): SlotValidation {
  if (!LOCAL_DATE_TIME.test(value)) {
    return { ok: false, message: INVALID_MESSAGE };
  }

  const date = new Date(value);
  if (
    Number.isNaN(date.getTime()) ||
    toSlotInputValue(date) !== value.slice(0, 16)
  ) {
    return { ok: false, message: INVALID_MESSAGE };
  }

  if (!isAlignedTo15Minutes(date)) {
    return { ok: false, message: apiErrorMessage("SLOT_NOT_ALIGNED") };
  }

  if (date.getTime() <= now.getTime()) {
    return { ok: false, message: apiErrorMessage("SLOT_IN_PAST") };
  }

  return { ok: true, iso: date.toISOString() };
}

/**
 * The times that can be offered for a date: every 15-minute value that
 * `validateSlotInput` accepts. This reuses the one validation path, so past
 * times, DST spring-forward gaps and impossible dates are excluded exactly as
 * the API would reject them (BOOK-04/06). The server remains authoritative.
 */
export function availableSlotTimes(
  dateValue: string,
  now: Date = new Date(),
): string[] {
  if (!DATE_VALUE.test(dateValue)) return [];

  const times: string[] = [];
  for (let hour = 0; hour < 24; hour += 1) {
    for (let minute = 0; minute < 60; minute += 15) {
      const time = `${pad2(hour)}:${pad2(minute)}`;
      if (validateSlotInput(`${dateValue}T${time}`, now).ok) {
        times.push(time);
      }
    }
  }
  return times;
}

/**
 * Keeps the selected time only while it is still offerable for its date.
 * Used when opening the reschedule editor and after a date change so the
 * dropdown can never show a value it does not offer.
 */
export function reconcileSlotValue(
  value: SlotValue,
  now: Date = new Date(),
): SlotValue {
  if (!value.time) return { date: value.date, time: "" };
  return availableSlotTimes(value.date, now).includes(value.time)
    ? value
    : { date: value.date, time: "" };
}

/**
 * Applies a new date: a still-valid time is retained, an invalid one is
 * cleared (never silently kept), and clearing the date clears the time.
 */
export function changeSlotDate(
  value: SlotValue,
  nextDate: string,
  now: Date = new Date(),
): SlotValue {
  return reconcileSlotValue({ date: nextDate, time: value.time }, now);
}
