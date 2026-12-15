import * as z from "zod";

import { isDisplayStatus, type DisplayStatus } from "@/lib/api/consultations";

/**
 * PostgreSQL `btrim(text)` with no second argument removes only spaces
 * (U+0020) from both ends. This is deliberately NOT `String.prototype.trim()`,
 * which also strips tabs, newlines, NBSP and other Unicode whitespace. The
 * database CHECKs use btrim() semantics (DATA-05), so the API must match them.
 */
export function btrim(value: string): string {
  return value.replace(/^ +| +$/g, "");
}

/** Length in Unicode code points, matching PostgreSQL `char_length()` (DATA-05). */
export function codePointLength(value: string): number {
  return [...value].length;
}

// ISO 8601 date-time with an explicit timezone (Z or ±HH:MM) and an optional
// fractional second. The fraction is captured so sub-millisecond precision can
// be rejected instead of silently truncated (JavaScript Date keeps only ms).
// A bare `datetime-local` value without a timezone does not match (CONS-07).
const ISO_WITH_TIMEZONE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.(\d+))?)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Parses an ISO 8601 timestamp that carries an explicit timezone. Returns null
 * when the string is not such a timestamp, does not denote a real instant, or
 * carries non-zero precision finer than milliseconds.
 *
 * JavaScript `Date` only preserves milliseconds, so finer, non-zero digits are
 * never rounded or truncated here: a value like `.000001` would otherwise
 * become `.000` and be mistaken for a valid 15-minute boundary. Extra fractional
 * digits that are all zero (e.g. `.1230`) lose no precision and are accepted.
 */
export function parseIsoWithTimezone(value: string): Date | null {
  const match = ISO_WITH_TIMEZONE.exec(value);
  if (!match) {
    return null;
  }

  const fraction = match[1];
  if (fraction !== undefined && fraction.length > 3) {
    // Anything beyond the third fractional place must be zero.
    if (!/^0+$/.test(fraction.slice(3))) {
      return null;
    }
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * DATA-10: 15-minute alignment including seconds and milliseconds. An exact
 * multiple of 900000 ms since the epoch implies zero seconds, zero milliseconds
 * and a minute that is a multiple of 15. Misaligned values are never rounded.
 */
export function isAlignedTo15Minutes(date: Date): boolean {
  return date.getTime() % 900_000 === 0;
}

function trimmedText(label: string, max: number) {
  return z
    .string()
    .refine((value) => codePointLength(btrim(value)) >= 1, {
      message: `${label} is required.`,
    })
    .refine((value) => codePointLength(btrim(value)) <= max, {
      message: `${label} must be ${max} characters or fewer.`,
    })
    .transform((value) => btrim(value));
}

/**
 * POST /api/consultations body (T5). Rejects unknown fields, including
 * `studentId`, `status`, `completedAt`, `createdAt` and `updatedAt`, so the
 * caller can never influence ownership or derived state (API-03, SEC-20).
 *
 * This schema covers 400-level rules only. Alignment and future checks are
 * 422-level business rules enforced in the service (SEC-11).
 */
export const createConsultationSchema = z.strictObject({
  firstName: trimmedText("First name", 100),
  lastName: trimmedText("Last name", 100),
  reason: trimmedText("Reason", 500),
  scheduledAt: z
    .string()
    .refine((value) => parseIsoWithTimezone(value) !== null, {
      message:
        "scheduledAt must be an ISO 8601 timestamp with an explicit timezone.",
    }),
});

export type CreateConsultationInput = z.infer<typeof createConsultationSchema>;

const DEFAULT_LIST_LIMIT = 20;
const MAX_LIST_LIMIT = 50;
// Query strings carry integers as decimal text; reject signs, decimals and
// other numeric forms (e.g. "1e3") before converting.
const DECIMAL_INTEGER = /^\d+$/;

function splitStatusTokens(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

const statusFilter = z
  .string()
  .optional()
  .transform((value) => splitStatusTokens(value))
  .refine((tokens) => tokens.every((token) => isDisplayStatus(token)), {
    message:
      "status must be one or more of upcoming, past, completed, cancelled.",
  })
  // Safe to narrow: the refine above guarantees every token is a display status.
  .transform((tokens) =>
    tokens.filter((token): token is DisplayStatus => isDisplayStatus(token)),
  );

const limitParam = z
  .string()
  .optional()
  .refine((value) => value === undefined || DECIMAL_INTEGER.test(value), {
    message: `limit must be an integer between 1 and ${MAX_LIST_LIMIT}.`,
  })
  .transform((value) =>
    value === undefined ? DEFAULT_LIST_LIMIT : Number(value),
  )
  .refine((value) => value >= 1 && value <= MAX_LIST_LIMIT, {
    message: `limit must be an integer between 1 and ${MAX_LIST_LIMIT}.`,
  });

const offsetParam = z
  .string()
  .optional()
  .refine((value) => value === undefined || DECIMAL_INTEGER.test(value), {
    message: "offset must be a non-negative integer.",
  })
  .transform((value) => (value === undefined ? 0 : Number(value)))
  // Number.isSafeInteger rejects non-finite values (e.g. a long digit string
  // that converts to Infinity) and anything beyond Number.MAX_SAFE_INTEGER,
  // so out-of-range offsets become a 400 instead of reaching PostgREST as
  // offset=Infinity&limit=NaN (which would surface as a 500).
  .refine((value) => Number.isSafeInteger(value) && value >= 0, {
    message: "offset must be a non-negative safe integer.",
  });

/**
 * GET /api/consultations query (T6, API-30..32). Query-string fields arrive as
 * strings, so each is bounds-checked and coerced. `status` is a comma-separated
 * display-status list; absence, an empty value or only-empty tokens mean "all".
 * Unknown values fail, which the handler maps to 400 VALIDATION_ERROR.
 */
export const listConsultationsSchema = z
  .object({
    status: statusFilter,
    limit: limitParam,
    offset: offsetParam,
  })
  // Each field is individually safe, but the service builds the inclusive range
  // as `range(offset, offset + limit)`. Validate the relationship here so an
  // unsafe endpoint never reaches PostgREST (offset can be safe on its own while
  // offset + limit overflows Number.MAX_SAFE_INTEGER).
  .refine((value) => Number.isSafeInteger(value.offset + value.limit), {
    message: "offset + limit must remain a safe integer.",
    path: ["offset"],
  })
  .transform((value) => ({
    statuses: value.status,
    limit: value.limit,
    offset: value.offset,
  }));

export type ListConsultationsQuery = z.infer<typeof listConsultationsSchema>;
