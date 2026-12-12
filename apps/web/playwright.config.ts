import { defineConfig, devices } from "@playwright/test";

// Visual regression suite. Runs against a production build so screenshots match
// what users get. The API is never contacted: tests/visual/mock-api.ts answers
// every request to MOCK_API_URL inside the browser.
const PORT = 3110;
export const MOCK_API_URL = "http://127.0.0.1:4999";

export default defineConfig({
  testDir: "./tests/visual",
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  expect: {
    timeout: 15_000,
    toHaveScreenshot: {
      // Absorbs antialiasing noise between runs; layout or color regressions
      // move far more pixels than this.
      maxDiffPixelRatio: 0.01,
      animations: "disabled",
      caret: "hide",
    },
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    colorScheme: "dark",
    reducedMotion: "reduce",
  },
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 600_000,
    env: { NODE_ENV: "production", NEXT_PUBLIC_API_URL: MOCK_API_URL, NEXT_PUBLIC_DEV_KIT: "1", NEXT_TELEMETRY_DISABLED: "1" },
  },
});
