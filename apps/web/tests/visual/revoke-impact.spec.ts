import { expect, test } from "@playwright/test";
import { mockApi, PROJECT_NAME } from "./mock-api";

test("proxy revoke identifies one grant and allows a review before sending", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true });
  await page.goto("/dashboard/ai-proxy");
  await page.getByRole("table", { name: "Live proxy tokens" }).getByRole("button", { name: "Revoke", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Revoke this proxy token?" });
  await expect(dialog.getByText("1 affected grant")).toBeVisible();
  await expect(dialog.getByText("lse_pxy771")).toBeVisible();
  expect(calls.some((call) => call.path.endsWith("/revoke"))).toBe(false);
  await dialog.getByRole("button", { name: "Confirm revoke" }).click();
  await expect.poll(() => calls.some((call) => call.path.endsWith("/lse_pxy771/revoke"))).toBe(true);
});

test("kill switch can retry a failed scope preview before enabling confirmation", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, retryKillPreview: true });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Kill switch" }).click();
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("textbox", { name: "Project name" }).fill(PROJECT_NAME);
  const submit = dialog.getByRole("button", { name: "Revoke everything" });
  await expect(submit).toBeDisabled();
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog.getByText("What will be revoked · 8 in total")).toBeVisible();
  const production = dialog.getByRole("table", { name: "Grants by environment" }).getByRole("row").filter({ hasText: "Production" });
  await expect(production.getByRole("cell")).toHaveText(["4", "0", "1"]);
  await dialog.getByRole("button", { name: "Show more affected holders" }).click();
  await expect(dialog.getByRole("list", { name: "Who loses access" }).getByRole("listitem")).toHaveCount(7);
  await expect(submit).toBeEnabled();
  expect(calls.some((call) => call.path.endsWith("/kill-switch"))).toBe(false);
});
