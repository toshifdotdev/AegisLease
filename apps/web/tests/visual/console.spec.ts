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

test("sidebar lists sections under group headings, marks the current page and navigates", async ({ page }) => {
  await openConsole(page);
  const nav = page.getByRole("navigation", { name: "Sections" });
  await expect(nav.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  const access = nav.getByRole("group", { name: "Access" });
  await expect(access.getByRole("link")).toHaveText([/Database leases/, /Access requests/, /AI proxy/]);
  await expect(nav.getByRole("group", { name: "Settings" }).getByRole("link", { name: "Workspace" })).toBeVisible();
  await access.getByRole("link", { name: /Access requests/ }).click();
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
  await inbox.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/access-requests/req_inc2304/review")?.body).toEqual({ decision: "APPROVED" });
  await expect(page.getByText(/Approved for 30 min/)).toBeVisible();
});

test("Inbox approves a request for less time than asked", async ({ page }) => {
  const calls = await openConsole(page);
  await page.getByRole("button", { name: /^Inbox/ }).click();
  const inbox = page.getByRole("dialog", { name: "Inbox" });
  await inbox.getByRole("button", { name: /Approve for/ }).click();
  await page.getByRole("option", { name: "15 min", exact: true }).click();
  await inbox.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(() => calls.find((c) => c.path.endsWith("/review"))?.body).toEqual({ decision: "APPROVED", approvedTtlSeconds: 900 });
  await expect(page.getByText(/Approved for 15 min/)).toBeVisible();
});

test("the requester collects an approved credential once from the Inbox", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, readyToClaim: true });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: /^Inbox, 4 items$/ }).click();
  const inbox = page.getByRole("dialog", { name: "Inbox" });
  await expect(inbox.getByText("Your access request was approved")).toBeVisible();
  await expect(inbox.getByText(/15 min \(you asked for 1 h\) · by Amara Osei/)).toBeVisible();
  await inbox.getByRole("button", { name: "Collect credential" }).click();
  await expect.poll(() => calls.some((c) => c.path === "/api/access-requests/req_clara01/claim")).toBe(true);
  const shown = page.getByRole("dialog", { name: "Credential collected" });
  await expect(shown.getByText(/lease_jit00001:Jt7-test-only@/).first()).toBeVisible();
  await shown.getByRole("button", { name: "Done" }).click();
  await expect(shown).toBeHidden();
});

test("⌘K turns a typed request into a pre-filled access request", async ({ page }) => {
  const calls = await openConsole(page);
  await page.keyboard.press("Control+k");
  await page.getByPlaceholder(/Search, or type a request/).fill("read-only prod replica 30m");
  await page.getByRole("option", { name: /Request read-only to payments-prod-replica for 30 min/ }).click();
  const dialog = page.getByRole("dialog", { name: "Request access" });
  await expect(dialog.getByRole("radiogroup", { name: "Environment" }).getByRole("radio", { name: /Prod/ })).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByRole("button", { name: /payments-prod-replica/ })).toBeVisible();
  await expect(dialog.getByRole("radio", { name: /Read only/ })).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByRole("radio", { name: "30 min" })).toHaveAttribute("aria-checked", "true");
  await expect(dialog.getByRole("button", { name: "Send request" })).toBeDisabled();
  await dialog.getByLabel("Why you need it").fill("INC-2311: check refund totals");
  await dialog.getByRole("button", { name: "Send request" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/access-requests")?.body).toEqual({
    projectId: "prj_payments", environment: "prod", leaseType: "POSTGRES_DYNAMIC", scope: "READ_ONLY",
    requestedTtlSeconds: 1800, reason: "INC-2311: check refund totals", databaseTargetId: "tgt_prod_replica",
  });
  await expect(dialog).toBeHidden();
});

test("kill switch shows what it revokes and needs the project name", async ({ page }) => {
  const calls = await openConsole(page);
  await page.getByRole("button", { name: "Kill switch" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("What will be revoked · 8 in total")).toBeVisible();
  // The server dry run also names who loses access.
  await expect(dialog.getByRole("list", { name: "Who loses access" }).getByRole("listitem")).toHaveCount(5);
  await expect(dialog.getByText("and 2 more")).toBeVisible();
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
  const input = page.getByPlaceholder(/Search, or type a request/);
  await expect(input).toBeFocused();
  await input.fill("siem");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\/audit$/);
});

test("environment switch is remembered across pages", async ({ page }) => {
  await openConsole(page);
  await page.getByRole("radio", { name: /Prod/ }).click();
  await expect(page.getByRole("heading", { name: /Databases in Production/ })).toBeVisible();
  await page.goto("/dashboard/secrets");
  await expect(page.getByRole("radiogroup", { name: "Environment" }).getByRole("radio", { name: /Prod/ })).toHaveAttribute("aria-checked", "true");
});

test("overview shows who has access to each database and ends access from there", async ({ page }) => {
  const calls = await openConsole(page);
  await page.getByRole("radio", { name: /Prod/ }).click();
  const strip = page.getByRole("tablist", { name: "Databases" });
  await expect(strip.getByRole("tab", { name: /payments-prod-replica.*3 live/ })).toHaveAttribute("aria-selected", "true");
  const table = page.getByRole("table", { name: "Live leases on payments-prod-replica" });
  // Soonest first; the analytics agent holds an approved existing role.
  await expect(table.getByRole("row").nth(1)).toContainText("support-triage");
  await expect(table.getByRole("row").filter({ hasText: "revenue-analyst" })).toContainText("analytics_ro");

  await strip.getByRole("tab", { name: /payments-prod-primary/ }).click();
  const primary = page.getByRole("table", { name: "Live leases on payments-prod-primary" });
  const row = primary.getByRole("row").filter({ hasText: "clara@kestrel.systems" });
  await row.getByRole("button", { name: "Revoke" }).click();
  const impact = page.getByRole("dialog", { name: "Revoke this PostgreSQL lease?" });
  await expect(impact.getByText("1 affected grant")).toBeVisible();
  await impact.getByRole("button", { name: "Confirm revoke" }).click();
  await expect.poll(() => calls.some((c) => c.path === "/api/leases/lse_b91e04/revoke")).toBe(true);
  await expect(page.getByText(/database confirmed the login/)).toBeVisible();

  // The most urgent item, the canary trip, is the one banner; the rest wait in the Inbox.
  await expect(page.getByRole("status").filter({ hasText: "Canary key used in staging" })).toContainText("Review · 2 more");
});

