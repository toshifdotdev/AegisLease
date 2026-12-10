import { expect, test, type Page } from "@playwright/test";
import { mockApi, PROJECT_NAME } from "./mock-api";

// Behaviour of the Phase 1 console shell. Screenshots live in pages.spec.ts.

async function openConsole(page: Page, path = "/dashboard") {
  const calls = await mockApi(page, { signedIn: true });
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 15_000 });
  return calls;
}
const sidebarWidth = (page: Page) => page.locator("#console-navigation").evaluate((el) => Math.round(el.getBoundingClientRect().width));

test("legacy ?tab= links forward to the new routes and keep their parameters", async ({ page }) => {
  await openConsole(page, "/dashboard?tab=leases");
  await expect(page).toHaveURL(/\/dashboard\/leases$/);
  await expect(page.getByRole("heading", { level: 1, name: "Database leases" })).toBeVisible();

  await page.goto("/dashboard?tab=billing&upgrade=SHIELD&interval=monthly");
  await expect(page).toHaveURL(/\/dashboard\/billing\?upgrade=SHIELD&interval=monthly$/);

  await page.goto("/dashboard?upgrade=WARD");
  await expect(page).toHaveURL(/\/dashboard\/billing\?upgrade=WARD$/);
});

test("sidebar groups expand, mark the current page and navigate", async ({ page }) => {
  await openConsole(page);
  const nav = page.getByRole("navigation", { name: "Sections" });
  const access = nav.getByRole("button", { name: "Access" });
  await expect(access).toHaveAttribute("aria-expanded", "false");
  await access.click();
  await expect(access).toHaveAttribute("aria-expanded", "true");
  await nav.getByRole("link", { name: /Access requests/ }).click();
  await expect(page).toHaveURL(/\/dashboard\/access-requests$/);
  await expect(nav.getByRole("link", { name: /Access requests/ })).toHaveAttribute("aria-current", "page");
  // The pending request shows as a count on its nav item.
  await expect(nav.getByLabel("1 waiting")).toBeVisible();
});

test("sidebar collapses with [ and its width is remembered", async ({ page }) => {
  await openConsole(page);
  expect(await sidebarWidth(page)).toBe(236);

  const handle = page.getByRole("separator", { name: "Resize sidebar" });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 3, box.y + 300);
  await page.mouse.down();
  await page.mouse.move(300, box.y + 300, { steps: 8 });
  await page.mouse.up();
  expect(await sidebarWidth(page)).toBe(300);

  await page.keyboard.press("[");
  await expect.poll(() => sidebarWidth(page)).toBe(60);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect.poll(() => sidebarWidth(page)).toBe(60);
  await page.keyboard.press("[");
  await expect.poll(() => sidebarWidth(page)).toBe(300);
});

test("Inbox lists what needs attention and approves a request", async ({ page }) => {
  const calls = await openConsole(page);
  const inboxButton = page.getByRole("button", { name: /^Inbox, 3 items$/ });
  await expect(inboxButton).toBeVisible();
  await inboxButton.click();
  const inbox = page.getByRole("dialog", { name: "Inbox" });
  await expect(inbox.getByText("Canary key used in staging")).toBeVisible();
  await expect(inbox.getByText("Marcus Lee is requesting access")).toBeVisible();
  await expect(inbox.getByText("Revocation not confirmed yet")).toBeVisible();
  await inbox.getByRole("button", { name: "Approve" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/access-requests/req_inc2304/review")?.body).toEqual({ decision: "APPROVED" });
  await expect(page.getByText(/Request approved/)).toBeVisible();
});

test("kill switch shows what it revokes and needs the project name", async ({ page }) => {
  const calls = await openConsole(page);
  await page.getByRole("button", { name: "Kill switch" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("What will be revoked · 5 in total")).toBeVisible();
  const go = dialog.getByRole("button", { name: "Revoke everything" });
  await expect(go).toBeDisabled();
  await dialog.getByLabel("Project name").fill("payments");
  await expect(go).toBeDisabled();
  await dialog.getByLabel("Project name").fill(PROJECT_NAME);
  await expect(go).toBeEnabled();
  await go.click();
  await expect.poll(() => calls.some((c) => c.path === "/api/projects/prj_payments/kill-switch")).toBe(true);
  await expect(page.getByText(/Kill switch ran\. 5 grants revoked/)).toBeVisible();
});

test("⌘K finds pages by keyword and navigates", async ({ page }) => {
  await openConsole(page);
  await page.keyboard.press("Control+k");
  const input = page.getByPlaceholder("Search pages and actions…");
  await expect(input).toBeFocused();
  await input.fill("siem");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\/audit$/);
});

test("environment switch is remembered across pages", async ({ page }) => {
  await openConsole(page);
  await page.getByRole("radio", { name: /Prod/ }).click();
  await expect(page.getByRole("heading", { name: /Databases in Production/ })).toBeVisible();
  await page.goto("/dashboard/leases");
  await expect(page.getByRole("radio", { name: /Prod/ })).toHaveAttribute("aria-checked", "true");
});
