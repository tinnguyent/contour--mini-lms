import { expect, test, type Page, type Route } from "@playwright/test";

// Read-only: these tests never mutate seeded rows. They run serially because
// each sign-in adds sessions to the same local Auth/PostgREST stack used by the
// T9/T10 specs, and ordered execution keeps failures attributable. Row
// assertions are still reason-scoped (never totals) because other specs create
// and change consultations in parallel.
test.describe.configure({ mode: "serial" });

const PASSWORD = "Password123!";
const ADMIN = "admin@example.com";
const STUDENT_A = "student.a@example.com";

async function signIn(page: Page, email: string) {
  await page.goto("/auth/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
}

function row(page: Page, text: string | RegExp) {
  return page.getByRole("row", { name: text });
}

const STUDENT_ID = "00000000-0000-0000-0000-00000000000a";

/** An API-11 admin item for route-mocked responses. */
function adminRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "00000000-0000-4000-8000-000000000101",
    firstName: "Alice",
    lastName: "Nguyen",
    reason: "Course selection",
    scheduledAt: "2030-01-01T14:00:00+00:00",
    status: "scheduled",
    completedAt: null,
    displayStatus: "upcoming",
    createdAt: "2026-12-15T10:00:00+00:00",
    student: { id: STUDENT_ID, email: "student.a@example.com" },
    ...overrides,
  };
}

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

test("redirects anonymous visitors to the login page (AUTH-05, SEC-21)", async ({
  page,
}) => {
  await page.goto("/admin");
  await page.waitForURL("**/auth/login");
  await expect(
    page.getByRole("button", { name: "Login", exact: true }),
  ).toBeVisible();
});

test("sends a student back to /dashboard and rejects the admin API (AUTH-06, API-05)", async ({
  page,
}) => {
  await signIn(page, STUDENT_A);
  await page.waitForURL("**/dashboard");

  await page.goto("/admin");
  await page.waitForURL("**/dashboard");
  await expect(
    page.getByRole("heading", { name: "All consultations" }),
  ).toHaveCount(0);

  // The API is the authoritative gate, not just the page redirect.
  const response = await page.request.get("/api/admin/consultations");
  expect(response.status()).toBe(403);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: "FORBIDDEN" },
  });
});

test("lands an admin on /admin and keeps them out of /dashboard (AUTH-04, AUTH-06)", async ({
  page,
}) => {
  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");
  await expect(
    page.getByRole("heading", { name: "All consultations" }),
  ).toBeVisible();

  await page.goto("/dashboard");
  await page.waitForURL("**/admin");
});