test("issuing a lease with an approved role shows the credential once", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/leases");
  await page.getByRole("button", { name: "Issue lease" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Issue a lease" });
  await dialog.getByRole("radiogroup", { name: "Environment" }).getByRole("radio", { name: /Prod/ }).click();
  await dialog.getByRole("radio", { name: /analytics_ro/ }).click();
  await dialog.getByRole("radio", { name: "1 h" }).click();
  await dialog.getByRole("button", { name: "Issue lease" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/leases")?.body).toMatchObject({
    environment: "prod", databaseTargetId: "tgt_prod_replica", grantRole: "analytics_ro", ttlSeconds: 3600,
  });
  await expect(dialog.getByText("Lease issued")).toBeVisible();
  await expect(dialog.getByText(/lease_new001:Zx9-test-only@/).first()).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
});

test("leases page filters live and ended leases and manages approved roles", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/leases");
  const live = page.getByRole("table", { name: "Live leases" });
  await expect(live.getByRole("row")).toHaveCount(8); // header + 7 live
  await page.getByPlaceholder("Person, agent or login").fill("ci:");
  await expect(live.getByRole("row")).toHaveCount(3);

  await page.getByRole("radiogroup", { name: "Lease status" }).getByRole("radio", { name: /Ended/ }).click();
  const ended = page.getByRole("table", { name: "Ended leases" });
  await page.getByPlaceholder("Person, agent or login").fill("");
  await expect(ended.getByRole("row").filter({ hasText: "marcus.lee" })).toContainText("Cleanup pending");
  await expect(ended.getByRole("row").filter({ hasText: "query finished" })).toContainText("confirmed gone");

  await page.getByRole("tab", { name: /Databases/ }).click();
  await expect(page).toHaveURL(/view=databases/);
  await page.getByRole("button", { name: "More for payments-prod-primary" }).click();
  await page.getByRole("menuitem", { name: "Approved roles…" }).click();
  const roles = page.getByRole("dialog", { name: /Approved roles on payments-prod-primary/ });
  await roles.getByLabel("Role name").fill("support_rw");
  await roles.getByRole("button", { name: "Add" }).click();
  await roles.getByRole("button", { name: "Save roles" }).click();
  await expect.poll(() => calls.find((c) => c.method === "PUT")?.body).toEqual({ roles: [{ roleName: "support_rw", access: "READ_ONLY" }] });
});

test("access requests page reviews inline and hands over an approved credential", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, readyToClaim: true });
  await page.goto("/dashboard/access-requests");
  const table = page.getByRole("table", { name: "Access requests" });
  const marcus = table.getByRole("row").filter({ hasText: "marcus.lee@kestrel.systems" });
  await expect(marcus).toContainText("Waiting");
  await marcus.getByRole("button", { name: /Approve for/ }).click();
  await page.getByRole("option", { name: "5 min", exact: true }).click();
  await marcus.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/access-requests/req_inc2304/review")?.body)
    .toEqual({ decision: "APPROVED", approvedTtlSeconds: 300 });

  await page.getByRole("radiogroup", { name: "Request status" }).getByRole("radio", { name: /Approved/ }).click();
  const mine = table.getByRole("row").filter({ hasText: "replay the stuck refunds" });
  await expect(mine).toContainText("15 min of 1 h asked");
  await expect(mine).toContainText("Not collected yet");
  // The older approval was collected, so it offers nothing.
  await expect(table.getByRole("row").filter({ hasText: "Q4 report" })).toContainText("Collected");
  await mine.getByRole("button", { name: "Collect credential" }).click();
  await expect.poll(() => calls.some((c) => c.path === "/api/access-requests/req_clara01/claim")).toBe(true);
  await expect(page.getByRole("dialog", { name: "Credential collected" })).toBeVisible();

  await page.getByRole("dialog", { name: "Credential collected" }).getByRole("button", { name: "Done" }).click();
  await page.getByRole("radiogroup", { name: "Request status" }).getByRole("radio", { name: /Denied/ }).click();
  await expect(table.getByRole("row").filter({ hasText: "migration lock" })).toContainText("Use the runbook job instead");
});

test("an admin can manage named emergency approvers and sees approval eligibility on requests and in the Inbox", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, emergencyApprovers: true });
  await page.goto("/dashboard/access-requests");
  const table = page.getByRole("table", { name: "Access requests" });
  await expect(page.getByText("Only named emergency approvers can approve.")).toBeVisible();
  await expect(table.getByRole("button", { name: "Deny", exact: true })).toBeVisible();
  await expect(table.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Inbox,/ }).click();
  const inbox = page.getByRole("dialog", { name: "Inbox" });
  await expect(inbox.getByRole("button", { name: "Deny", exact: true })).toBeVisible();
  await expect(inbox.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Emergency approvers" }).click();
  const dialog = page.getByRole("dialog", { name: "Emergency approvers" });
  await expect(dialog.getByRole("checkbox", { name: /Amara Osei/ })).toBeChecked();
  await dialog.getByRole("checkbox", { name: /Clara Okafor/ }).check();
  await dialog.getByRole("button", { name: "Save approvers" }).click();
  await expect.poll(() => calls.find((call) => call.method === "PUT" && call.path.endsWith("/emergency-approvers"))?.body)
    .toEqual({ approverIds: ["usr_amara", "usr_clara"] });
  await expect(table.getByRole("button", { name: "Approve", exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /Approved/ }).click();
  await expect(table.getByText("Named approver", { exact: true })).toBeVisible();
});

