import { expect, test } from "@playwright/test";

// Proves HeroUI v3 renders and responds on this stack, and keeps a visual
// baseline of the console tokens and the kill switch mark.
test("dev kit · HeroUI renders and is interactive", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/dev/kit");
  await expect(page.getByRole("heading", { name: "Console kit" })).toBeVisible();

  // HeroUI's styles are applied (primary button uses the mapped accent).
  const primary = page.getByRole("button", { name: "Request access" });
  await expect(primary).toHaveCSS("background-color", "rgb(31, 122, 224)");

  // React Aria behaviour works: switch toggles, tooltip opens on focus.
  const sw = page.getByRole("switch", { name: "Auto-revoke on canary trip" });
  await expect(sw).toBeChecked();
  await sw.click({ force: true });
  await expect(sw).not.toBeChecked();
  await page.getByRole("button", { name: "Kill switch" }).focus();
  await expect(page.getByRole("tooltip")).toHaveText("Kill switch · revoke all access");

  // Instrument Sans is the console font.
  const family = await page.locator("main").evaluate((el) => getComputedStyle(el).fontFamily);
  expect(family).toMatch(/Instrument Sans/);

  await page.keyboard.press("Escape");
  await sw.click({ force: true });
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await expect(page).toHaveScreenshot("dev-kit.png");
  expect(errors).toEqual([]);
});
