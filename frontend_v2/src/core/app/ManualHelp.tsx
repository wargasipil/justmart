import { IconButton } from "@chakra-ui/react";
import { CircleHelpIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { usePack } from "../pack/active";
import { manualHref } from "./manual";
import type { PageKey } from "./pages";

// The "?" of a page: opens this page's section of the user manual in a new
// tab (core/app/manual.ts). Nothing when the shop has no manual or the page
// none. The Shell puts it in the top bar for every page; the full-screen Kasir
// puts it in its own bar.
export function ManualHelp({ page, size = "sm" }: { page: PageKey | undefined; size?: "xs" | "sm" | "md" }) {
  const { t } = useTranslation();
  const pack = usePack();
  const href = manualHref(pack, page);
  if (!href) return null;
  return (
    <IconButton asChild variant="ghost" size={size} color="brand.fg" aria-label={t("v2.manual.help")} title={t("v2.manual.help")}>
      <a href={href} target="_blank" rel="noopener" data-testid="manual-help">
        <CircleHelpIcon />
      </a>
    </IconButton>
  );
}
