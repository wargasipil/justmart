import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";

import "./core/lib/i18n";
// the failed-toast rule (code line + sentence), installed on the kit before any toast
import "./core/lib/notify";
import { Providers } from "./core/app/Providers";
import { buildRouter } from "./core/app/router";
import { loadPack } from "./core/pack/load";
import { packLoaders } from "./packs";

// The app root: ask the server which business type it runs, load ONLY that
// pack (core + one pack, never two), then build the router from it.
void loadPack(packLoaders).then((pack) => {
  const router = buildRouter(pack);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Providers>
        <RouterProvider router={router} />
      </Providers>
    </StrictMode>,
  );
});