test("the production approval setting records a first vote and shows the remaining review in both queues", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, productionReview: "waiting" });
  await page.goto("/dashboard/access-requests");
  await page.getByRole("button", { name: "Emergency approvers" }).click();
  const dialog = page.getByRole("dialog", { name: "Emergency approvers" });
  const twoApprovals = dialog.getByRole("checkbox", { name: "Require two approvals for production" });
  await expect(twoApprovals).not.toBeChecked();
  await twoApprovals.check();
  await dialog.getByRole("button", { name: "Save settings" }).click();
  await expect.poll(() => calls.find((call) => call.method === "PUT" && call.path.endsWith("/emergency-approvers"))?.body)
    .toEqual({ prodRequiresTwoApprovals: true });
  const requests = page.getByRole("table", { name: "Access requests" });
  await expect(requests.getByText("0 of 2 approvals")).toBeVisible();
  await requests.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByText("First approval recorded. One more is needed.")).toBeVisible();
  await expect(requests.getByText("1 of 2 approvals · First by Clara Okafor")).toBeVisible();
  await expect(requests.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: /^Inbox,/ }).click();
  const inbox = page.getByRole("dialog", { name: "Inbox" });
  await expect(inbox.getByText(/1 of 2 approvals · First by Clara Okafor/)).toBeVisible();
  await expect(inbox.getByRole("button", { name: "Approve", exact: true })).toHaveCount(0);
  await expect(inbox.getByRole("button", { name: "Deny", exact: true })).toBeVisible();
});

test("a refused token shows the last rule and its probing warning opens the token page", async ({ page }) => {
  await mockApi(page, { signedIn: true, probing: true });
  await page.goto("/dashboard/ai-proxy");
  await expect(page.getByText("23 refused · last: blocked path")).toBeVisible();
  await page.getByRole("button", { name: /^Inbox,/ }).click();
  const drawer = page.getByRole("dialog", { name: "Inbox" });
  await expect(drawer.getByText("An agent may be probing")).toBeVisible();
  await expect(drawer.getByText(/support-triage had more than 20/)).toBeVisible();
  await expect(drawer.getByRole("link", { name: "An agent may be probing" })).toHaveAttribute("href", "/dashboard/ai-proxy");
});

test("proxy tokens accept labels, display them and filter live tokens by label", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const calls = await openConsole(page, "/dashboard/ai-proxy");
  await expect(page.getByText("ticket=OPS-12", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Create proxy token" }).click();
  const dialog = page.getByRole("dialog", { name: "Create proxy token" });
  const labels = dialog.getByLabel("Labels (optional)");
  await labels.fill("run=nightly\nrun=weekly");
  await expect(dialog.getByText("Use each label key only once.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Create token" })).toBeDisabled();
  await labels.fill("ticket=OPS-45\nrun=weekly");
  await dialog.getByRole("button", { name: "Create token" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/leases/scoped-proxy")?.body).toMatchObject({
    labels: ["ticket=OPS-45", "run=weekly"],
  });
  await dialog.getByRole("button", { name: "Done" }).click();
  const filter = page.getByRole("searchbox", { name: "Filter by label" });
  await filter.fill("ops-45");
  await expect(page.getByText("ticket=OPS-45", { exact: true })).toBeVisible();
  await expect(page.getByText("ticket=OPS-12", { exact: true })).toHaveCount(0);
  await filter.fill("run=missing");
  await expect(page.getByText("No live tokens match this label.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filter" }).click();
  await expect(page.getByText("ticket=OPS-12", { exact: true })).toBeVisible();
  await expect(page.getByText("ticket=OPS-45", { exact: true })).toBeVisible();
});

test("AI proxy page shows token usage, creates a token and revokes an agent with its tokens", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/ai-proxy");
  const tokens = page.getByRole("table", { name: "Live proxy tokens" });
  const row = tokens.getByRole("row").filter({ hasText: "support-triage" });
  await expect(row).toContainText("Credential echo blocked");
  await expect(row).toContainText("186 of 200");
  await expect(row).toContainText("$3.72 of $5.00");

  await page.getByRole("button", { name: "Create proxy token" }).click();
  const dialog = page.getByRole("dialog", { name: "Create proxy token" });
  await expect(dialog.getByRole("button", { name: /OPENAI_API_KEY/ })).toBeVisible();
  await dialog.getByLabel("Blocked paths (optional)").fill("/oauth/token");
  await dialog.getByRole("button", { name: "Create token" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/leases/scoped-proxy")?.body).toMatchObject({
    secretKey: "OPENAI_API_KEY", upstreamBaseUrl: "https://api.openai.com", headerName: "Authorization", headerPrefix: "Bearer ",
    blockedPathPrefixes: ["/oauth/token"], allowedMethods: ["POST"], allowedPathPrefixes: ["/v1/chat/completions"], maxRequests: 200, maxRequestsPerMinute: 60, ttlSeconds: 3600,
  });
  await expect(dialog.getByText("lse_pxy_test0000only").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.getByRole("tab", { name: /Agents/ }).click();
  const agent = page.getByRole("table", { name: "Agents" }).getByRole("row").filter({ hasText: "support-triage" });
  await agent.getByRole("button", { name: "Revoke" }).click();
  const impact = page.getByRole("dialog", { name: "Revoke support-triage?" });
  await expect(impact.getByText("1 token shown as active in the usage report.")).toBeVisible();
  await impact.getByRole("button", { name: "Revoke agent and 1 token" }).click();
  await expect.poll(() => calls.some((c) => c.method === "DELETE" && c.path.endsWith("/agents/agt_support"))).toBe(true);
  await expect(page.getByText("Revoked support-triage and its 1 live token.")).toBeVisible();

  await page.getByRole("tab", { name: "Connect an agent" }).click();
  await expect(page.getByRole("table", { name: "MCP tools" })).toContainText("aegis_query");
});

test("agent connection shows standard and read-only configs and tool availability", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openConsole(page, "/dashboard/ai-proxy");
  await page.getByRole("tab", { name: "Connect an agent" }).click();
  const panel = page.getByRole("tabpanel", { name: "Connect an agent" });
  const modes = panel.getByRole("radiogroup", { name: "MCP mode" });
  const configs = panel.locator("pre");
  await expect(configs).toHaveCount(2);
  await expect(modes.getByRole("radio", { name: "Standard" })).toBeChecked();
  await expect(configs.first()).not.toContainText("--read-only");
  await expect(configs.last()).not.toContainText("X-Aegis-MCP-Read-Only");
  await modes.getByRole("radio", { name: "Read-only" }).click();
  await expect(configs.first()).toContainText("--read-only");
  await expect(configs.last()).toContainText("X-Aegis-MCP-Read-Only: 1");
  await expect(panel.getByText("Send the read-only header on every request.")).toBeVisible();
  const tools = panel.getByRole("table", { name: "MCP tools" });
  await expect(tools.getByRole("row").filter({ hasText: "Both modes" })).toHaveCount(5);
  await expect(tools.getByRole("row").filter({ hasText: "aegis_proxy_call" })).toContainText("Standard only");
  await expect(tools.getByRole("row").filter({ hasText: "aegis_lease_database" })).toContainText("Local opt-in");
  await modes.getByRole("radio", { name: "Standard" }).click();
  await expect(configs.last()).not.toContainText("X-Aegis-MCP-Read-Only");
});

