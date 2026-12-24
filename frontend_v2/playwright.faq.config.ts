import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { defineConfig, devices } from "@playwright/test";

// Config for the FAQ tutorial RECORDERS (tests/faq/*.rec.ts), which capture
// faq/videos/<question>/tutorial.webm from frontend_v2. They are not tests:
// they assert nothing, run for minutes by design, and `npm test` (vitest,
// src/**/*.test.ts) never picks them up. See faq/README.md.
//
// The shop is a THROWAWAY one, never the dev database: `justdev faq-shop`
// seeds a small retail demo shop into <repo>/.faq-shop (removed and seeded
// fresh on every run), serves this folder's build (dist/) on 127.0.0.1:18190
// and is stopped when the run ends. No password is needed: the recorders sign
// in over the API as the dev owner. No Cloudflare tunnel is configured, and the
// tunnel env var is not set either, so Pengaturan > Akses jarak jauh reads as on
// a fresh shop PC (a token typed on camera is saved, never started).
//
// Run with `make faq-video` (optionally `q=<slug>`): it builds bin/justdev and
// dist/ first. FAQ_REUSE=1 keeps a shop you started yourself
// (bin/justdev faq-shop --home .faq-shop) between takes.
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");
const home = path.join(repo, ".faq-shop");
const reuse = !!process.env.FAQ_REUSE;
const exe = path.join(repo, "bin", process.platform === "win32" ? "justdev.exe" : "justdev");

if (!reuse && process.env.FAQ_SHOP_STARTED !== "1") {
  // The config is loaded by the runner and again by each worker; only the
  // first load may wipe the shop folder (the env var is inherited).
  process.env.FAQ_SHOP_STARTED = "1";
  fs.rmSync(home, { recursive: true, force: true });
}

export default defineConfig({
  testDir: "./tests/faq",
  testMatch: "*.rec.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  // Failure context lands with the throwaway shop, never in the source tree.
  outputDir: path.join(home, "test-results"),
  // A recording is deliberately slow: captions hold, the cursor glides.
  timeout: 8 * 60_000,
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:18190",
    trace: "off",
    screenshot: "off",
    video: "off", // the recorder opens its own recording context
    actionTimeout: 15_000,
  },
  expect: { timeout: 10_000 },
  webServer: {
    command: `"${exe}" faq-shop --type retail --port 18190 --home "${home}"`,
    url: "http://127.0.0.1:18190/healthz",
    reuseExistingServer: reuse,
    timeout: 300_000, // seeding a small shop takes about a minute
    stdout: "ignore",
    stderr: "pipe",
  },
});
