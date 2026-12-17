import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against a production build (vite build --mode e2e) whose CRM address
 * is fake: the tests answer the CRM's REST, auth and realtime calls themselves, so live
 * mode is exercised without a real database. Run: npm run test:e2e
 */
const PORT = Number(process.env.E2E_PORT ?? 4174);
const gl = { launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } };

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "off", screenshot: "only-on-failure" },
  webServer: {
    command: `npx vite build --mode e2e --outDir dist-e2e --emptyOutDir && npx vite preview --mode e2e --outDir dist-e2e --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: "desktop", use: { browserName: "chromium", viewport: { width: 1440, height: 900 }, ...gl } },
    { name: "phone", use: { ...devices["iPhone 15"], browserName: "chromium", ...gl } },
  ],
});