test("secrets page reveals values on demand, switches versions and keeps folder and tags on a new value", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/secrets");
  const table = page.getByRole("table", { name: "Secrets in Development" });
  await expect(table.getByRole("row")).toHaveCount(8); // header + 7
  await expect(table.getByRole("row").filter({ hasText: "DATABASE_URL" })).toContainText("Your override");

  await table.getByRole("button", { name: "Reveal STRIPE_SECRET_KEY", exact: true }).click();
  await expect(table.getByText("sk_live_51Kestrel_test_only_7")).toBeVisible();
  await table.getByRole("button", { name: "Hide STRIPE_SECRET_KEY", exact: true }).click();
  await expect(table.getByText("sk_live_51Kestrel_test_only_7")).toBeHidden();

  // OPENAI_API_KEY was switched back to v2; make v3 current again from its history.
  const openai = table.getByRole("row").filter({ hasText: "OPENAI_API_KEY" }).first();
  await expect(openai).toContainText("Switched back from v3");
  await openai.getByRole("button", { name: /History/ }).click();
  const v3 = page.getByRole("list", { name: "Versions of OPENAI_API_KEY" }).getByRole("listitem").filter({ hasText: "v3" });
  await v3.getByRole("button", { name: "Reveal OPENAI_API_KEY v3" }).click();
  await expect(v3).toContainText("sk-proj-test-only-3");
  await v3.getByRole("button", { name: "Make current" }).click();
  await v3.getByRole("button", { name: "Switch to v3" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/secrets/sec_openai/rollback")?.body).toEqual({ targetVersion: 3 });

  await page.getByRole("button", { name: "More for STRIPE_SECRET_KEY" }).click();
  await page.getByRole("menuitem", { name: "New value…" }).click();
  const dialog = page.getByRole("dialog", { name: "New value for STRIPE_SECRET_KEY" });
  await dialog.getByLabel("Value").fill("sk_live_rotated");
  await dialog.getByRole("button", { name: "Save as v8" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/secrets")?.body).toEqual({
    projectId: "prj_payments", environment: "dev", key: "STRIPE_SECRET_KEY", value: "sk_live_rotated", folder: "payments/stripe", tags: ["pci", "billing"],
  });

  await page.getByPlaceholder("Key, folder or tag").fill("pci");
  await expect(table.getByRole("row")).toHaveCount(3);

  await page.getByRole("radiogroup", { name: "Which values" }).getByRole("radio", { name: /My overrides/ }).click();
  await expect(page.getByRole("table", { name: "Your overrides in Development" }).getByRole("row").filter({ hasText: "DATABASE_URL" })).toContainText("Shared v4");
});

test("secrets import checks keys before upload, and production deletes need the key typed", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/secrets");
  await page.getByRole("button", { name: "Import .env" }).first().click();
  const imp = page.getByRole("dialog", { name: "Import a .env file into Development" });
  await imp.getByLabel("Contents").fill("# api\nexport API_HOST=api.kestrel.internal\nredis_url=redis://localhost\n");
  await expect(imp.getByRole("alert")).toContainText("Line 3");
  await expect(imp.getByRole("button", { name: /^Import/ })).toBeDisabled();
  await imp.getByLabel("Contents").fill("# api\nexport API_HOST=api.kestrel.internal\nREDIS_URL=redis://localhost\n");
  await expect(imp).toContainText("1 new, 1 already in Development");
  await imp.getByRole("button", { name: "Import 2 secrets" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/secrets/bulk-import")?.body).toMatchObject({ environment: "dev", overwrite: true });
  await expect(page.getByText("Imported into Development: 1 added, 1 updated")).toBeVisible();

  await page.getByRole("radiogroup", { name: "Environment" }).getByRole("radio", { name: /Prod/ }).click();
  await expect(page.getByRole("table", { name: "Secrets in Production" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: /\.env file/ }).click();
  expect((await download).suggestedFilename()).toBe("payments-core.prod.env");

  await page.getByRole("button", { name: "More for REDIS_URL" }).click();
  await page.getByRole("menuitem", { name: "Delete…" }).click();
  const del = page.getByRole("dialog", { name: "Delete REDIS_URL from Production?" });
  await expect(del.getByRole("button", { name: "Delete secret" })).toBeDisabled();
  await del.getByLabel(/to confirm/).fill("REDIS_URL");
  await del.getByRole("button", { name: "Delete secret" }).click();
  await expect.poll(() => calls.some((c) => c.method === "DELETE" && c.path === "/api/secrets/sec_redis")).toBe(true);

  await page.getByRole("button", { name: /Longest access/ }).click();
  await page.getByRole("option", { name: "1 hour", exact: true }).click();
  await page.getByRole("region", { name: "Settings" }).getByRole("button", { name: "Save" }).click();
  await expect.poll(() => calls.find((c) => c.method === "PATCH")).toMatchObject({ path: "/api/projects/prj_payments/environments/prod", body: { maxLeaseTtlSeconds: 3600 } });
});

test("drift page shows where keys are missing, adds one there and opens the others in Secrets", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/drift");
  await expect(page.getByText("3 of 8 keys are missing somewhere: 2 not in Production, 1 not in Staging.")).toBeVisible();
  const table = page.getByRole("table", { name: "Keys by environment" });
  await expect(table.getByRole("row")).toHaveCount(4); // header + 3 with gaps

  await table.getByRole("button", { name: "Add STRIPE_WEBHOOK_SECRET to Production" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a secret to Production" });
  await expect(dialog.getByLabel("Key")).toHaveValue("STRIPE_WEBHOOK_SECRET");
  await dialog.getByLabel("Value").fill("whsec_prod_test_only");
  await dialog.getByRole("button", { name: "Add secret" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/secrets")?.body).toEqual({
    projectId: "prj_payments", environment: "prod", key: "STRIPE_WEBHOOK_SECRET", value: "whsec_prod_test_only", tags: [],
  });

  await page.getByRole("radiogroup", { name: "Which keys" }).getByRole("radio", { name: /All keys/ }).click();
  await expect(table.getByRole("row")).toHaveCount(9);
  await table.getByRole("button", { name: "Open REDIS_URL in Staging" }).click();
  await expect(page).toHaveURL(/\/dashboard\/secrets\?q=REDIS_URL$/);
  await expect(page.getByPlaceholder("Key, folder or tag")).toHaveValue("REDIS_URL");
  await expect(page.getByRole("table", { name: "Secrets in Staging" }).getByRole("row")).toHaveCount(2);
});

test("canaries page lists trips first, marks one handled, plants a new one and refuses a key in use", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/canaries");
  await expect(page.getByText("1 canary has tripped")).toBeVisible();
  const table = page.getByRole("table", { name: "Canaries" });
  await expect(table.getByRole("row").nth(1)).toContainText("STRIPE_SECRET_KEY_LEGACY");
  await expect(table.getByRole("row").nth(1)).toContainText("185.220.101.47");
  await expect(table.getByRole("row").filter({ hasText: "BACKUP_DB_ADMIN_URL" })).toContainText("Handled by amara.osei@kestrel.systems");
  await expect(table.getByRole("row").filter({ hasText: "BILLING_ADMIN_API_URL" })).toContainText("Quiet");

  await table.getByRole("button", { name: "Trips 3 for STRIPE_SECRET_KEY_LEGACY" }).click();
  const trips = page.getByRole("list", { name: "Trips of STRIPE_SECRET_KEY_LEGACY" });
  await expect(trips.getByRole("listitem")).toHaveCount(3);
  await expect(trips).toContainText("Go-http-client/1.1");

  await table.getByRole("button", { name: "Mark the STRIPE_SECRET_KEY_LEGACY trip handled" }).click();
  await expect.poll(() => calls.some((c) => c.path === "/api/canaries/can_stripe/acknowledge")).toBe(true);

  await page.getByRole("button", { name: "Plant canary" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Plant a canary" });
  await dialog.getByLabel("Key name").fill("redis url");
  await expect(dialog.getByRole("alert")).toContainText("REDIS_URL is already a secret in Production");
  await expect(dialog.getByRole("button", { name: "Plant canary" })).toBeDisabled();
  await dialog.getByRole("group", { name: "Suggested names" }).getByRole("button", { name: "AWS_INTERNAL_METADATA_URL" }).click();
  await dialog.getByLabel(/Also run the kill switch/).check();
  await expect(dialog).toContainText("Right now that is 8 leases held by 7 holders.");
  await dialog.getByRole("button", { name: "Plant canary" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/canaries")?.body).toEqual({
    projectId: "prj_payments", environment: "prod", keyName: "AWS_INTERNAL_METADATA_URL", autoKillSwitch: true,
  });
  const done = page.getByRole("dialog", { name: "Canary planted" });
  await expect(done).toContainText("cny_0000test0000only");
  await expect(done).toContainText("runs the kill switch");
  await done.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "More for BILLING_ADMIN_API_URL" }).click();
  await page.getByRole("menuitem", { name: "Remove canary…" }).click();
  await page.getByRole("dialog", { name: "Remove BILLING_ADMIN_API_URL?" }).getByRole("button", { name: "Remove canary" }).click();
  await expect.poll(() => calls.some((c) => c.method === "DELETE" && c.path === "/api/canaries/can_billing")).toBe(true);
});

test("Inbox marks a canary trip handled", async ({ page }) => {
  const calls = await openConsole(page);
  await page.getByRole("button", { name: /^Inbox/ }).click();
  const inbox = page.getByRole("dialog", { name: "Inbox" });
  await inbox.getByRole("button", { name: "Mark handled" }).click();
  await expect.poll(() => calls.some((c) => c.path === "/api/canaries/can_stripe/acknowledge")).toBe(true);
});

test("webhooks page tests, retries a delivery that gave up, pauses, re-keys and adds a webhook", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/webhooks");
  const table = page.getByRole("table", { name: "Webhooks" });
  await expect(table.getByRole("row").filter({ hasText: "siem.kestrel.systems" })).toContainText("HTTP 503");
  await expect(table.getByRole("row").filter({ hasText: "hooks.slack.com" })).toContainText("Paused");

  await table.getByRole("button", { name: "Send a test to events.pagerduty.com" }).click();
  await expect.poll(() => calls.some((c) => c.path === "/api/projects/prj_payments/webhooks/whk_pager/test")).toBe(true);
  await expect(page.getByText("Test delivered: events.pagerduty.com answered HTTP 202")).toBeVisible();

  await table.getByRole("button", { name: /Deliveries to siem.kestrel.systems/ }).click();
  const log = page.getByRole("list", { name: "Deliveries to siem.kestrel.systems" });
  await expect(log.getByRole("listitem").filter({ hasText: "Secret changed" })).toContainText("Retrying · HTTP 503 · attempt 2 of 5");
  const gave = log.getByRole("listitem").filter({ hasText: "Canary used" });
  await expect(gave).toContainText("Gave up");
  await gave.getByRole("button", { name: /Canary used/ }).click();
  await expect(gave).toContainText("185.220.101.47");
  await gave.getByRole("button", { name: "Retry" }).click();
  await expect.poll(() => calls.some((c) => c.path.endsWith("/webhooks/whk_siem/deliveries/dlv_3/retry"))).toBe(true);
  // Only deliveries that used every attempt offer a retry.
  await expect(log.getByRole("button", { name: "Retry" })).toHaveCount(1);

  await page.getByRole("button", { name: "More for hooks.slack.com" }).click();
  await page.getByRole("menuitem", { name: "Resume deliveries" }).click();
  await expect.poll(() => calls.find((c) => c.method === "PATCH")).toMatchObject({ path: "/api/projects/prj_payments/webhooks/whk_slack", body: { isActive: true } });

  // The Slack menu closes with an animation; opening the next one before it's gone can land on it.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.getByRole("button", { name: "More for events.pagerduty.com" }).click();
  await page.getByRole("menu", { name: "More for events.pagerduty.com" }).getByRole("menuitem", { name: "New signing secret…" }).click();
  await page.getByRole("dialog", { name: /New signing secret for events.pagerduty.com/ }).getByRole("button", { name: "Replace secret" }).click();
  const shown = page.getByRole("dialog", { name: "New signing secret" });
  await expect(shown.getByText("whsec_rotated_test_only").first()).toBeVisible();
  await shown.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Add webhook" }).first().click();
  const add = page.getByRole("dialog", { name: "Add a webhook" });
  await add.getByLabel("Address").fill("https://ops.kestrel.systems/hooks/aegis");
  await add.getByLabel(/Secret deleted/).check();
  await add.getByLabel(/Lease revoked/).uncheck();
  await add.getByRole("button", { name: "Add webhook" }).click();
  await expect.poll(() => calls.find((c) => c.method === "POST" && c.path === "/api/projects/prj_payments/webhooks")?.body).toEqual({
    url: "https://ops.kestrel.systems/hooks/aegis", events: ["CANARY_TRIGGERED", "KILL_SWITCH_TRIGGERED", "LEASE_REVOCATION_STALLED", "SECRET_DELETED"],
  });
  await expect(page.getByRole("dialog", { name: "Webhook added" }).getByText("whsec_test_only_0000").first()).toBeVisible();
});

test("audit log reads as sentences, filters on the server, streams new entries and verifies the chain", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/audit");
  const table = page.getByRole("table", { name: "Audit log" });
  await expect(table.getByRole("row").filter({ hasText: "Revealed STRIPE_SECRET_KEY in prod (v7)" })).toContainText("Plaintext");
  await expect(table.getByRole("row").filter({ hasText: "Canary STRIPE_SECRET_KEY_LEGACY was used from 185.220.101.47" })).toContainText("Unknown caller");
  await expect(table).toContainText("Changed marcus.lee@kestrel.systems's role from reader to developer");
  // The live entry came over the stream, which authenticates with a header (the mock refuses ?token=).
  await expect(table.getByRole("row").nth(1)).toContainText("Stored a new value for OPENAI_API_KEY in prod (v4)");

  const filtered = page.waitForRequest((r) => r.url().includes("/audit?") && r.url().includes("action=SECRET_CREATED%2CSECRET_ROTATED"));
  await page.getByRole("button", { name: /Kind of event/ }).click();
  await page.getByRole("option", { name: "Secrets", exact: true }).click();
  await filtered;
  const scoped = page.waitForRequest((r) => r.url().includes("/audit?") && r.url().includes("projectId=prj_payments") && r.url().includes("actor=marcus"));
  await page.getByRole("radiogroup", { name: "Scope" }).getByRole("radio", { name: "payments-core" }).click();
  await page.getByPlaceholder(/Who, e.g./).fill("marcus");
  await scoped;

  const older = page.waitForRequest((r) => r.url().includes("beforeSequence=1831"));
  await page.getByRole("button", { name: "Load older entries" }).click();
  await older;
  await expect(table).toContainText("Created the project payments-core");
  await expect(page.getByRole("button", { name: "Load older entries" })).toBeHidden();

  await table.getByRole("button", { name: "Details of entry 1842" }).click();
  await expect(page.getByLabel("Recorded details")).toContainText('"version": 7');

  await page.getByRole("button", { name: "Verify the chain" }).click();
  await expect(page.getByText("All 639 entries check out, from entry #1205 to the latest.")).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: /JSON lines/ }).click();
  expect((await download).suggestedFilename()).toBe("kestrel-systems-audit-last-week.jsonl");

  await page.getByRole("button", { name: /Keep entries for/ }).click();
  await page.getByRole("option", { name: "90 days", exact: true }).click();
  await page.getByRole("region", { name: "Settings" }).getByRole("button", { name: "Save" }).click();
  await page.getByRole("dialog", { name: "Keep audit entries for 90 days?" }).getByRole("button", { name: "Keep 90 days" }).click();
  await expect.poll(() => calls.find((c) => c.method === "PATCH")?.body).toEqual({ auditRetentionDays: 90 });
});

