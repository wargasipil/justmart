// Builds both variants of the manual: dist/apotek and dist/toko (one Vite
// build each, MANUAL_VARIANT set per run). Stops at the first failure.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";

import { ROOT, VARIANT_NAMES } from "./content.mjs";

const vite = join(ROOT, "node_modules", "vite", "bin", "vite.js");
rmSync(join(ROOT, "dist"), { recursive: true, force: true });
for (const variant of VARIANT_NAMES) {
  console.log(`\n== manual: /manual/${variant}/`);
  const r = spawnSync(process.execPath, [vite, "build"], { cwd: ROOT, stdio: "inherit", env: { ...process.env, MANUAL_VARIANT: variant } });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
// The FAQ videos, shared by both builds: dist/videos -> /manual/videos/.
const videos = join(ROOT, "public", "videos");
if (existsSync(videos)) cpSync(videos, join(ROOT, "dist", "videos"), { recursive: true });
