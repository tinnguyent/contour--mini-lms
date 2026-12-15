import { expect, test, type Page, type Route } from "@playwright/test";

// Serial: several scenarios toggle the same seeded `past` row and the shared
// local database, so they must not run concurrently.
test.describe.configure({ mode: "serial" });

const PASSWORD = "Password123!";
const STUDENT_A = "student.a@example.com";
const STUDENT_B = "student.b@example.com";

async function signIn(page: Page, email: string) {
  await page.goto("/auth/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await page.waitForURL("**/dashboard");
}

function row(page: Page, reason: RegExp) {
  return page.getByRole("row", { name: reason });
}

/** The Status column (When, Reason, Status, Actions). */
function statusCell(page: Page, reason: RegExp) {
  return row(page, reason).locator("td").nth(2);
}

/** An API-11 consultation item for route-mocked responses. */
function consultationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000111",
    firstName: "Alice",
    lastName: "Nguyen",
    reason: "First page item",
    // Must be parseable: ConsultationRow formats it while rendering.
    scheduledAt: "2030-01-01T14:00:00+00:00",
    status: "scheduled",
    completedAt: null,
    displayStatus: "upcoming",
    createdAt: "2026-12-15T10:00:00+00:00",
    ...overrides,
  };
}

/** An API-31 list envelope for route-mocked responses. */
function pageBody(data: unknown[], offset = 0, hasMore = false) {
  return { data, pagination: { limit: 20, offset, hasMore } };
}

async function fulfillJson(
  route: Route,
  body: unknown,
  status = 200,
): Promise<void> {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

test("redirects anonymous visitors to the login page (AUTH-05)", async ({
  page,
}) => {
  await page.goto("/dashboard");
  await page.waitForURL("**/auth/login");
  await expect(
    page.getByRole("button", { name: "Login", exact: true }),
  ).toBeVisible();
});

test("lists only the student's consultations in scheduled order (STU-01, STU-03)", async ({
  page,
}) => {
  await signIn(page, STUDENT_A);
  await expect(
    page.getByRole("heading", { name: "My consultations" }),
  ).toBeVisible();

  // The seed gives student A one consultation per display status.
  for (const reason of [
    "Course selection",
    "Exam preparation",
    "Essay feedback",
    "Study plan",
  ]) {
    await expect(page.getByText(reason, { exact: true })).toBeVisible();
  }
  // student.b's rows are not visible.
  await expect(page.getByText("Subject questions")).toHaveCount(0);
  await expect(page.getByText("Progress review")).toHaveCount(0);

  const values = await page
    .locator("tbody time")
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("datetime") ?? ""),
    );
  expect(values.length).toBeGreaterThanOrEqual(4);

  // Times render as machine-readable UTC instants and the rows are ascending.
  const times = values.map((value) => Date.parse(value));
  expect(times.every((time) => !Number.isNaN(time))).toBe(true);
  expect(times).toEqual([...times].sort((left, right) => left - right));
});

test("filters by one or more display statuses (STU-02)", async ({ page }) => {
  await signIn(page, STUDENT_A);
  await expect(page.getByText("Course selection", { exact: true })).toBeVisible();

  await page.getByRole("checkbox", { name: "Past", exact: true }).click();
  await expect(row(page, /Exam preparation/)).toBeVisible();
  await expect(page.getByText("Course selection", { exact: true })).toHaveCount(
    0,
  );

  await page.getByRole("checkbox", { name: "Completed", exact: true }).click();
  await expect(row(page, /Exam preparation/)).toBeVisible();
  await expect(row(page, /Essay feedback/)).toBeVisible();

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("Course selection", { exact: true })).toBeVisible();
});

test("marks a past consultation complete and incomplete (STU-04)", async ({
  page,
}) => {
  await signIn(page, STUDENT_A);

  await expect(statusCell(page, /Exam preparation/)).toHaveText("Past");
  await row(page, /Exam preparation/).getByRole("checkbox").click();
  await expect(statusCell(page, /Exam preparation/)).toHaveText("Completed");

  await row(page, /Exam preparation/).getByRole("checkbox").click();
  await expect(statusCell(page, /Exam preparation/)).toHaveText("Past");
});

