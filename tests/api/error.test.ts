import { describe, expect, it } from "vitest";

import {
  ApiError,
  API_ERROR_MESSAGES,
  apiErrorMessage,
  type ApiErrorCode,
} from "@/lib/api/error";

// Every API-20 code must have one user-facing message (T9 acceptance
// criterion: "One code -> message map, used by all screens"). The list is
// explicit so a new code added to the union without a message fails here too.
const CODES: ApiErrorCode[] = [
  "VALIDATION_ERROR",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "SLOT_TAKEN",
  "INVALID_STATE",
  "SLOT_IN_PAST",
  "SLOT_NOT_ALIGNED",
  "INTERNAL_ERROR",
];

describe("API error messages (T9)", () => {
  it("defines a non-empty message for every API-20 code", () => {
    expect(Object.keys(API_ERROR_MESSAGES).sort()).toEqual([...CODES].sort());
    for (const code of CODES) {
      expect(apiErrorMessage(code)).toBeTruthy();
      expect(apiErrorMessage(code)).toBe(API_ERROR_MESSAGES[code]);
    }
  });

  it("uses the spec wording for the slot conflict (STU-07)", () => {
    expect(apiErrorMessage("SLOT_TAKEN")).toBe(
      "You already have a consultation at this time.",
    );
  });

  it("never exposes internal details in the generic message (API-23)", () => {
    expect(apiErrorMessage("INTERNAL_ERROR")).not.toMatch(/sql|table|column/i);
  });
});

describe("ApiError", () => {
  it("carries the HTTP status and the public code", () => {
    const error = new ApiError(409, "SLOT_TAKEN");
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(409);
    expect(error.code).toBe("SLOT_TAKEN");
  });
});
