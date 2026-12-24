import { SanProvider } from "@wargasipil/san-ui-kit";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App";

// The manual is Indonesian only. The colour mode follows the app's (the same
// storage key as frontend_v2), so the manual opens in the look the user picked.
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SanProvider lang="id" colorModeStorageKey="justmart_color_mode">
      <App />
    </SanProvider>
  </StrictMode>,
);
