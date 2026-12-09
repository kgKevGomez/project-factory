import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/web",
  testMatch: "**/*.pw.ts",
  globalSetup: "./tests/web/global-setup.ts",
  globalTeardown: "./tests/web/global-teardown.ts",
  workers: 1,
  fullyParallel: false,
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    ...devices["Desktop Chrome"],
    browserName: "chromium",
    headless: true,
    viewport: { width: 1280, height: 800 },
  },
  projects: [{ name: "chromium", use: { browserName: "chromium", viewport: { width: 1280, height: 800 } } }],
});
