import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

const routes = [
  "/login", "/dashboard", "/dashboard/secrets", "/dashboard/leases",
  "/dashboard/access-requests", "/dashboard/audit", "/dashboard/workspace",
  "/dashboard/project", "/dashboard/security", "/dashboard/account",
];

for (const path of routes) {
  test(`axe checks ${path}`, async ({ page }) => {
    await mockApi(page, { signedIn: path !== "/login" });
    await page.goto(path);
    await expect(page.locator(path === "/login" ? "#login-work-email" : "#console-main h1").first()).toBeVisible();
    await expect(page.locator("#console-main .animate-pulse:visible")).toHaveCount(0);
    await page.evaluate(() => document.fonts.ready);
    const { violations } = await new AxeBuilder({ page }).analyze();
    const issues = violations.filter(v => v.impact === "serious" || v.impact === "critical")
      .map(v => ({ rule: v.id, count: v.nodes.length, examples: v.nodes.slice(0, 3).map(n => [n.target, n.html.slice(0, 150), n.failureSummary]) }));
    expect(issues).toEqual([]);
  });
}

for (const [section, action] of [
  ["project", "Delete project"], ["workspace", "Leave workspace"],
  ["workspace", "Delete workspace"], ["account", "Delete account"],
]) {
  test(`${action} traps Tab and restores focus on Escape`, async ({ page }) => {
    await mockApi(page, { signedIn: true });
    await page.goto(`/dashboard/${section}`);
    const trigger = page.getByRole("button", { name: action, exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading")).toContainText(action!);
    for (const key of ["Shift+Tab", "Tab", "Tab", "Tab", "Tab", "Tab"]) {
      await page.keyboard.press(key);
      await expect(dialog.locator(":focus")).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  });
}

test("keyboard opens navigation and its menu, then Escape unwinds both", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page, { signedIn: true });
  await page.goto("/dashboard/workspace");
  const trigger = page.getByRole("button", { name: "Open navigation" });
  await expect(trigger).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  const drawer = page.getByRole("dialog", { name: "Main" });
  const switcher = drawer.getByRole("button", { name: "Switch workspace" });
  await expect(switcher).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(switcher).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("console overlays contain keyboard focus and return it when dismissed", async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.goto("/dashboard");
  for (const name of [/^Search/, /^Inbox,/, /^Kill switch$/]) {
    const trigger = page.getByRole("button", { name });
    await expect(trigger).toBeVisible();
    await trigger.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(dialog).toBeVisible();
    for (const key of ["Tab", "Shift+Tab", "Shift+Tab", "Tab"]) {
      await page.keyboard.press(key);
      await expect(dialog.locator(":focus")).toHaveCount(1);
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
  }
});

test("project deletion requires the selected name and links to blockers", async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.route("**/api/projects/prj_payments", async route => {
    if (route.request().method() !== "DELETE") return route.fallback();
    await route.fulfill({
      status: 409, headers: { "access-control-allow-origin": "*" },
      json: { error: "PROJECT_BLOCKED", message: "Resolve these items first.", blockers: [
        { kind: "databases", count: 2 }, { kind: "requests", count: 1 }, { kind: "SCOPED_PROXY", count: 1 },
      ] },
    });
  });
  await page.goto("/dashboard/project");
  await page.getByRole("button", { name: "Delete project" }).click();
  const dialog = page.getByRole("dialog");
  const confirm = dialog.getByRole("button", { name: "Delete project" });
  await dialog.getByRole("textbox").fill("wrong");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill("payments-core");
  await confirm.click();
  await expect(dialog.getByRole("link", { name: "Databases (2)" })).toHaveAttribute("href", "/dashboard/leases?view=databases");
  await expect(dialog.getByRole("link", { name: "Access requests (1)" })).toHaveAttribute("href", "/dashboard/access-requests");
  await expect(dialog.getByRole("link", { name: "Proxy tokens (1)" })).toHaveAttribute("href", "/dashboard/ai-proxy");
});
