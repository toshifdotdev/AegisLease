// Fails on high or critical advisories in production dependencies.
// Each ignored advisory carries its reason; remove it once it no longer applies.
import { execFileSync } from "node:child_process";

const IGNORED = {
  // CVE-2023-54404 was withdrawn by its CNA: memory use only grows with input that
  // JSON.parse already allocated. Our request bodies are size-limited.
  "GHSA-mrhx-c7xc-m3w5": "withdrawn CVE (zod)",
  // Both sit in @prisma/config, which only the Prisma CLI loads to read our own
  // prisma.config at migrate time; no request input reaches them. Fixed by the
  // Prisma 7 upgrade, which is tracked separately because it changes the client API.
  "GHSA-ggr8-5vv4-36mx": "deepmerge-ts inside the Prisma CLI config loader; fixed by Prisma 7",
  "GHSA-7589-6fvf-x4pw": "effect inside the Prisma CLI config loader; fixed by Prisma 7",
};

let raw;
try {
  raw = execFileSync("npm", ["audit", "--omit=dev", "--json"], { encoding: "utf8", shell: process.platform === "win32" });
} catch (err) {
  raw = err.stdout; // npm audit exits non-zero when it finds anything
}
const report = JSON.parse(raw);
const found = new Map();
for (const [name, v] of Object.entries(report.vulnerabilities ?? {})) {
  for (const via of v.via) {
    if (typeof via !== "object" || !["high", "critical"].includes(via.severity)) continue;
    const id = via.url?.split("/").pop();
    if (IGNORED[id]) continue;
    found.set(`${id} ${name}`, `${via.severity}: ${via.title} (${via.url})`);
  }
}
for (const [id, reason] of Object.entries(IGNORED)) console.log(`ignored ${id}: ${reason}`);
if (found.size) {
  for (const [key, detail] of found) console.error(`${key} — ${detail}`);
  process.exit(1);
}
console.log("No high or critical advisories in production dependencies.");
