import { fileURLToPath } from "node:url";

// The monorepo root (two levels up). Set explicitly so Next never picks a
// package.json from a parent folder outside this repository.
const monorepoRoot = fileURLToPath(new URL("../..", import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep production builds separate from `next dev` so `npm run build` never corrupts an active dev server
  distDir: process.env.NODE_ENV === "production" ? ".next-prod" : ".next",
  transpilePackages: ["@aegislease/shared"],
  reactStrictMode: true,
  turbopack: { root: monorepoRoot },
  outputFileTracingRoot: monorepoRoot,
};

export default nextConfig;
