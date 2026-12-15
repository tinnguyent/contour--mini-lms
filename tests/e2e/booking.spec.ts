import { expect, test, type Page } from "@playwright/test";

// Serial: the scenarios share one local database and the booking created below.
test.describe.configure({ mode: "serial" });

// A zone with daylight saving time makes the DST-gap case and the local->UTC
// conversion deterministic; times are otherwise asserted as absolute instants.
test.use({ timezoneId: "America/New_York" });

const PASSWORD = "Password123!";
const STUDENT_B = "student.b@example.com";
// Unique per run so repeated runs and T9's fixtures cannot collide.
const REASON = `T10 booking ${Date.now()}`;

let bookingSlot = "";

async function signIn(page: Page) {
  await page.goto("/auth/login");
  await page.getByLabel("Email").fill(STUDENT_B);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await page.waitForURL("**/dashboard");
}

function row(page: Page, text: string) {
  return page.getByRole("row", { name: text });
}

/** Columns: When, Reason, Status, Actions. */
function statusCell(page: Page, text: string) {
  return row(page, text).locator("td").nth(2);
}

/**
 * A future local `datetime-local` value at 10:xx, which avoids wall-clock
 * hours that can be skipped by a DST transition.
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

test("pre-fills from the profile, books, and leaves the profile unchanged (BOOK-01..03)", async ({
  page,
}) => {
  await signIn(page);

  await page.getByRole("button", { name: "Book consultation" }).click();
  await expect(page.getByLabel("First name", { exact: true })).toHaveValue(
    "Bob",
  );
  await expect(page.getByLabel("Last name", { exact: true })).toHaveValue(
    "Tran",
  );

  bookingSlot = await futureSlot(
    page,
    30 + Math.floor(Math.random() * 20),
    Math.floor(Math.random() * 4) * 15,
  );
  const expected = await expectedInstant(page, bookingSlot);

  await page.getByLabel("First name", { exact: true }).fill("Bobby");
  await page.getByLabel("Last name", { exact: true }).fill("Tran-Edited");
  await page.getByLabel("Reason", { exact: true }).fill(REASON);
  await page.getByLabel("Date and time", { exact: true }).fill(bookingSlot);
  await page.getByRole("button", { name: "Book consultation" }).click();

  await expect(row(page, REASON)).toBeVisible();
  const stored = await row(page, REASON)
    .locator("time")
    .getAttribute("datetime");
  expect(Date.parse(stored ?? "")).toBe(Date.parse(expected));

  // The edited names were a snapshot, not a profile update (BOOK-03): after a
  // reload the server-side prefill is still the original profile.
  await page.reload();
  await page.getByRole("button", { name: "Book consultation" }).click();
  await expect(page.getByLabel("First name", { exact: true })).toHaveValue(
    "Bob",
  );
  await expect(page.getByLabel("Last name", { exact: true })).toHaveValue(
    "Tran",
  );
  await page.getByRole("button", { name: "Close", exact: true }).click();
});

test("shows the slot-conflict message for a duplicate slot (STU-07)", async ({
  page,
}) => {
  await signIn(page);

  await page.getByRole("button", { name: "Book consultation" }).click();
  await page.getByLabel("Reason", { exact: true }).fill(`${REASON} duplicate`);
  await page.getByLabel("Date and time", { exact: true }).fill(bookingSlot);
  await page.getByRole("button", { name: "Book consultation" }).click();

  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "You already have a consultation at this time." }),
  ).toBeVisible();
  // The form is not closed on failure: the user can pick another slot.
  await expect(
    page.getByRole("button", { name: "Book consultation" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Close", exact: true }).click();
});

test("rejects past, misaligned and DST-gap slots client-side (BOOK-04)", async ({
  page,
}) => {
  await signIn(page);

  let posts = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      request.url().includes("/api/consultations")
    ) {
      posts += 1;
    }
  });

  await page.getByRole("button", { name: "Book consultation" }).click();
  await page.getByLabel("Reason", { exact: true }).fill(`${REASON} invalid`);
  const slotField = page.getByLabel("Date and time", { exact: true });
  const submit = page.getByRole("button", { name: "Book consultation" });

  await slotField.fill("2020-01-01T10:00");
  await submit.click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Choose a time in the future." }),
  ).toBeVisible();

  await slotField.fill("2035-01-01T10:07");
  await submit.click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Choose a time on a 15-minute slot." }),
  ).toBeVisible();

  // 2030-03-10 02:30 does not exist in America/New_York (spring-forward gap).
  await slotField.fill("2030-03-10T02:30");
  await submit.click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Choose a valid date and time." }),
  ).toBeVisible();

  expect(posts).toBe(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
});

test("reschedules an upcoming consultation and hides the action elsewhere (BOOK-06, STU-04)", async ({
  page,
}) => {
  await signIn(page);

  const target = await futureSlot(
    page,
    55 + Math.floor(Math.random() * 20),
    Math.floor(Math.random() * 4) * 15,
  );
  const expected = await expectedInstant(page, target);

  await expect(row(page, REASON)).toBeVisible();
  await row(page, REASON)
    .getByRole("button", { name: "Reschedule" })
    .click();
  await page.getByLabel("New date and time", { exact: true }).fill(target);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect
    .poll(async () => {
      const stored = await row(page, REASON)
        .locator("time")
        .getAttribute("datetime");
      return Date.parse(stored ?? "");
    })
    .toBe(Date.parse(expected));
  await expect(statusCell(page, REASON)).toHaveText("Upcoming");
  await expect(
    row(page, REASON).getByRole("button", { name: "Reschedule" }),
  ).toBeVisible();

  // A past row must not offer reschedule.
  await expect(
    row(page, "Progress review").getByRole("button", { name: "Reschedule" }),
  ).toHaveCount(0);
});

test("displays the mapped invalid-state error from the server (STU-07)", async ({
  page,
}) => {
  await signIn(page);

  await page.route("**/api/consultations/*", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.continue();
      return;
    }
    await route.fulfill({
      status: 409,
      contentType: "application/json",
      body: JSON.stringify({
        error: {
          code: "INVALID_STATE",
          message:
            "This action is not allowed for the consultation's current status.",
        },
      }),
    });
  });

  const seeded = row(page, "Subject questions");
  await expect(seeded).toBeVisible();
  await seeded.getByRole("button", { name: "Reschedule" }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(
    seeded
      .getByRole("alert")
      .filter({
        hasText:
          "This action is not allowed for the consultation's current status.",
      }),
  ).toBeVisible();
  // The editor stays open; the message came from the shared code -> text map.
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeEnabled();

  await page.unroute("**/api/consultations/*");
});

test("keeps the booking form and editor inside the viewport on mobile (NFR-20)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page);

  await page.getByRole("button", { name: "Book consultation" }).click();
  await expect(page.getByLabel("Date and time", { exact: true })).toBeVisible();
  const withForm = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(withForm).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();

  // The editor has a minimum width; the table card scrolls, not the page.
  await row(page, "Subject questions")
    .getByRole("button", { name: "Reschedule" })
    .click();
  await expect(
    page.getByLabel("New date and time", { exact: true }),
  ).toBeVisible();
  const withEditor = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(withEditor).toBeLessThanOrEqual(0);
});
