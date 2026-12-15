import { expect, test, type Locator, type Page } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";

import type { Database } from "../../lib/database.types";
import { loadEnvLocal } from "../support/load-env";

// TEST-03 flow 1: one continuous student journey against a freshly reset local
// database. Every step builds on the previous one, so this file is serial.
test.describe.configure({ mode: "serial" });

// A zone with daylight saving time makes the local -> UTC conversion
// deterministic; times are otherwise asserted as absolute instants.
test.use({ timezoneId: "America/New_York" });

const PASSWORD = "Password123!";

// Every account Flow 1 creates uses this prefix, so cleanup can also recover
// users left behind by an interrupted run (see sweepFlowOneUsers).
const EMAIL_PREFIX = "t12.flow1.";
const STAMP = Date.now();
const EMAIL = `${EMAIL_PREFIX}${STAMP}@example.com`;
const REASON = `T12 lifecycle ${STAMP}`;

// The three seeded profiles (supabase/seed.sql). Cleanup must never touch them.
const SEEDED_PROFILE_IDS = [
  "00000000-0000-0000-0000-000000000001",
  "00000000-0000-0000-0000-00000000000a",
  "00000000-0000-0000-0000-00000000000b",
];

loadEnvLocal();

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SECRET_KEY = process.env.SUPABASE_SECRET_KEY;

