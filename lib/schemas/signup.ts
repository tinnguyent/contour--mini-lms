import * as z from "zod";

/**
 * Sign-up form validation (STACK-06). It mirrors the database rules so the user
 * gets fast feedback, but the database trigger and CHECK constraints remain the
 * final authority (DATA-01..04).
 *
 * first_name / last_name are trimmed and must be 1..100 characters, matching
 * the btrim() semantics of the profiles table.
 */
export const signUpSchema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(6, "Password must be at least 6 characters."),
  firstName: z
    .string()
    .trim()
    .min(1, "First name is required.")
    .max(100, "First name must be 100 characters or fewer."),
  lastName: z
    .string()
    .trim()
    .min(1, "Last name is required.")
    .max(100, "Last name must be 100 characters or fewer."),
});

export type SignUpInput = z.infer<typeof signUpSchema>;
