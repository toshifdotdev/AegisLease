import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { requireApprovedHttpDestination, requestApprovedHttpDestination } from "../src/utils/http-egress";
import { approveFixtureHttpDestination } from "./fixtures/http-egress";

const projectId = "synthetic-project-a";
const dev = { projectId, kind: "proxy", environment: "dev" } as const;
const webhook = { projectId, kind: "webhook" } as const;
const syntheticOrigin = "http://service.example.test:1234";

// Operator pins only; public mode has its own tests in public-egress.test.ts.
beforeEach(() => vi.stubEnv("AEGIS_EGRESS_MODE", "allowlist"));
afterEach(() => vi.unstubAllEnvs());

it("requires an exact approval for the project, environment, feature and origin", async () => {
  vi.stubEnv("AEGIS_HTTP_EGRESS_ROUTES", "{}");
  await expect(requireApprovedHttpDestination(syntheticOrigin, dev)).rejects.toThrow(/not approved/);
  approveFixtureHttpDestination(projectId, syntheticOrigin, dev);
  await expect(requireApprovedHttpDestination(`${syntheticOrigin}/v1`, dev)).resolves.toBeUndefined();
  await expect(requireApprovedHttpDestination(syntheticOrigin, { ...dev, projectId: "synthetic-project-b" })).rejects.toThrow(/not approved/);
  await expect(requireApprovedHttpDestination(syntheticOrigin, { ...dev, environment: "prod" })).rejects.toThrow(/not approved/);
  await expect(requireApprovedHttpDestination(syntheticOrigin, webhook)).rejects.toThrow(/not approved/);
  await expect(requireApprovedHttpDestination("http://service.example.test:1235", dev)).rejects.toThrow(/not approved/);
  vi.stubEnv("NODE_ENV", "production");
  await expect(requireApprovedHttpDestination(syntheticOrigin, dev)).rejects.toThrow(/not approved/);
});

it.each(["127.0.0.1", "10.20.30.40", "169.254.1.1", "::1", "::ffff:127.0.0.1", "fe80::1", "fc00::1"])(
  "denies a protected HTTPS destination address even when configured (%s)", async (address) => {
    const url = "https://receiver.example.test";
    vi.stubEnv("AEGIS_HTTP_EGRESS_ROUTES", JSON.stringify({ [projectId]: { webhook: { [url]: address } } }));
    await expect(requireApprovedHttpDestination(url, webhook)).rejects.toThrow(/not approved/);
  },
);

it("uses the approved socket address, preserves the origin and declines redirects and removed routes", async () => {
  const received: Array<{ host: string | undefined; body: string; path: string | undefined }> = [];
  const server = createServer(async (req, res) => {
    received.push({ host: req.headers.host, body: await text(req), path: req.url });
    if (req.url === "/redirect") {
      res.writeHead(307, { location: "/other" }).end();
      return;
    }
    res.end("fixture response");
  }).listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Expected a fixture TCP address");
    const origin = `http://service.example.test:${address.port}`;
    approveFixtureHttpDestination(projectId, origin, webhook);
    const options = { method: "POST", headers: { "content-type": "text/plain" }, body: "synthetic payload" };
    const response = await requestApprovedHttpDestination(`${origin}/fixture?check=1`, webhook, options);
    expect(response.statusCode).toBe(200);
    expect(await text(response)).toBe("fixture response");
    expect(received).toEqual([{ host: `service.example.test:${address.port}`, body: "synthetic payload", path: "/fixture?check=1" }]);
    await expect(requestApprovedHttpDestination(`${origin}/redirect`, webhook, options))
      .rejects.toMatchObject({ code: "HTTP_REDIRECT_DENIED" });
    vi.stubEnv("AEGIS_HTTP_EGRESS_ROUTES", "{}");
    await expect(requestApprovedHttpDestination(`${origin}/fixture`, webhook, options))
      .rejects.toMatchObject({ code: "HTTP_DESTINATION_DENIED" });
    expect(received.map(({ path }) => path)).toEqual(["/fixture?check=1", "/redirect"]);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
