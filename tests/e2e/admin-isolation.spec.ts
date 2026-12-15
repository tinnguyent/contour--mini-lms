import { expect, test, type Page } from "@playwright/test";

// TEST-03 flow 2: the admin sees every student's rows read-only, then a seeded
// student with a past consultation completes/uncompletes it and cannot reach
// /admin. Read-only for the admin steps; serial because the steps are ordered.
test.describe.configure({ mode: "serial" });

const PASSWORD = "Password123!";
const ADMIN = "admin@example.com";
const STUDENT_B = "student.b@example.com";

async function signIn(page: Page, email: string, home: string) {
  await page.goto("/auth/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Login", exact: true }).click();
  await page.waitForURL(home);
}

function row(page: Page, text: string | RegExp) {
  return page.getByRole("row", { name: text });
}

/** The Status column, whose index differs between the two tables. */
function statusCell(page: Page, text: string | RegExp, index: number) {
  return row(page, text).locator("td").nth(index);
}

// Admin: When, Student, Reason, Status. Student: When, Reason, Status, Actions.
const ADMIN_STATUS = 3;
const STUDENT_STATUS = 2;

test("shows every student's consultations to the admin, then isolates a student (TEST-03 flow 2)", async ({
  page,
}) => {
  // --- The seeded admin sees every student's rows, read-only (ADM-01..05) --
  await signIn(page, ADMIN, "**/admin");
  await expect(
    page.getByRole("heading", { name: "All consultations" }),
  ).toBeVisible();

  const alice = row(page, /Course selection/);
  await expect(alice).toBeVisible();
  await expect(alice).toContainText("Alice Nguyen");
  await expect(alice).toContainText("student.a@example.com");
  await expect(statusCell(page, /Course selection/, ADMIN_STATUS)).toHaveText(
    "Upcoming",
  );

  const bob = row(page, /Subject questions/);
  await expect(bob).toBeVisible();
  await expect(bob).toContainText("Bob Tran");
  await expect(bob).toContainText("student.b@example.com");

  // No write control anywhere on the admin page.
  await expect(
    page.getByRole("columnheader", { name: "Actions" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Book consultation" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Reschedule" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Cancel", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator("tbody").getByRole("checkbox")).toHaveCount(0);

  // --- A seeded student completes a past row and undoes it (STU-04) --------
  await page.getByRole("button", { name: "Logout", exact: true }).click();
  await page.waitForURL("**/auth/login");
  await signIn(page, STUDENT_B, "**/dashboard");

  await expect(
    statusCell(page, /Progress review/, STUDENT_STATUS),
  ).toHaveText("Past");

  await row(page, /Progress review/).getByRole("checkbox").click();
  await expect(
    statusCell(page, /Progress review/, STUDENT_STATUS),
  ).toHaveText("Completed");

  await row(page, /Progress review/).getByRole("checkbox").click();
  await expect(
    statusCell(page, /Progress review/, STUDENT_STATUS),
  ).toHaveText("Past");

  // --- The student cannot reach the admin page (AUTH-06, API-05) -----------
  await page.goto("/admin");
  await page.waitForURL("**/dashboard");
  await expect(
    page.getByRole("heading", { name: "All consultations" }),
  ).toHaveCount(0);
});
