import { expect, test } from "@playwright/test";
import { mockApi } from "./mock-api";

test("databases view lists connectors and registers a database through one", async ({ page }) => {
  const calls = await mockApi(page, { signedIn: true });
  await page.goto("/dashboard/leases?view=databases");
  const connectors = page.getByRole("list", { name: "Connectors" });
  await expect(connectors).toContainText("vpc-east");
  await expect(connectors).toContainText("Online");
  await expect(connectors.getByTitle("Registered as ledger-prod")).toContainText("ledger");

  await page.getByRole("button", { name: "Register database" }).click();
  const dialog = page.getByRole("dialog", { name: "Register a database" });
  await dialog.getByLabel("Name").fill("orders-private");
  await dialog.getByRole("radio", { name: "Through a connector" }).click();
  await expect(dialog.getByLabel("Admin connection URL")).toHaveCount(0);
  await dialog.getByRole("button", { name: /Connector/ }).click();
  await page.getByRole("option", { name: /vpc-east/ }).click();
  await dialog.getByRole("button", { name: /Database on the connector/ }).click();
  // The database already registered isn't offered again.
  await expect(page.getByRole("option", { name: /ledger/ })).toHaveCount(0);
  await page.getByRole("option", { name: /orders/ }).click();
  await dialog.getByRole("button", { name: "Register database" }).click();
  await expect.poll(() => calls.find((c) => c.path.endsWith("/db-targets"))?.body).toMatchObject({
    name: "orders-private", connectorId: "cnr_vpc_east", connectorDatabase: "orders",
  });
  expect(JSON.stringify(calls.find((c) => c.path.endsWith("/db-targets"))?.body)).not.toContain("adminConnectionUrl");
});

test("adding a connector shows its one-time enrollment commands", async ({ page }) => {
  await mockApi(page, { signedIn: true });
  await page.route("**/api/projects/*/connectors", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await route.fulfill({ status: 201, headers: { "access-control-allow-origin": "*" }, json: {
      connector: { id: "cnr_new", name: "vpc-west", status: "AWAITING_ENROLLMENT", databases: [] }, enrollmentToken: "agl_cn_test0000only",
    } });
  });
  await page.goto("/dashboard/leases?view=databases");
  await page.getByRole("button", { name: "Add connector" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a connector" });
  await dialog.getByLabel("Name").fill("vpc-west");
  await dialog.getByRole("button", { name: "Create enrollment token" }).click();
  const enroll = page.getByRole("dialog", { name: "Enroll the connector" });
  await expect(enroll).toContainText("node packages/connector/dist/cli.js enroll agl_cn_test0000only");
  await expect(enroll).toContainText("docs/CONNECTOR.md");
});
