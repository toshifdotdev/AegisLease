import { expect, test, type Page } from "@playwright/test";
import { mockApi } from "./mock-api";

// Waits for fonts and entrance animations, then hides the WebGL hero
// canvases (they animate every frame) so screenshots are repeatable.
async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1200);
  await page.addStyleTag({ content: "canvas{visibility:hidden!important}" });
  // Stop every requestAnimationFrame loop (WebGL hero, cursor torch) so the
  // page stops repainting; entrance animations have finished by now.
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await page.waitForTimeout(100);
}
const masks = (_page: Page) => [];

const publicPages: Array<[string, string]> = [
  ["home", "/"],
  ["login", "/login"],
  ["register", "/register"],
  ["forgot-password", "/forgot-password"],
  ["pricing", "/pricing"],
  ["docs", "/docs"],
  ["security", "/security"],
  ["privacy", "/privacy"],
  ["terms", "/terms"],
  ["burn", "/burn"],
  ["not-found", "/no-such-page"],
];

for (const [name, path] of publicPages) {
  test(`public · ${name}`, async ({ page }) => {
    await mockApi(page, { signedIn: false });
    await page.goto(path);
    await settle(page);
    await expect(page).toHaveScreenshot(`public-${name}.png`, { mask: masks(page) });
  });
}

const consoleTabs: Array<[string, string]> = [
  ["overview", "/dashboard"],
  ["leases", "/dashboard/leases"],
];

for (const [name, path] of consoleTabs) {
  test(`console · ${name}`, async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15_000 });
    await settle(page);
    await expect(page).toHaveScreenshot(`console-${name}.png`, { mask: masks(page) });
  });
}

test("login · mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, { signedIn: false });
  await page.goto("/login");
  await settle(page);
  await expect(page).toHaveScreenshot("public-login-mobile.png", { mask: masks(page) });
});