test("lists every student's consultations read-only in ascending order (ADM-01..03, ADM-05)", async ({
  page,
}) => {
  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");

  // Names come from the consultation snapshot, email from the embedded profile.
  const alice = row(page, /Course selection/);
  await expect(alice).toBeVisible();
  await expect(alice).toContainText("Alice Nguyen");
  await expect(alice).toContainText("student.a@example.com");

  const bob = row(page, /Subject questions/);
  await expect(bob).toBeVisible();
  await expect(bob).toContainText("Bob Tran");
  await expect(bob).toContainText("student.b@example.com");

  // ADM-01: the display status is rendered for the known rows. Columns are
  // When (0), Student (1), Reason (2), Status (3). "Course selection" is
  // upcoming and "Study plan" is cancelled in the seed; neither is mutated by
  // the other specs.
  await expect(alice.locator("td").nth(3)).toHaveText("Upcoming");
  await expect(row(page, /Study plan/).locator("td").nth(3)).toHaveText(
    "Cancelled",
  );

  // ADM-02: rows are ordered by scheduled_at ascending.
  const times = await page
    .locator("tbody time")
    .evaluateAll((elements) =>
      elements.map((element) => element.getAttribute("datetime") ?? ""),
    );
  expect(times.length).toBeGreaterThanOrEqual(4);
  const instants = times.map((value) => Date.parse(value));
  expect(instants.every((instant) => !Number.isNaN(instant))).toBe(true);
  expect(instants).toEqual([...instants].sort((left, right) => left - right));

  // ADM-05: four read-only columns, no write controls anywhere.
  await expect(page.getByRole("columnheader", { name: "When" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Student" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Reason" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Status" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Actions" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("button", { name: "Book consultation" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Reschedule" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("tbody").getByRole("checkbox")).toHaveCount(0);
});
test("shows a loading state until the admin list arrives (STU-06 analogue)", async ({
  page,
}) => {
  // Hold the first list request open so the pending state is observable.
  let release: (() => void) | undefined;
  await page.route("**/api/admin/consultations*", async (route) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.continue();
  });

  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");

  await expect(page.locator('[role="status"][aria-busy="true"]')).toBeVisible();
  await expect.poll(() => typeof release).toBe("function");
  release?.();

  await expect(page.locator('[role="status"][aria-busy="true"]')).toHaveCount(0);
  await expect(row(page, /Course selection/)).toBeVisible();
});

test("shows the mapped error without claiming the list is empty (STU-06, STU-07)", async ({
  page,
}) => {
  await page.route("**/api/admin/consultations*", (route) =>
    fulfillJson(
      route,
      { error: { code: "INTERNAL_ERROR", message: "Something went wrong." } },
      500,
    ),
  );

  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");

  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Something went wrong. Please try again." }),
  ).toBeVisible();
  await expect(page.getByText("No consultations found.")).toHaveCount(0);
  await expect(
    page.getByText("No consultations match these statuses."),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Try again", exact: true }),
  ).toBeEnabled();
});

test("shows an empty state when there are no consultations", async ({ page }) => {
  await page.route("**/api/admin/consultations*", (route) =>
    fulfillJson(route, pageBody([])),
  );

  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");

  await expect(page.getByText("No consultations found.")).toBeVisible();
  await expect(page.locator("table")).toHaveCount(0);
});

test("filters the list by display status and clears the filter (ADM-04)", async ({
  page,
}) => {
  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");
  await expect(row(page, /Course selection/)).toBeVisible();

  await page.getByRole("checkbox", { name: "Cancelled", exact: true }).click();
  await expect(row(page, /Study plan/)).toBeVisible();
  await expect(row(page, /Course selection/)).toHaveCount(0);

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(row(page, /Course selection/)).toBeVisible();
});

test("offers a way back from a filtered empty list", async ({ page }) => {
  // Answer filtered requests with an empty page, unfiltered with one row.
  await page.route("**/api/admin/consultations*", (route) => {
    const status = new URL(route.request().url()).searchParams.get("status");
    return fulfillJson(route, pageBody(status ? [] : [adminRow()]));
  });

  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");
  await expect(row(page, /Course selection/)).toBeVisible();

  await page.getByRole("checkbox", { name: "Past", exact: true }).click();
  await expect(
    page.getByText("No consultations match these statuses."),
  ).toBeVisible();

  await page
    .getByText("No consultations match these statuses.")
    .locator("..")
    .getByRole("button", { name: "Clear filters" })
    .click();
  await expect(row(page, /Course selection/)).toBeVisible();
});

test("pages through the admin list and resets paging when filtering (ADM-02, ADM-04, API-31)", async ({
  page,
}) => {
  // A controllable clock lets the cached first page become stale (>30s), so
  // returning to it really refetches instead of relying on arbitrary sleeps.
  await page.clock.install();

  const requests: Array<{ offset: string; status: string | null }> = [];
  await page.route("**/api/admin/consultations*", (route) => {
    const url = new URL(route.request().url());
    const offset = url.searchParams.get("offset") ?? "0";
    const status = url.searchParams.get("status");
    requests.push({ offset, status });

    if (status === "cancelled") {
      return fulfillJson(
        route,
        pageBody(
          [
            adminRow({
              id: "00000000-0000-4000-8000-000000000103",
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
              adminRow({
                id: "00000000-0000-4000-8000-000000000101",
                reason: "First page item",
              }),
            ],
            0,
            true,
          )
        : pageBody(
            [
              adminRow({
                id: "00000000-0000-4000-8000-000000000102",
                reason: "Second page item",
              }),
            ],
            20,
            false,
          ),
    );
  });

  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");

  const previous = page.getByRole("button", { name: "Previous", exact: true });
  const next = page.getByRole("button", { name: "Next", exact: true });

  await expect(page.getByText("Page 1")).toBeVisible();
  await expect(page.getByText("First page item")).toBeVisible();
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();

  await next.click();

  await expect(page.getByText("Second page item")).toBeVisible();
  await expect(page.getByText("Page 2")).toBeVisible();
  await expect(previous).toBeEnabled();
  await expect(next).toBeDisabled();
  expect(requests.some((request) => request.offset === "20")).toBe(true);

  // M3: Previous returns to page 1 and refetches it (the cached page is stale
  // after the clock jump), so an offset=0 request is made again.
  await page.clock.fastForward(31_000);
  await previous.click();

  await expect(page.getByText("Page 1")).toBeVisible();
  await expect(page.getByText("First page item")).toBeVisible();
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

test("keeps the table inside the viewport on mobile and filters by keyboard (NFR-20)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");

  // Wait for the rows first: measuring overflow on an empty page proves nothing.
  await expect(page.locator("table")).toBeVisible();
  await expect(row(page, /Course selection/)).toBeVisible();

  const pageOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(pageOverflow).toBeLessThanOrEqual(0);

  const cancelled = page.getByRole("checkbox", {
    name: "Cancelled",
    exact: true,
  });
  await cancelled.focus();
  await page.keyboard.press("Space");

  await expect(cancelled).toBeChecked();
  await expect(row(page, /Study plan/)).toBeVisible();
  await expect(row(page, /Course selection/)).toHaveCount(0);
});

test("does not expose the admin list to a student account on the same browser", async ({
  page,
}) => {
  await signIn(page, ADMIN);
  await page.waitForURL("**/admin");
  await expect(row(page, /Course selection/)).toBeVisible();

  await page.getByRole("button", { name: "Logout" }).click();
  await page.waitForURL("**/auth/login");

  await signIn(page, STUDENT_A);
  await page.waitForURL("**/dashboard");
  await expect(
    page.getByRole("heading", { name: "All consultations" }),
  ).toHaveCount(0);

  await page.goto("/admin");
  await page.waitForURL("**/dashboard");
  await expect(row(page, /Course selection/)).toHaveCount(0);
});

