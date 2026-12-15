import { describe, expect, it } from "vitest";

import { signUpSchema } from "@/lib/schemas/signup";

const valid = {
  email: "student@example.com",
  password: "Password123!",
  firstName: "Ada",
  lastName: "Lovelace",
};

describe("signUpSchema", () => {
  it("accepts valid input and trims the names", () => {
    const result = signUpSchema.safeParse({
      ...valid,
      firstName: "  Ada  ",
      lastName: "  Lovelace  ",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data.firstName).toBe("Ada");
    expect(result.data.lastName).toBe("Lovelace");
  });

  it("rejects whitespace-only first and last names", () => {
    expect(signUpSchema.safeParse({ ...valid, firstName: "   " }).success).toBe(
      false,
    );
    expect(signUpSchema.safeParse({ ...valid, lastName: "   " }).success).toBe(
      false,
    );
  });

  it("rejects a missing (empty) name", () => {
    expect(signUpSchema.safeParse({ ...valid, firstName: "" }).success).toBe(
      false,
    );
    expect(signUpSchema.safeParse({ ...valid, lastName: "" }).success).toBe(
      false,
    );
  });

  it("rejects an over-long name (>100 characters)", () => {
    expect(
      signUpSchema.safeParse({ ...valid, firstName: "a".repeat(101) }).success,
    ).toBe(false);
  });

  it("rejects an invalid email", () => {
    expect(signUpSchema.safeParse({ ...valid, email: "not-an-email" }).success).toBe(
      false,
    );
  });

  it("rejects a too-short password", () => {
    expect(signUpSchema.safeParse({ ...valid, password: "short" }).success).toBe(
      false,
    );
  });
});
