import { apiErrorMessage } from "@/lib/api/error";
import { isAlignedTo15Minutes } from "@/lib/schemas/consultations";

/**
 * A `datetime-local` value: local wall-clock date and time, never a timezone.
 * Seconds are optional in the HTML format; fractional seconds are not produced
 * by the picker and are rejected here.
 */
const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

const INVALID_MESSAGE = "Choose a valid date and time.";

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Formats a Date as the local `YYYY-MM-DDTHH:mm` value a datetime-local input
 * expects. Browser-local components are deliberate: the input is a wall clock,
 * while the API receives the absolute instant (see validateSlotInput).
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
 * The first bookable boundary: strictly after `now` and aligned to 15 minutes.
 * Used for the input's `min` affordance only; it never replaces validation.
 */
export function nextSlotBoundary(now: Date = new Date()): Date {
  const SLOT_MS = 900_000;
  return new Date(Math.floor(now.getTime() / SLOT_MS) * SLOT_MS + SLOT_MS);
}

export type SlotValidation =
  | { ok: true; iso: string }
  | { ok: false; message: string };

/**
 * Validates a datetime-local value in the browser's time zone (BOOK-04) and
 * returns the UTC ISO timestamp to send to the API (CONS-07).
 *
 * `new Date("YYYY-MM-DDTHH:mm")` is defined by ECMAScript as a *local* time
 * (only date-only forms are UTC), so no manual offset arithmetic is needed.
 * The round-trip check catches DST spring-forward gaps and impossible dates:
 * the engine shifts e.g. 02:30 to 03:30, which no longer matches the value the
 * user picked. `valueAsDate`/`valueAsNumber` are deliberately not used:
 * valueAsNumber treats the wall clock as UTC and valueAsDate returns null for
 * datetime-local inputs.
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