/** Test-only service client, used for verification and cleanup only (SEC-02). */
function serviceClient() {
  if (!SUPABASE_URL || !SECRET_KEY) {
    throw new Error(
      "T12 flow 1 needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY in .env.local to clean up the student it signs up.",
    );
  }
  return createClient<Database>(SUPABASE_URL, SECRET_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

type ServiceClient = ReturnType<typeof serviceClient>;

type FlowOneUser = { id: string; email: string };

/**
 * Every Auth user created by Flow 1, across all pages. Pagination mirrors the
 * existing sweep in `tests/api/auth.test.ts`, so a long-lived local database
 * cannot hide a leftover user behind the first page.
 */
async function listFlowOneUsers(admin: ServiceClient): Promise<FlowOneUser[]> {
  const perPage = 1000;
  const found: FlowOneUser[] = [];

  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
    if (error) throw error;

    for (const user of data.users) {
      if (user.email?.startsWith(EMAIL_PREFIX)) {
        found.push({ id: user.id, email: user.email });
      }
    }
    if (data.users.length < perPage) break;
  }

  return found;
}

/**
 * Deletes one Flow 1 user: its consultations first, then the Auth user (which
 * cascades to its profile). `consultations.student_id` has no ON DELETE
 * cascade, so the order is required. The Auth deletion is attempted even when
 * the row deletion fails, and every failure is returned rather than swallowed.
 */
async function deleteFlowOneUser(
  admin: ServiceClient,
  user: FlowOneUser,
): Promise<string[]> {
  const failures: string[] = [];

  const { error: rowsError } = await admin
    .from("consultations")
    .delete()
    .eq("student_id", user.id);
  if (rowsError) {
    failures.push(`consultations: ${rowsError.message}`);
  }

  const { error: userError } = await admin.auth.admin.deleteUser(user.id);
  if (userError) {
    failures.push(`auth user: ${userError.message}`);
  }

  return failures;
}

/**
 * Removes every user Flow 1 created, including ones left behind by an
 * interrupted run. TEST-03 requires a real sign-up, but
 * `supabase/tests/020_rls.test.sql` ("seed: exactly two students") and
 * `tests/services/admin-list.test.ts` (only the seeded students) describe the
 * seed state, so a third student makes both suites fail until a reset.
 * Prefix-scoped: seeded accounts and other specs' users are never touched.
 * Failures are aggregated and thrown, because a silent cleanup failure is the
 * exact problem this exists to prevent.
 */
async function sweepFlowOneUsers(admin: ServiceClient): Promise<void> {
  const users = await listFlowOneUsers(admin);
  const failures: string[] = [];

  for (const user of users) {
    for (const failure of await deleteFlowOneUser(admin, user)) {
      failures.push(`${user.email} -> ${failure}`);
    }
  }

  if (failures.length > 0) {
    throw new Error(
      `Flow 1 cleanup failed (${failures.length} step(s)):\n${failures.join("\n")}`,
    );
  }
}

// Runs after the journey, including when an assertion fails.
test.afterAll(async () => {
  await sweepFlowOneUsers(serviceClient());
});

/**
 * M2: an interrupted run can leave a `t12.flow1.*` user (and its consultation)
 * behind, which makes `npx supabase test db` and `npm test` fail until a reset.
 * This creates that leftover with the service client and asserts the sweep
 * removes it, in the required order, without touching the seeded accounts.
 */
test("cleans up users left behind by an interrupted run", async () => {
  const admin = serviceClient();
  const orphanEmail = `${EMAIL_PREFIX}orphan.${STAMP}@example.com`;

  const { data: created, error: createError } =
    await admin.auth.admin.createUser({
      email: orphanEmail,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { first_name: "Orphan", last_name: "Cleanup" },
    });
  expect(createError).toBeNull();
  const orphanId = created.user?.id;
  if (!orphanId) throw new Error("Could not create the orphan test user.");

  // With a consultation present, deleting the user before its rows would fail
  // on the profiles foreign key, so a successful sweep proves the order.
  const slot = new Date(
    Math.ceil(Date.now() / 900_000) * 900_000 + 7 * 86_400_000,
  ).toISOString();
  const { error: insertError } = await admin.from("consultations").insert({
    student_id: orphanId,
    first_name: "Orphan",
    last_name: "Cleanup",
    reason: "T12 interrupted-run cleanup",
    scheduled_at: slot,
    status: "scheduled",
  });
  expect(insertError).toBeNull();

  await sweepFlowOneUsers(admin);

  const { data: users, error: usersError } = await admin.auth.admin.listUsers({
    page: 1,
    perPage: 1000,
  });
  expect(usersError).toBeNull();
  expect(users.users.some((user) => user.email === orphanEmail)).toBe(false);

  const { data: rows, error: rowsError } = await admin
    .from("consultations")
    .select("id")
    .eq("student_id", orphanId);
  expect(rowsError).toBeNull();
  expect(rows).toEqual([]);

  // The sweep is prefix-scoped: the seeded accounts must still be there.
  const { data: seeded, error: seededError } = await admin
    .from("profiles")
    .select("id")
    .in("id", SEEDED_PROFILE_IDS);
  expect(seededError).toBeNull();
  expect(seeded).toHaveLength(3);
});

function row(page: Page, text: string | RegExp) {
  return page.getByRole("row", { name: text });
}

/** The Status column (When, Reason, Status, Actions). */
function statusCell(page: Page, text: string | RegExp) {
  return row(page, text).locator("td").nth(2);
}

/**
 * A future local date/time value at 10:xx, which avoids wall-clock hours that
 * can be skipped by a DST transition.
 */
async function futureSlot(
  page: Page,
  dayOffset: number,
  minute: number,
): Promise<string> {
  return page.evaluate(
    ({ days, minutes }) => {
      const date = new Date();
      date.setDate(date.getDate() + days);
      date.setHours(10, minutes, 0, 0);
      const pad = (value: number) => String(value).padStart(2, "0");
      return [
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
          date.getDate(),
        )}`,
        `${pad(date.getHours())}:${pad(date.getMinutes())}`,
      ].join("T");
    },
    { days: dayOffset, minutes: minute },
  );
}

/** The absolute instant the browser's local semantics assign to the slot. */
async function expectedInstant(page: Page, value: string): Promise<string> {
  return page.evaluate((slot) => new Date(slot).toISOString(), value);
}

/** Chooses a combined local `YYYY-MM-DDTHH:mm` value in a picker. */
async function chooseSlot(scope: Page | Locator, slot: string) {
  const [date, time] = slot.split("T");
  await scope.getByLabel("Date", { exact: true }).fill(date);
  await scope.getByLabel("Time", { exact: true }).selectOption(time);
}

test("signs up, books, hits the conflict, reschedules and cancels (TEST-03 flow 1)", async ({
  page,
}) => {
  // --- Sign up through the real form (AUTH-01, AUTH-04) --------------------
  await page.goto("/auth/sign-up");
  await page.getByLabel("First name", { exact: true }).fill("Tina");
  await page.getByLabel("Last name", { exact: true }).fill("Lifecycle");
  await page.getByLabel("Email", { exact: true }).fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Repeat Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign up", exact: true }).click();

  // Email confirmation is off locally, so the new student is signed in.
  await page.waitForURL("**/dashboard");
  await expect(
    page.getByRole("heading", { name: "My consultations" }),
  ).toBeVisible();
  await expect(page.getByText("No consultations yet.")).toBeVisible();

  // --- Create through the booking form (BOOK-01, STU-01) -------------------
  const slot = await futureSlot(
    page,
    40 + Math.floor(Math.random() * 20),
    Math.floor(Math.random() * 4) * 15,
  );
  const bookedInstant = await expectedInstant(page, slot);

  await page.getByRole("button", { name: "Book consultation" }).click();
  await page.getByLabel("Reason", { exact: true }).fill(REASON);
  await chooseSlot(page, slot);
  await page.getByRole("button", { name: "Book consultation" }).click();

  await expect(row(page, REASON)).toBeVisible();
  expect(
    Date.parse(
      (await row(page, REASON).locator("time").getAttribute("datetime")) ?? "",
    ),
  ).toBe(Date.parse(bookedInstant));
  await expect(statusCell(page, REASON)).toHaveText("Upcoming");

  // --- The same slot again must be refused (API-22a, STU-07) ---------------
  await page.getByRole("button", { name: "Book consultation" }).click();
  await page.getByLabel("Reason", { exact: true }).fill(`${REASON} duplicate`);
  await chooseSlot(page, slot);
  await page.getByRole("button", { name: "Book consultation" }).click();

  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "You already have a consultation at this time." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  // Only the original consultation exists.
  await expect(
    page.getByText(`${REASON} duplicate`, { exact: true }),
  ).toHaveCount(0);

  // --- Reschedule it (BOOK-06, CONS-02) ------------------------------------
  const target = await futureSlot(
    page,
    70 + Math.floor(Math.random() * 20),
    Math.floor(Math.random() * 4) * 15,
  );
  const targetInstant = await expectedInstant(page, target);

  await row(page, REASON)
    .getByRole("button", { name: "Reschedule", exact: true })
    .click();
  await chooseSlot(row(page, REASON), target);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect
    .poll(async () =>
      Date.parse(
        (await row(page, REASON).locator("time").getAttribute("datetime")) ?? "",
      ),
    )
    .toBe(Date.parse(targetInstant));
  await expect(statusCell(page, REASON)).toHaveText("Upcoming");

  // --- Cancel it after confirmation (STU-05, CONS-03) ----------------------
  page.once("dialog", (dialog) => dialog.accept());
  await row(page, REASON)
    .getByRole("button", { name: "Cancel", exact: true })
    .click();

  await expect(statusCell(page, REASON)).toHaveText("Cancelled");
  await expect(
    row(page, REASON).getByRole("button", { name: "Reschedule", exact: true }),
  ).toHaveCount(0);
  await expect(
    row(page, REASON).getByRole("button", { name: "Cancel", exact: true }),
  ).toHaveCount(0);

  // --- It appears under the cancelled filter (STU-02, STU-04) --------------
  await page.getByRole("checkbox", { name: "Cancelled", exact: true }).click();
  await expect(row(page, REASON)).toBeVisible();
  await expect(statusCell(page, REASON)).toHaveText("Cancelled");
});