test("disables the row actions while a mutation is pending (NFR-21)", async ({
  page,
}) => {
  await signIn(page, STUDENT_A);
  await expect(statusCell(page, /Essay feedback/)).toHaveText("Completed");

  // Hold the PATCH open so the pending state is observable, then release it.
  let releasePatch: (() => void) | undefined;
  await page.route("**/api/consultations/*", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.continue();
      return;
    }
    await new Promise<void>((resolve) => {
      releasePatch = resolve;
    });
    await route.continue();
  });

  await row(page, /Essay feedback/).getByRole("checkbox").click();
  await expect.poll(() => typeof releasePatch).toBe("function");
  await expect(
    row(page, /Essay feedback/).getByRole("checkbox"),
  ).toBeDisabled();

  releasePatch?.();
  await expect(statusCell(page, /Essay feedback/)).toHaveText("Past");

  // Restore the seeded fixture (and prove the reverse transition).
  await page.unroute("**/api/consultations/*");
  await row(page, /Essay feedback/).getByRole("checkbox").click();
  await expect(statusCell(page, /Essay feedback/)).toHaveText("Completed");
});

test("cancels an upcoming consultation only after confirmation (STU-04, STU-05)", async ({
  page,
}) => {
  await signIn(page, STUDENT_A);

  // Create a throwaway row through the public API so the seeded fixtures keep
  // their statuses. The slot is future, 15-minute aligned and randomised.
  const slot = new Date(
    Math.ceil(Date.now() / 900_000) * 900_000 +
      5 * 86_400_000 +
      Math.floor(Math.random() * 40) * 900_000,
  );
  const created = await page.request.post("/api/consultations", {
    data: {
      firstName: "Alice",
      lastName: "Nguyen",
      reason: "Cancel me",
      scheduledAt: slot.toISOString(),
    },
  });
  expect(created.status()).toBe(201);

  await page.reload();
  await expect(statusCell(page, /Cancel me/)).toHaveText("Upcoming");

  // Declining the confirmation must leave the consultation untouched.
  page.once("dialog", (dialog) => dialog.dismiss());
  await row(page, /Cancel me/)
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(statusCell(page, /Cancel me/)).toHaveText("Upcoming");

  page.once("dialog", (dialog) => dialog.accept());
  await row(page, /Cancel me/)
    .getByRole("button", { name: "Cancel", exact: true })
    .click();

  await expect(statusCell(page, /Cancel me/)).toHaveText("Cancelled");
  await expect(
    row(page, /Cancel me/).getByRole("button", { name: "Cancel", exact: true }),
  ).toHaveCount(0);
  await expect(row(page, /Cancel me/).getByRole("checkbox")).toHaveCount(0);
});

test("shows the message mapped from the API error code (STU-06, STU-07)", async ({
  page,
}) => {
  // Fail the very first list request, before the dashboard loads, so this
  // covers the initial-load failure path rather than a later refetch.
  await page.route("**/api/consultations*", (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "INTERNAL_ERROR", message: "Something went wrong." },
      }),
    }),
  );

  await signIn(page, STUDENT_A);

  // Next.js renders its own role="alert" route announcer, so match the text.
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Something went wrong. Please try again." }),
  ).toBeVisible();
  // A failed load must not also claim that there are no consultations (M1).
  await expect(page.getByText("No consultations yet.")).toHaveCount(0);
  await expect(
    page.getByText("No consultations match these statuses."),
  ).toHaveCount(0);
  // The failure is not terminal: retry stays available.
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toBeEnabled();
});

test("disables paging on a single page of results (STU-03)", async ({
  page,
}) => {
  await signIn(page, STUDENT_A);

  await expect(page.getByText("Page 1")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Previous", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Next", exact: true }),
  ).toBeDisabled();
});

