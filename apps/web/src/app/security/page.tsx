import React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  KeyRound,
  Database,
  Cpu,
  ShieldAlert,
  Activity,
  Lock,
  ArrowRight,
} from "lucide-react";
import { Navbar } from "@/components/navbar";
import { SiteFooter } from "@/components/site-footer";

export const metadata: Metadata = {
  title: "Security & Cryptographic Architecture | AegisLease",
  description:
    "Deep technical overview of AegisLease's per-tenant AES-256-GCM envelope vault, pg_advisory_lock dynamic PostgreSQL provisioning, Redis Lua firewall, and SHA-256 audit chain.",
};

const PILLARS = [
  {
    icon: KeyRound,
    title: "1. Per-Tenant Two-Layer AES-256-GCM Envelope Hierarchy",
    body: "Every organization workspace mints an isolated 256-bit Tenant Key Encryption Key (KEK), wrapped by the deployment Master KEK (or unwrapped in RAM at boot via cloud KMS / Transit auto-unseal). Each individual secret version mints a fresh 256-bit Data Encryption Key (DEK) and 96-bit IV. Rotating a tenant KEK re-wraps only the 32-byte DEK envelopes at 19,700 ops/sec, so secret ciphertexts are never decrypted during rotation.",
    code: `Ciphertext = AES-256-GCM(DEK_vN, IV_data, Plaintext)
WrappedDEK = AES-256-GCM(TenantKEK_org, IV_dek, DEK_vN)
WrappedTenantKEK = AES-256-GCM(MasterKEK_root, IV_org, TenantKEK_org)`,
  },
  {
    icon: Database,
    title: "2. Advisory-Locked Dynamic PostgreSQL Provisioning & Verified Rotation",
    body: "Static connection URLs are never distributed to developers or CI runners. Instead, AegisLease acquires pg_advisory_lock, executes CREATE ROLE lease_<id> WITH LOGIN PASSWORD ... VALID UNTIL ... CONNECTION LIMIT 3, and binds statement_timeout = 5s. Root target rotation runs ALTER ROLE, opens an independent probe connection (SELECT 1), and automatically rolls back the catalog transaction if verification fails.",
    code: `SELECT pg_advisory_lock(918273645);
CREATE ROLE lease_8f2a91c04d12 LOGIN PASSWORD '...' VALID UNTIL '...';
GRANT SELECT ON ALL TABLES IN SCHEMA public TO lease_8f2a91c04d12;
-- On revocation or expiry:
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'lease_8f2a91c04d12';
DROP ROLE IF EXISTS lease_8f2a91c04d12;`,
  },
  {
    icon: Cpu,
    title: "3. Atomic Single-Threaded Redis Lua AI Firewall",
    body: "Autonomous agents and contractors receive short-lived lse_pxy_ handles rather than raw upstream API keys. Every inbound proxy call executes a single atomic Redis Lua script that validates Kill-Switch revocation, millisecond TTL, HTTP verb allowlists, URL path prefixes, sliding-window RPM, the total request quota and a spend cap that holds each call's worst-case cost in 0.38ms before streaming SSE tokens.",
    code: `-- Excerpt of the atomic Redis Lua gate (proxy.service.ts)
if redis.call("EXISTS", revokedPrefix .. leaseId) == 1 then return { -2, "LEASE_REVOKED" } end
if (usedSoFar + 1) * costMicro > capMicro then return { -8, "SPEND_CAP_EXCEEDED" } end
redis.call("HINCRBY", proxyKey, "remainingRequests", -1)`,
  },
  {
    icon: ShieldAlert,
    title: "4. Canary Honey-Secrets, Honey-Burn Links & Session Reuse Lockout",
    body: "Decoy cny_ URLs planted in vault bundles and armed Honey-Burn links act as zero-false-positive intrusion tripwires: any external probe receives a realistic 403 AccessDeniedException decoy while AegisLease dispatches CRITICAL alerts and triggers the Project Emergency Kill Switch. Refresh tokens enforce strict rotation family tracking; replaying a rotated token revokes every session for that user.",
    code: `Replay Detected on Rotated RefreshSession ->
  UPDATE "RefreshSession" SET "revokedAt" = NOW(), "revokedReason" = 'token-reuse-detected'
  RECORD CRITICAL SHA-256 AUDIT EVENT ("REFRESH_TOKEN_REUSE")`,
  },
];

