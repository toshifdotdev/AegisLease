import { readFileSync, statSync, writeFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

// Measure uncompressed, external first-load JavaScript in bytes. Include
// Next's runtime once and union layout + page chunks, including dynamic pages.
// No route requests, prefetches, lazy imports or legacy nomodule polyfills.
const output = new URL("../.next-prod/", import.meta.url);
const limits = new URL("./bundle-budgets.json", import.meta.url);
const read = file => readFileSync(new URL(file, output), "utf8");
const update = process.argv.includes("--update");
const budgets = update ? {} : JSON.parse(readFileSync(limits, "utf8"));
const { rootMainFiles } = JSON.parse(read("build-manifest.json"));
const routes = JSON.parse(read("app-path-routes-manifest.json"));
if (!rootMainFiles?.length || !read("BUILD_ID").trim()) throw new Error("Run the production web build first.");

const measured = new Set();
for (const [entry, route] of Object.entries(routes)) {
  if (!entry.endsWith("/page")) continue;
  // Turbopack emits compressed JS manifests, not plain JSON. Read only
  // the manifests from this checkout's trusted production build.
  const file = `server/app${entry}_client-reference-manifest.js`;
  const context = {};
  runInNewContext(read(file), context, { filename: file, timeout: 1000 });
  const files = context.__RSC_MANIFEST?.[entry]?.entryJSFiles;
  if (!files || !Object.keys(files).length) throw new Error(`No client manifest for ${route}`);
  const chunks = new Set([...rootMainFiles, ...Object.values(files).flat()]);
  let bytes = 0;
  for (const chunk of chunks) {
    if (!/^static\/chunks\/[\w./-]+\.js$/.test(chunk) || chunk.includes("..")) throw new Error(`Unexpected chunk ${chunk}`);
    bytes += statSync(new URL(chunk, output)).size;
  }
  measured.add(route);
  if (update) budgets[route] = Math.ceil(bytes * 11 / 10);
  const budget = budgets[route];
  if (!Number.isSafeInteger(budget) || bytes > budget) {
    console.error(`FAIL ${route}: ${bytes} bytes, budget ${budget ?? "missing"}`);
    process.exitCode = 1;
  } else {
    console.log(`${route}  ${bytes} / ${budget} bytes`);
  }
}
if (!measured.size) throw new Error("Build has no app pages");
for (const route of Object.keys(budgets)) {
  if (!measured.has(route)) throw new Error(`Missing route in build: ${route}`);
}
if (update) writeFileSync(limits, JSON.stringify(budgets, null, 2) + "\n");