test("pages through the student list and resets paging when filtering (STU-03, STU-02, API-31)", async ({
  page,
}) => {
  // A controllable clock lets the cached first page become stale (>30s), so
  // returning to it really refetches instead of relying on arbitrary sleeps.
  await page.clock.install();

  // The query string is required so this mock only ever sees the list GET;
  // a PATCH under /api/consultations/{id} must not be swallowed.
  const requests: Array<{ offset: string; status: string | null }> = [];
  await page.route("**/api/consultations?*", (route) => {
    const url = new URL(route.request().url());
    const offset = url.searchParams.get("offset") ?? "0";
    const status = url.searchParams.get("status");
    requests.push({ offset, status });

    if (status === "cancelled") {
      return fulfillJson(
        route,
        pageBody(
          [
            consultationRow({
              id: "00000000-0000-4000-8000-000000000113",
              reason: "Filtered page item",
              status: "cancelled",
              displayStatus: "cancelled",
            }),
          ],
          0,
          false,
        ),
      );
    }

    return fulfillJson(
      route,
      offset === "0"
        ? pageBody(
            [
              consultationRow({
                id: "00000000-0000-4000-8000-000000000111",
                reason: "First page item",
              }),
            ],
            0,
            true,
          )
        : pageBody(
            [
              consultationRow({
                id: "00000000-0000-4000-8000-000000000112",
                reason: "Second page item",
              }),
            ],
            20,
            false,
          ),
    );
  });

  await signIn(page, STUDENT_A);

  const previous = page.getByRole("button", { name: "Previous", exact: true });
  const next = page.getByRole("button", { name: "Next", exact: true });

  // Page 1: hasMore true keeps Next available, Previous is the first page.
  await expect(page.getByText("Page 1")).toBeVisible();
  await expect(page.getByText("First page item")).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();

  await next.click();

  await expect(page.getByText("Second page item")).toBeVisible();
  await expect(page.getByText("Page 2")).toBeVisible();
  await expect(page.getByText("First page item")).toHaveCount(0);
  await expect(previous).toBeEnabled();
  await expect(next).toBeDisabled();
  expect(requests.some((request) => request.offset === "20")).toBe(true);

  // M3: Previous returns to page 1 and refetches it (the cached page is stale
  // after the clock jump), so an offset=0 request is made again.
  await page.clock.fastForward(31_000);
  await previous.click();

  await expect(page.getByText("Page 1")).toBeVisible();
  await expect(page.getByText("First page item")).toBeVisible();
  await expect(page.getByText("Second page item")).toHaveCount(0);
  await expect(previous).toBeDisabled();
  expect(
    requests.filter(
      (request) => request.status === null && request.offset === "0",
    ).length,
  ).toBeGreaterThanOrEqual(2);

  // M4: from page 2, changing the filter must reset the query to offset 0.
  await next.click();
  await expect(page.getByText("Page 2")).toBeVisible();
  await page.getByRole("checkbox", { name: "Cancelled", exact: true }).click();

  await expect(page.getByText("Page 1")).toBeVisible();
  await expect(page.getByText("Filtered page item")).toBeVisible();
  await expect(page.getByText("Second page item")).toHaveCount(0);
  const filteredRequests = requests.filter(
    (request) => request.status === "cancelled",
  );
  expect(filteredRequests.length).toBeGreaterThanOrEqual(1);
  expect(filteredRequests.every((request) => request.offset === "0")).toBe(
    true,
  );

  // Clearing the filter also returns to the unfiltered first page.
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("Page 1")).toBeVisible();
  await expect(page.getByText("First page item")).toBeVisible();
});

test("keeps a recoverable error state when the second page fails (STU-06, STU-07)", async ({
  page,
}) => {
  // Every matching request fails, so React Query's single 5xx retry (see
  // app/providers.tsx) also receives the error and the UI settles on it.
  await page.route("**/api/consultations?*", (route) => {
    const offset =
      new URL(route.request().url()).searchParams.get("offset") ?? "0";

    if (offset === "0") {
      return fulfillJson(
        route,
        pageBody([consultationRow({ reason: "First page item" })], 0, true),
      );
    }

    return fulfillJson(
      route,
      {
        error: {
          code: "INTERNAL_ERROR",
          message: "Something went wrong.",
        },
      },
      500,
    );
  });

  await signIn(page, STUDENT_A);
  await expect(page.getByText("First page item")).toBeVisible();

  await page.getByRole("button", { name: "Next", exact: true }).click();

  // The one code -> message map renders the mapped copy (STU-07).
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Something went wrong. Please try again." }),
  ).toBeVisible();
  // A failed page must not claim that the list is empty (M1).
  await expect(page.getByText("No consultations yet.")).toHaveCount(0);
  await expect(
    page.getByText("No consultations match these statuses."),
  ).toHaveCount(0);

  // The pager stays mounted off page 1, so the failure is recoverable.
  const previous = page.getByRole("button", { name: "Previous", exact: true });
  await expect(previous).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Next", exact: true }),
  ).toBeDisabled();

  await previous.click();
  await expect(page.getByText("Page 1")).toBeVisible();
  await expect(page.getByText("First page item")).toBeVisible();
});