const BENCHMARKS = [
  { workload: "AES-256-GCM Two-Layer Envelope Encrypt/Decrypt", throughput: "13,100 ops/sec", invariant: "Authenticated 128-bit GCM tags verified" },
  { workload: "Zero-Decryption Tenant KEK Re-Wrap", throughput: "19,700 ops/sec", invariant: "0 secret ciphertexts decrypted in RAM" },
  { workload: "Redis Lua AI Proxy Firewall (300-way race)", throughput: "489 ops/sec (0.38ms Lua)", invariant: "Strictly 100 × 200 OK, 200 × 429" },
  { workload: "Redis GETDEL One-Time Burn (200-way race)", throughput: "983 ops/sec", invariant: "Strictly 1 × 200 OK, 199 × 410 Gone" },
  { workload: "PostgreSQL Role Provisioning / PID Termination", throughput: "66.7 / 90.9 roles/sec", invariant: "Zero deadlocks under pg_advisory_lock" },
];

export default function SecurityArchitecturePage() {
  return (
    <div className="film-grain min-h-screen bg-canvas">
      <Navbar />

      <main className="mx-auto max-w-5xl px-4 py-16 sm:px-6 sm:py-24">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-2 rounded-md border border-white/[0.14] bg-white/3 px-3 py-1.5 font-mono text-[11px] text-neutral-300">
            <Lock className="h-3.5 w-3.5 text-white" />
            <span>ZERO-TRUST ARCHITECTURE SPECIFICATION</span>
          </div>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
            Engineered from cryptographic{" "}
            <span className="font-display-serif font-normal italic">
              first principles.
            </span>
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-neutral-400 sm:text-base sm:leading-6">
            AegisLease assumes networks are hostile, developer laptops get
            compromised, and AI agents hallucinate. Every subsystem enforces
            least privilege, bounded lifetime, and mathematical tamper evidence.
          </p>
        </div>

        <div className="mt-14 space-y-6">
          {PILLARS.map((p) => (
            <div
              key={p.title}
              className="specular-card rounded-2xl border border-white/10 bg-[#07070a] p-6 sm:p-8"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/15 bg-white/4">
                  <p.icon className="h-4 w-4 text-white" />
                </span>
                <h2 className="text-lg font-semibold text-white sm:text-xl">
                  {p.title}
                </h2>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-neutral-400 sm:text-sm sm:leading-5">
                {p.body}
              </p>
              <pre className="mt-5 overflow-x-auto rounded-xl border border-white/8 bg-[#040406] p-4 font-mono text-xs leading-relaxed text-neutral-200">
                {p.code}
              </pre>
            </div>
          ))}
        </div>

        {/* SHA-256 Audit Ledger Section */}
        <section id="audit" className="mt-16">
          <div className="specular-card rounded-2xl border border-white/10 bg-[#07070a] p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <Activity className="h-5 w-5 text-white" />
              <h2 className="text-xl font-semibold text-white">
                5. Tamper-Evident SHA-256 Hash-Chained Audit Ledger
              </h2>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-neutral-400 sm:text-sm sm:leading-5">
              Every state transition is serialized per tenant using{" "}
              <code className="font-mono text-neutral-200">
                pg_advisory_xact_lock
              </code>{" "}
              and hashed over canonical sorted JSON:{" "}
              <code className="font-mono text-white">
                entryHash = SHA256(prevHash | orgId | projectId | actor | action
                | targetId | canonicalJson | createdAt)
              </code>
              . Modifying or deleting even a single row in PostgreSQL breaks
              verification at the exact sequence number and is exportable to
              enterprise SIEMs in JSONL and ArcSight CEF.
            </p>
          </div>
        </section>

        {/* Measured Cloud Benchmarks */}
        <section className="mt-16">
          <h2 className="text-2xl font-semibold tracking-tight text-white">
            Measured Cloud Concurrency Benchmarks
          </h2>
          <div className="specular-card mt-6 overflow-x-auto rounded-2xl border border-white/10 bg-[#07070a]">
            <table className="w-full min-w-[640px] text-left text-xs tabular-nums">
              <thead className="border-b border-white/9 bg-white/2 font-mono text-[11px] uppercase tracking-wider text-neutral-400">
                <tr>
                  <th className="px-5 py-3.5">Workload</th>
                  <th className="px-5 py-3.5 text-white">Throughput</th>
                  <th className="px-5 py-3.5">Verified Invariant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {BENCHMARKS.map((b) => (
                  <tr key={b.workload}>
                    <td className="px-5 py-3.5 font-medium text-neutral-200">
                      {b.workload}
                    </td>
                    <td className="px-5 py-3.5 font-mono font-semibold text-white">
                      {b.throughput}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-neutral-400">
                      {b.invariant}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div className="mt-14 flex flex-wrap gap-3">
          <Link
            href="/register"
            className="inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 text-xs font-semibold text-neutral-950 transition hover:bg-neutral-200"
          >
            <span>Deploy Your Zero-Trust Vault</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <Link
            href="/docs"
            className="rounded-full border border-white/15 bg-white/4 px-6 py-3 text-xs font-medium text-white transition hover:bg-white/9"
          >
            Explore CLI &amp; SDK Reference →
          </Link>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
