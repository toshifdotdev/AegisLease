import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("the Inbox shows owned grants expiring within five minutes and can extend a PostgreSQL lease", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, expiring: true });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /^Inbox,/ }).click();
  const inbox = page.getByRole("dialog", { name: "Inbox" });
  await expect(inbox.getByRole("link", { name: "Your lease expires soon" })).toHaveCount(1);
  await expect(inbox.getByRole("link", { name: "Your proxy token expires soon" })).toHaveAttribute("href", "/dashboard/ai-proxy");
  await inbox.getByRole("button", { name: "Extend by 30 minutes" }).click();
  await expect.poll(() => calls.find((call) => call.path.endsWith("/lse_b91e04/renew"))?.body).toEqual({ additionalSeconds: 1800 });
  await expect(inbox.getByRole("link", { name: "Your lease expires soon" })).toHaveCount(0);
  await expect(inbox.getByRole("link", { name: "Your proxy token expires soon" })).toBeVisible();
});
