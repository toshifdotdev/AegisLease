import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

const link = "/dashboard/access-requests?request=req_inc2304";

test("a cold review link survives phone sign-in and ends at the normal review endpoint", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await mockApi(page, { signedIn: false, reviewLink: "pending" });
  await page.goto(link);
  await expect(page).toHaveURL(/\/login\?next=/);
  expect(new URL(page.url()).searchParams.get("next")).toBe(link);
  await page.locator("#login-work-email").fill("clara@kestrel.systems");
  await page.locator("#login-password").fill("TestFixturePassword42!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review access request" })).toBeVisible();
  await expect(page.getByText("Reporting services")).toBeVisible();
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(() => calls.find((call) => call.path.endsWith("/req_inc2304/review"))?.body).toEqual({ decision: "APPROVED" });
  await expect(page.getByText("This request is no longer pending. It was approved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
});

test("a cold link for a completed request shows its decision", async ({ page }) => {
  await mockApi(page, { signedIn: true, reviewLink: "approved" });
  await page.goto(link);
  await expect(page.getByText("This request is no longer pending. It was approved.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
});
