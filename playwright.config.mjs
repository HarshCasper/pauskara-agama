import { defineConfig, devices } from "@playwright/test";

const allBrowsers = process.env.PLAYWRIGHT_ALL_BROWSERS === "1";

const projects = [
  {
    name: "chromium",
    use: { ...devices["Desktop Chrome"] }
  }
];

if (allBrowsers) {
  projects.push(
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"] }
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"] }
    }
  );
}

export default defineConfig({
  testDir: "./tests/browser",
  fullyParallel: true,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: "http://127.0.0.1:4173",
    trace: "off"
  },
  projects,
  webServer: {
    command: "node scripts/test-server.mjs",
    url: "http://127.0.0.1:4173/",
    reuseExistingServer: false,
    timeout: 60000
  }
});
