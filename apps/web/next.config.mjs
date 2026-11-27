/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep production builds separate from `next dev` so `npm run build` never corrupts an active dev server
  distDir: process.env.NODE_ENV === "production" ? ".next-prod" : ".next",
  transpilePackages: ["@aegislease/shared"],
  reactStrictMode: true,
};

export default nextConfig;
