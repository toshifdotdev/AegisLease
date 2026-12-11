import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("database cards expose live and ended lease intervals with keyboard-readable details", async ({ page }) => {
  await mockApi(page, { signedIn: true, history: true });
  await page.goto("/dashboard/leases?view=databases");
  const history = page.getByRole("region", { name: "24-hour access history for payments-prod-primary" });
  const ended = history.getByRole("button", { name: /cory@kestrel.systems/ });
  await ended.focus();
  await expect(ended).toHaveAttribute("aria-pressed", "true");
  await expect(history.getByText(/cory@kestrel.systems/)).toBeVisible();
  await expect(history.getByRole("button", { name: /clara@kestrel.systems.*Active now/ })).toBeVisible();
});