test("shows an empty state when there are no consultations (STU-06)", async ({
  page,
}) => {
  await page.route("**/api/consultations?*", (route) =>
    fulfillJson(route, pageBody([])),
  );

  await signIn(page, STUDENT_A);

  await expect(page.getByText("No consultations yet.")).toBeVisible();
  await expect(page.locator("table")).toHaveCount(0);
  // With no filter there is nothing to clear and no filtered-empty copy.
  await expect(
    page.getByText("No consultations match these statuses."),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Clear filters" }),
  ).toHaveCount(0);
});

test("offers a way back from a filtered empty list (STU-06)", async ({
  page,
}) => {
  // Answer filtered requests with an empty page, unfiltered with one row.
  await page.route("**/api/consultations?*", (route) => {
    const status = new URL(route.request().url()).searchParams.get("status");
    return fulfillJson(
      route,
      pageBody(status ? [] : [consultationRow({ reason: "First page item" })]),
    );
  });

  await signIn(page, STUDENT_A);
  await expect(page.getByText("First page item")).toBeVisible();

  await page.getByRole("checkbox", { name: "Past", exact: true }).click();
  await expect(
    page.getByText("No consultations match these statuses."),
  ).toBeVisible();

  // The header also renders "Clear filters"; use the button in the empty card.
  await page
    .getByText("No consultations match these statuses.")
    .locator("..")
    .getByRole("button", { name: "Clear filters" })
    .click();

  await expect(page.getByText("First page item")).toBeVisible();
});

test("keeps the table inside the viewport on mobile and filters by keyboard (NFR-20)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page, STUDENT_A);

  // Wait for the rows first: measuring overflow before the table exists
  // proves nothing, and the assertions below would pass vacuously.
  await expect(page.locator("table")).toBeVisible();
  await expect(page.getByText("Course selection", { exact: true })).toBeVisible();

  // The table may scroll inside its wrapper, but the page itself must not.
  const pageOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(pageOverflow).toBeLessThanOrEqual(0);

  const pastFilter = page.getByRole("checkbox", { name: "Past", exact: true });
  await pastFilter.focus();
  await page.keyboard.press("Space");

  await expect(pastFilter).toBeChecked();
  await expect(row(page, /Exam preparation/)).toBeVisible();
  await expect(page.getByText("Course selection", { exact: true })).toHaveCount(
    0,
  );
});

test("does not leak one student's cached rows to another account", async ({
  page,
}) => {
  await signIn(page, STUDENT_A);
  await expect(page.getByText("Course selection")).toBeVisible();

  await page.getByRole("button", { name: "Logout" }).click();
  await page.waitForURL("**/auth/login");

  await signIn(page, STUDENT_B);
  await expect(page.getByText("Subject questions")).toBeVisible();
  await expect(page.getByText("Course selection")).toHaveCount(0);
  await expect(page.getByText("Exam preparation")).toHaveCount(0);
});

test("signs other tabs out when one tab logs out", async ({ page }) => {
  await signIn(page, STUDENT_A);
  await expect(page.getByText("Course selection")).toBeVisible();

  // Pages in the same context share cookies and the auth BroadcastChannel.
  const otherTab = await page.context().newPage();
  await otherTab.goto("/dashboard");
  await expect(
    otherTab.getByRole("heading", { name: "My consultations" }),
  ).toBeVisible();

  await otherTab.getByRole("button", { name: "Logout" }).click();

  await otherTab.waitForURL("**/auth/login");
  await page.waitForURL("**/auth/login");
  await otherTab.close();
});

test("reloads a tab when a different user signs in elsewhere", async ({
  page,
}) => {
  await signIn(page, STUDENT_A);
  await expect(page.getByText("Course selection")).toBeVisible();

  const otherTab = await page.context().newPage();
  await signIn(otherTab, STUDENT_B);

  // The first tab re-renders for the new session: Bob's rows, not Alice's.
  await expect(page.getByText("Subject questions")).toBeVisible();
  await expect(page.getByText("Course selection")).toHaveCount(0);
  await otherTab.close();
});

test("reports a failed sign-out and stays signed in", async ({ page }) => {
  await signIn(page, STUDENT_A);

  // Fail the Supabase Auth logout call: no SIGNED_OUT, so no navigation.
  await page.route("**/auth/v1/logout*", (route) => route.abort());
  await page.getByRole("button", { name: "Logout", exact: true }).click();

  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Could not sign out. Please try again." }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Logout", exact: true }),
  ).toBeEnabled();
  await expect(page).toHaveURL(/\/dashboard$/);
});
