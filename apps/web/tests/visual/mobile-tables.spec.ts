import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test.use({ viewport: { width: 390, height: 844 } });

test("phone proxy token cards fit the viewport and show spend and revoke", async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto("/dashboard/ai-proxy");
  const table = page.getByRole("table", { name: "Live proxy tokens" });
  const token = table.locator("tbody tr").first();
  await expect(token).toHaveCSS("display", "grid");
  await expect(token.getByText("agent:support-triage", { exact: true })).toBeVisible();
  await expect(token.getByText("186 of 200")).toBeInViewport();
  await expect(token.getByText("$3.72 of $5.00")).toBeInViewport();
  await expect(token.getByText("Time left", { exact: true })).toBeVisible();
  const revoke = token.getByRole("button", { name: "Revoke" });
  await expect(revoke).toBeInViewport();
  expect(await table.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBeLessThanOrEqual(1);
  await revoke.click();
  await expect(page.getByRole("dialog", { name: "Revoke this proxy token?" })).toBeVisible();
});

test("phone request cards show the entire reason and keep approval controls in view", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, productionReview: "partial" });
  await page.goto("/dashboard/access-requests");
  const table = page.getByRole("table", { name: "Access requests" });
  const request = table.locator("tbody tr").filter({ hasText: "INC-2304: reconcile failed payout batch" });
  await expect(request).toHaveCSS("display", "grid");
  await expect(request.getByText(/marcus\.lee@kestrel\.systems/)).toBeVisible();
  await expect(request.getByText("Read & write")).toBeVisible();
  await expect(request.getByText("INC-2304: reconcile failed payout batch", { exact: true })).toBeVisible();
  await expect(request.getByText(/1 of 2 approvals/)).toBeVisible();
  expect(await table.evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth)).toBeLessThanOrEqual(1);
  const approve = request.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toBeInViewport();
  await approve.click();
  await expect.poll(() => calls.find((call) => call.path.endsWith("/req_inc2304/review"))?.body).toMatchObject({ decision: "APPROVED" });
});