test("team page changes roles, invites, and creates and revokes CLI and service tokens", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/team");
  const people = page.getByRole("table", { name: "Members" });
  // You can't change your own role.
  await expect(people.getByRole("row").filter({ hasText: "clara@kestrel.systems" })).toContainText("Owner");
  await expect(people.getByRole("button", { name: /Role of Clara Okafor/ })).toHaveCount(0);
  await expect(people.getByRole("row").filter({ hasText: "jon.bell" })).toContainText("email not verified");

  await people.getByRole("button", { name: /Role of Marcus Lee/ }).click();
  await page.getByRole("option", { name: /^Admin/ }).click();
  await expect.poll(() => calls.find((c) => c.method === "PATCH")).toMatchObject({ path: "/api/orgs/org_kestrel/members/usr_marcus", body: { role: "ADMIN" } });

  // Making someone an owner asks first.
  await people.getByRole("button", { name: /Role of Priya Raman/ }).click();
  await page.getByRole("option", { name: /^Owner/ }).click();
  await page.getByRole("dialog", { name: "Make Priya Raman an owner?" }).getByRole("button", { name: "Make owner" }).click();
  await expect.poll(() => calls.filter((c) => c.method === "PATCH").at(-1)?.body).toEqual({ role: "OWNER" });

  await expect(page.getByRole("table", { name: "Pending invites" })).toContainText("expires in 5 days");
  await page.getByRole("button", { name: "Invite someone" }).first().click();
  const invite = page.getByRole("dialog", { name: "Invite someone" });
  await invite.getByLabel("Email").fill("lena@kestrel.systems");
  await invite.getByRole("radio", { name: /Reader/ }).check();
  await invite.getByRole("button", { name: "Send invite" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/orgs/org_kestrel/invites")?.body).toEqual({ email: "lena@kestrel.systems", role: "READER" });
  await expect(page.getByRole("dialog", { name: "Invite sent" })).toContainText("agl_inv_test0000only");
  await page.getByRole("dialog", { name: "Invite sent" }).getByRole("button", { name: "Done" }).click();

  await page.getByRole("tab", { name: /CLI tokens/ }).click();
  await expect(page).toHaveURL(/view=cli/);
  await expect(page.getByRole("table", { name: "CLI tokens" }).getByRole("row").filter({ hasText: "marcus-mbp" })).toContainText("In 4 days");
  await page.getByRole("button", { name: "Create CLI token" }).click();
  const cli = page.getByRole("dialog", { name: "Create a CLI token" });
  await cli.getByLabel("Name").fill("ci laptop");
  await cli.getByRole("radio", { name: "30 days" }).click();
  await cli.getByRole("button", { name: "Create token" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/orgs/org_kestrel/tokens")?.body).toEqual({ name: "ci laptop", expiresInDays: 30 });
  await expect(page.getByRole("dialog", { name: "CLI token created" })).toContainText("npx aegislease login --token agl_pat_test0000only");
  await page.getByRole("dialog", { name: "CLI token created" }).getByRole("button", { name: "Done" }).click();

  await page.getByRole("tab", { name: /Service tokens/ }).click();
  const service = page.getByRole("table", { name: "Service tokens" });
  await expect(service.getByRole("row")).toHaveCount(3); // the revoked one is hidden
  await page.getByLabel(/Show revoked and expired/).check();
  await expect(service.getByRole("row").filter({ hasText: "old-runner" })).toContainText("Revoked");
  await service.getByRole("button", { name: "Revoke github-actions-deploy" }).click();
  await page.getByRole("dialog", { name: "Revoke github-actions-deploy?" }).getByRole("button", { name: "Revoke token" }).click();
  await expect.poll(() => calls.some((c) => c.method === "DELETE" && c.path.endsWith("/service-tokens/st_deploy"))).toBe(true);

  await page.getByRole("button", { name: "Create service token" }).click();
  const st = page.getByRole("dialog", { name: "Create a service token" });
  await st.getByRole("radiogroup", { name: "Environment" }).getByRole("radio", { name: /Staging/ }).click();
  await st.getByLabel("Name").fill("nightly-backup");
  await st.getByLabel(/Can also open database leases/).check();
  await st.getByRole("button", { name: "Create token" }).click();
  await expect.poll(() => calls.find((c) => c.method === "POST" && c.path.endsWith("/service-tokens"))?.body).toEqual({
    environment: "staging", name: "nightly-backup", allowDynamicDb: true, expiresInDays: 90,
  });
  await expect(page.getByRole("dialog", { name: "Service token created" })).toContainText("npx aegislease run --project prj_payments --env staging --db -- npm test");
});

test("sign-in page sets up two-factor with a QR code and shows the recovery codes once", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, twoFactor: false });
  await page.goto("/dashboard/security");
  await page.getByRole("button", { name: "Turn on" }).click();
  const dialog = page.getByRole("dialog", { name: "Turn on two-factor sign-in" });
  await expect(dialog.getByRole("img", { name: "QR code for your authenticator app" }).locator("svg")).toBeVisible();
  await expect(dialog).toContainText("JBSW Y3DP EHPK 3PXP");
  await dialog.getByLabel("Code from the app").fill("12 34 56");
  await dialog.getByRole("button", { name: "Turn on" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/auth/2fa/confirm")?.body).toEqual({ code: "123456" });
  const saved = page.getByRole("dialog", { name: "Save your recovery codes" });
  await expect(saved.getByRole("list", { name: "Recovery codes" }).getByRole("listitem")).toHaveCount(8);
  await saved.getByRole("button", { name: "I've saved them" }).click();
});

test("sign-in page warns about few recovery codes, manages sessions and shows SSO as paused", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/security");
  await expect(page.getByText("2 of 8 recovery codes left, so make new ones soon.")).toBeVisible();

  await page.getByRole("button", { name: "New recovery codes" }).click();
  const codes = page.getByRole("dialog", { name: "Make new recovery codes?" });
  await codes.getByLabel("Code from the app").fill("654321");
  await codes.getByRole("button", { name: "Make new codes" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/auth/2fa/recovery-codes")?.body).toEqual({ code: "654321" });
  await page.getByRole("dialog", { name: "Your new recovery codes" }).getByRole("button", { name: "I've saved them" }).click();

  const table = page.getByRole("table", { name: "Sessions" });
  await expect(table.getByRole("row").first()).toContainText("Chrome on macOS");
  await expect(table.getByRole("row").first()).toContainText("This browser");
  await expect(table).toContainText("Safari on iOS");
  await table.getByRole("button", { name: "Sign out Firefox on Windows" }).click();
  await expect.poll(() => calls.some((c) => c.method === "DELETE" && c.path === "/api/auth/sessions/ses_win")).toBe(true);
  await page.getByRole("button", { name: "Sign out other sessions" }).click();
  await page.getByRole("dialog", { name: "Sign out your other sessions?" }).getByRole("button", { name: "Sign them out" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/auth/sessions/revoke-all")?.body).toEqual({ exceptCurrent: true });

  await expect(page.getByText(/SAML sign-in and SCIM user provisioning are paused/)).toBeVisible();
  await page.getByRole("button", { name: "Revoke SCIM token agl_scim_7d21c0" }).click();
  await page.getByRole("dialog", { name: "Revoke SCIM token agl_scim_7d21c0?" }).getByRole("button", { name: "Revoke" }).click();
  await expect.poll(() => calls.some((c) => c.method === "DELETE" && c.path.endsWith("/scim/tokens/scim_okta"))).toBe(true);

  await page.getByRole("button", { name: "Turn off" }).click();
  const off = page.getByRole("dialog", { name: "Turn off two-factor sign-in?" });
  await off.getByLabel("Code").fill("aegl_rc_test00000003");
  await off.getByRole("button", { name: "Turn off" }).click();
  await expect.poll(() => calls.find((c) => c.path === "/api/auth/2fa/disable")?.body).toEqual({ code: "aegl_rc_test00000003" });
});

test("billing shows the plan and usage, and a paying workspace manages billing instead of starting a second checkout", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/billing");
  const current = page.getByRole("region", { name: "Current plan" });
  await expect(current).toContainText("Shield");
  await expect(current).toContainText("$59 a month, billed yearly ($708)");
  await expect(current).toContainText("Renews Mar 14, 2027");
  await expect(page.getByRole("region", { name: "What you're using" })).toContainText("5 of 15");
  const plans = page.getByRole("table", { name: "Plans" });
  await expect(plans.getByRole("row", { name: /Longest lease/ })).toContainText("7 days");
  await expect(plans.getByRole("button", { name: /^Choose/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Manage billing" }).click();
  await expect(page).toHaveURL("https://billing.example.test/portal");
  expect(calls.some((c) => c.path === "/api/orgs/org_kestrel/billing/portal")).toBe(true);
});

test("billing lets a free workspace pick a plan and period, and highlights a suggested plan", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true, plan: "free" });
  await page.goto("/dashboard/billing?upgrade=CITADEL");
  const plans = page.getByRole("table", { name: "Plans" });
  await expect(plans).toContainText("$2,388 a year, saves $600");
  await page.getByRole("radiogroup", { name: "Billing period" }).getByRole("radio", { name: "Monthly" }).click();
  await expect(plans).not.toContainText("a year, saves");
  await plans.getByRole("button", { name: "Choose Ward, billed monthly" }).click();
  await expect(page).toHaveURL("https://billing.example.test/checkout");
  expect(calls.find((c) => c.path === "/api/orgs/org_kestrel/billing/checkout")?.body).toEqual({ tier: "WARD", interval: "monthly" });
});

// A 12 × 4 PNG: wide, like a wordmark.
const WIDE_PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAwAAAAECAMAAACN+C64AAAAA1BMVEX1sEyP2i/iAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgIB0AAAA0AAEjQ4N1AAAAAElFTkSuQmCC", "base64");

test("workspace page renames the workspace and replaces its logo through the crop editor", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/workspace");
  // The logo shows in the sidebar's workspace switcher.
  await expect(page.getByRole("button", { name: "Switch workspace" }).locator("img")).toBeVisible();

  const name = page.getByLabel("Name");
  await name.fill("Kestrel Labs");
  await page.getByRole("button", { name: "Save" }).click();
  await expect.poll(() => calls.find((c) => c.method === "PATCH")?.body).toEqual({ name: "Kestrel Labs" });

  await page.getByLabel("Logo file").setInputFiles({ name: "kestrel.png", mimeType: "image/png", buffer: WIDE_PNG });
  const dialog = page.getByRole("dialog", { name: "Replace the logo" });
  await expect(dialog.getByRole("slider", { name: "Zoom" })).toBeVisible();
  await dialog.getByRole("button", { name: "Zoom out" }).click();
  await dialog.getByRole("button", { name: "Rotate right" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  const put = calls.find((c) => c.method === "PUT" && c.path === "/api/orgs/org_kestrel/logo");
  expect(put?.body).toMatchObject({ contentType: "image/png" });
  expect((put?.body as { bytes: number }).bytes).toBeGreaterThan(100);
  await expect(page.getByText("Logo updated")).toBeVisible();
});

test("a file that isn't an image is refused before anything is uploaded", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/workspace");
  await page.getByLabel("Logo file").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByText("Pick a PNG, JPG, WebP or SVG image.")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(calls.some((c) => c.method === "PUT")).toBe(false);
});

test("sign-in page uploads a round profile picture", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/security");
  await page.getByLabel("Profile picture file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: WIDE_PNG });
  const dialog = page.getByRole("dialog", { name: "Upload a profile picture" });
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toHaveCount(0);
  expect(calls.find((c) => c.method === "PUT")?.path).toBe("/api/auth/me/avatar");
});

test("an ended lease opens its signed revocation receipt, checks it and downloads it", async ({ page }) => {
  await openConsole(page, "/dashboard/leases");
  await page.getByRole("radiogroup", { name: "Lease status" }).getByRole("radio", { name: /Ended/ }).click();
  await page.getByRole("button", { name: "Revocation receipt for lease_a1c9e5" }).click();
  const dialog = page.getByRole("dialog", { name: "Revocation receipt" });
  await expect(dialog.getByText("Signature valid")).toBeVisible();
  await expect(dialog).toContainText("The database confirmed lease_a1c9e5 and its sessions are gone");
  await expect(dialog).toContainText("payments-prod-replica · payments · PostgreSQL 16.4");
  await expect(dialog).toContainText("entry #1827");
  await dialog.getByRole("button", { name: "Check it yourself" }).click();
  await expect(dialog.getByText(/api\/revocation-receipts\/keys/).first()).toBeVisible();
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Download JSON" }).click();
  expect((await download).suggestedFilename()).toBe("revocation-receipt-lse_a1c9e5.json");
});

test("a database's revocation drill runs on demand, shows each step and saves its schedule", async ({ page }) => {
  const calls = await openConsole(page, "/dashboard/leases");
  await page.getByRole("tab", { name: /Databases/ }).click();
  const staging = page.getByRole("button", { name: "Revocation drill for payments-staging-pg" });
  await expect(staging).toContainText("Passed");
  await staging.click();
  const dialog = page.getByRole("dialog", { name: "Revocation drill" });
  await expect(dialog.getByRole("status").filter({ hasText: "Passed" })).toBeVisible();
  await expect(dialog).toContainText("Earlier runs");

  await dialog.getByRole("button", { name: "Run drill now" }).click();
  await expect(dialog.getByText(/run by clara@kestrel\.systems/)).toBeVisible();
  await expect(dialog.getByLabel("Done")).toHaveCount(5);
  expect(calls.some((c) => c.method === "POST" && c.path === "/api/projects/prj_payments/db-targets/tgt_staging/drills")).toBe(true);

  await dialog.getByLabel(/Pause new leases/).check();
  await dialog.getByRole("button", { name: "Save schedule" }).click();
  await expect.poll(() => calls.find((c) => c.method === "PUT")?.body).toEqual({ enabled: true, intervalHours: 24, blocksLeases: true });
});
