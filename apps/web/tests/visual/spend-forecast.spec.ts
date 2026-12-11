import { expect, test } from "@playwright/test";
import { mockApi, NOW } from "./mock-api";

test("proxy cap forecast waits for a second spend sample", async ({ page }) => {
  await page.clock.install({ time: NOW });
  await mockApi(page, { signedIn: true, forecast: true });
  await page.goto("/dashboard/ai-proxy");
  await expect(page.getByText("$2.92 of $5.00")).toBeVisible();
  const forecast = page.getByText(/Cap around .* UTC at this rate/).filter({ visible: true });
  await expect(forecast).toHaveCount(0);
  await page.clock.fastForward(16_000);
  await expect(forecast).toBeVisible();
});
