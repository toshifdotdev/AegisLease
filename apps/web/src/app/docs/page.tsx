import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { Terminal, Cpu, Code2, Shield, FileJson } from "lucide-react";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";
import { API_BASE_URL } from "@/lib/api";

export const metadata: Metadata = {
  title: "Developer Documentation: CLI, SDK & MCP Server | AegisLease",
  description:
    "Quickstart guide and technical reference for @aegislease/cli, @aegislease/sdk, @aegislease/mcp-server, CI/CD service tokens, and the OpenAPI 3.1 REST API.",
};

export default function DocsPage() {
  return (
    <div className="film-grain min-h-screen bg-canvas">
      <Navbar />

      <main className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
        {/* grid-cols-1 (minmax(0, 1fr)) and min-w-0: a long code line scrolls in its box
            instead of widening the column past a phone's screen. */}
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
          {/* Left Sticky Table of Contents */}
          <aside className="min-w-0 lg:col-span-3">
            <div className="sticky top-24 space-y-5 rounded-2xl border border-white/8 bg-[#07070a] p-5">
              <div className="font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                Documentation
              </div>
              <ul className="space-y-2.5 text-xs text-neutral-400">
                <li>
                  <a href="#quickstart" className="hover:text-white">
                    1. 60-Second Quickstart
                  </a>
                </li>
                <li>
                  <a href="#cli" className="hover:text-white">
                    2. RAM-Only CLI Runner
                  </a>
                </li>
                <li>
                  <a href="#sdk" className="hover:text-white">
                    3. TypeScript / Node SDK
                  </a>
                </li>
                <li>
                  <a href="#mcp" className="hover:text-white">
                    4. MCP Server for AI Agents
                  </a>
                </li>
                <li>
                  <a href="#cicd" className="hover:text-white">
                    5. CI/CD Service Tokens
                  </a>
                </li>
                <li>
                  <a href="#openapi" className="hover:text-white">
                    6. OpenAPI 3.1 Contract
                  </a>
                </li>
              </ul>
            </div>
          </aside>

          {/* Main Documentation Content */}
          <div className="min-w-0 space-y-12 lg:col-span-9">
            <div>
              <div className="font-mono text-xs text-neutral-500">
                DEVELOPER REFERENCE
              </div>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
                Zero-disk secret injection &amp;{" "}
                <span className="font-display-serif font-normal italic">
                  agentic
                </span>{" "}
                leasing.
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-neutral-400">
                Integrate AegisLease into local development, CI/CD pipelines,
                Node.js microservices, and MCP-compatible autonomous agents in
                minutes.
              </p>
            </div>

            {/* 1. Quickstart */}
            <section
              id="quickstart"
              className="specular-card space-y-4 rounded-2xl border border-white/10 bg-[#07070a] p-6 sm:p-8"
            >
              <div className="flex items-center gap-2.5 text-white">
                <Terminal className="h-4 w-4" />
                <h2 className="text-lg font-semibold">1. 60-Second Quickstart</h2>
              </div>
              <p className="text-xs leading-relaxed text-neutral-400 sm:text-sm sm:leading-5">
                Mint a Personal Access Token (<code className="font-mono">agl_pat_...</code>)
                under <strong>Team &amp; Tokens</strong> in the console, authenticate
                once, and launch any process with secrets and dynamic SQL
                credentials injected purely in child-process RAM:
              </p>
              <pre className="overflow-x-auto rounded-xl border border-white/8 bg-[#040406] p-4 font-mono text-xs leading-relaxed text-neutral-200">
{`# 1. Authenticate your workstation
npx aegislease login --api-url ${API_BASE_URL} --token agl_pat_your_token

# 2. Verify identity & RBAC memberships
npx aegislease whoami

# 3. Run your app with interpolated secrets + ephemeral PostgreSQL role
npx aegislease run --project core-platform --env dev --db -- npm run dev`}
              </pre>
            </section>

            {/* 2. CLI Reference */}
            <section
              id="cli"
              className="specular-card space-y-4 rounded-2xl border border-white/10 bg-[#07070a] p-6 sm:p-8"
            >
              <div className="flex items-center gap-2.5 text-white">
                <Shield className="h-4 w-4" />
                <h2 className="text-lg font-semibold">
                  2. RAM-Only CLI &amp; Live Log Scrubbing
                </h2>
              </div>
              <p className="text-xs leading-relaxed text-neutral-400 sm:text-sm sm:leading-5">
                <code className="font-mono text-neutral-200">@aegislease/cli</code>{" "}
                never writes a <code className="font-mono">.env</code> file to disk.
                It intercepts <code className="font-mono">stdout</code> and{" "}
                <code className="font-mono">stderr</code> streams (longest-secret-first)
                to replace accidental secret prints with{" "}
                <code className="font-mono text-white">[REDACTED:AEGIS]</code>, sends
                automatic Dead-Man&apos;s Switch heartbeats, and revokes PostgreSQL
                roles immediately upon <code className="font-mono">SIGINT</code> /{" "}
                <code className="font-mono">SIGTERM</code>.
              </p>
              <pre className="overflow-x-auto rounded-xl border border-white/8 bg-[#040406] p-4 font-mono text-xs leading-relaxed text-neutral-200">
{`# Share an encrypted one-time burn link from your terminal
npx aegislease burn --ttl 15m --file ./hotfix-credentials.txt

# Export resolved env bundle to stdout and immediately revoke the lease
npx aegislease export --project core-platform --env staging --format dotenv`}
              </pre>
            </section>

            {/* 3. SDK */}
            <section
              id="sdk"
              className="specular-card space-y-4 rounded-2xl border border-white/10 bg-[#07070a] p-6 sm:p-8"
            >
              <div className="flex items-center gap-2.5 text-white">
                <Code2 className="h-4 w-4" />
                <h2 className="text-lg font-semibold">
                  3. Programmatic TypeScript SDK (@aegislease/sdk)
                </h2>
              </div>
              <pre className="overflow-x-auto rounded-xl border border-white/8 bg-[#040406] p-4 font-mono text-xs leading-relaxed text-neutral-200">
{`import { AegisLeaseClient } from "@aegislease/sdk";

const aegis = new AegisLeaseClient({
  baseUrl: "${API_BASE_URL}",
  token: process.env.AEGIS_SERVICE_TOKEN!,
});

// Provision a 30-minute read-only PostgreSQL credential with 60s heartbeat
const lease = await aegis.issueDynamicDbLease({
  projectId: "00000000-0000-0000-0000-000000000000",
  environment: "prod",
  scope: "READ_ONLY",
  ttlSeconds: 1800,
  heartbeatIntervalSeconds: 60,
});

// Cleanly terminate backend PIDs & drop role when worker finishes
await aegis.revokeLease(lease.lease.id);`}
              </pre>
            </section>

            {/* 4. MCP */}
            <section
              id="mcp"
              className="specular-card space-y-4 rounded-2xl border border-white/10 bg-[#07070a] p-6 sm:p-8"
            >
              <div className="flex items-center gap-2.5 text-white">
                <Cpu className="h-4 w-4" />
                <h2 className="text-lg font-semibold">
                  4. Model Context Protocol (@aegislease/mcp-server)
                </h2>
              </div>
              <p className="text-xs leading-relaxed text-neutral-400 sm:text-sm sm:leading-5">
                Expose <code className="font-mono text-white">aegis_query</code> (read-only
                SQL run server-side, so no database password reaches the model),{" "}
                <code className="font-mono text-white">aegis_list_secret_keys</code>{" "}
                (metadata only, never plaintext values), and{" "}
                <code className="font-mono text-white">aegis_proxy_call</code> over
                stdio or hosted <code className="font-mono">POST /api/mcp</code>. Leases a
                session issued are revoked when it ends:
              </p>
              <pre className="overflow-x-auto rounded-xl border border-white/8 bg-[#040406] p-4 font-mono text-xs leading-relaxed text-neutral-200">
{`{
  "mcpServers": {
    "aegislease": {
      "command": "npx",
      "args": ["-y", "@aegislease/mcp-server"],
      "env": {
        "AEGIS_API_URL": "${API_BASE_URL}",
        "AEGIS_API_TOKEN": "agl_pat_..."
      }
    }
  }
}`}
              </pre>
            </section>

            {/* 5. CI/CD */}
            <section
              id="cicd"
              className="specular-card space-y-4 rounded-2xl border border-white/10 bg-[#07070a] p-6 sm:p-8"
            >
              <h2 className="text-lg font-semibold text-white">
                5. Environment-Locked CI/CD Service Tokens
              </h2>
              <p className="text-xs leading-relaxed text-neutral-400 sm:text-sm sm:leading-5">
                Mint <code className="font-mono text-neutral-200">agl_st_...</code>{" "}
                machine tokens locked strictly to one project, one environment,
                and read-only privileges, so a compromised build runner in{" "}
                <code className="font-mono">staging</code> can never read{" "}
                <code className="font-mono">prod</code> or mutate vault secrets.
              </p>
            </section>

            {/* 6. OpenAPI */}
            <section
              id="openapi"
              className="specular-card flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/10 bg-[#07070a] p-6 sm:p-8"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-white">
                  <FileJson className="h-4 w-4" />
                  <h2 className="text-lg font-semibold">
                    6. OpenAPI 3.1 REST Contract
                  </h2>
                </div>
                <p className="text-xs text-neutral-400">
                  Machine-readable OpenAPI 3.1.0 specification covering all 76+
                  REST, SCIM 2.0, SAML 2.0, MCP, and billing endpoints.
                </p>
              </div>
              <a
                href={`${API_BASE_URL}/api/openapi.json`}
                target="_blank"
                rel="noreferrer"
                className="rounded-full bg-white px-5 py-2.5 font-mono text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
              >
                View /api/openapi.json →
              </a>
            </section>

            <div className="pt-2">
              <Link
                href="/register"
                className="inline-block rounded-full bg-white px-6 py-3 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
              >
                Create Free Spark Workspace →
              </Link>
            </div>
          </div>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
