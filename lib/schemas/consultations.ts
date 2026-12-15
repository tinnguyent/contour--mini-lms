import * as z from "zod";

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
