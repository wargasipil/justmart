/// <reference types="vitest/config" />
import mdx from "@mdx-js/rollup";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import remarkGfm from "remark-gfm";
import { defineConfig } from "vite";

import { variantOf } from "./scripts/content.mjs";
import { manualPlugin, remarkHeadingIds } from "./scripts/plugin.mjs";

// The user manual: a Vite + React app whose pages are MDX files (the setup of
// San UI Kit's own docs site). ONE source, built twice (scripts/build.mjs):
//
//   MANUAL_VARIANT=apotek  -> dist/apotek, served at /manual/apotek/ (pharmacy)
//   MANUAL_VARIANT=toko    -> dist/toko,   served at /manual/toko/   (retail)
//
// The Justmart binary embeds dist/ (backend/internal/web/dist_manual) and
// serves it with a SPA fallback; /manual sends a shop to its own type.
//
//   npm run dev     dev server on http://127.0.0.1:5177/manual/apotek/ (MANUAL_VARIANT=toko for the other)
//   npm run build   both builds into dist/

const variant = variantOf(process.env.MANUAL_VARIANT ?? "apotek");
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig(({ command }) => ({
  base: `/manual/${variant}/`,
  plugins: [
    { enforce: "pre", ...mdx({ remarkPlugins: [remarkGfm, remarkHeadingIds(variant)] }) },
    react({ include: /\.(mdx|tsx?)$/ }),
    manualPlugin(variant),
  ],
  // The build copies public/ itself (without the other type's screenshots).
  publicDir: command === "serve" ? "public" : false,
  server: { host: "127.0.0.1", port: 5177, strictPort: true },
  preview: { host: "127.0.0.1", port: 5178, strictPort: true },
  build: {
    outDir: here(`dist/${variant}`),
    emptyOutDir: true,
    target: "es2022",
    // The main chunk holds React, Chakra and the kit; every page is its own chunk.
    chunkSizeWarningLimit: 1500,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.{ts,tsx}"],
  },
}));
