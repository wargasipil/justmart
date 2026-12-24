/// <reference types="vitest/config" />
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// frontend_v2 shares two folders with the old frontend instead of copying them:
//  - the generated ConnectRPC/protobuf code (`buf generate` writes it to
//    ../frontend/src/gen, see buf.gen.yaml), imported here as `@gen/...`;
//  - the translations (../frontend/src/locales), imported as `@locales/...`.
// Both stay where they are, so one `buf generate` and one locale edit serve both
// frontends while v2 is being built. The old frontend is not touched.
const shared = (p: string) => fileURLToPath(new URL(`../frontend/src/${p}`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@gen": shared("gen"),
      "@locales": shared("locales"),
      // The server-error token catalog (pure data) — one list for both
      // frontends; see ../frontend/src/lib/serverErrorCatalog.ts.
      "@serverErrorCatalog": shared("lib/serverErrorCatalog.ts"),
    },
    // The generated files live outside this folder, so a bare import in them
    // (`@bufbuild/protobuf`) would resolve against ../frontend/node_modules and
    // load a second copy (or nothing, on a fresh clone). Dedupe forces this
    // folder's copy, which is also the one the app's own code uses.
    dedupe: ["@bufbuild/protobuf", "@connectrpc/connect", "@connectrpc/connect-web", "react", "react-dom"],
  },
  server: {
    host: "127.0.0.1",
    port: 5176,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] },
    // Same contract as the old frontend: the backend serves Connect under /api
    // and strips the prefix itself, so the proxy does not rewrite.
    proxy: {
      "/api": { target: process.env.JUSTMART_API ?? "http://127.0.0.1:8080", changeOrigin: true },
      // The user manual is served by the backend too (/manual/apotek, /manual/toko).
      "/manual": { target: process.env.JUSTMART_API ?? "http://127.0.0.1:8080", changeOrigin: true },
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
