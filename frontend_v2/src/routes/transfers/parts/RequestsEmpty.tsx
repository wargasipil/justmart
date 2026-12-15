import { Button } from "@chakra-ui/react";
import { EmptyState } from "@wargasipil/san-ui-kit";
import { ArrowLeftRightIcon, InboxIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Quick } from "../requests";

// RequestsEmpty is the request list's empty state: none at all, none waiting
// for the viewer, or none matching the search / period.
export function RequestsEmpty({ quick, filtered, onNew, size = "md" }: { quick: Quick; filtered: boolean; onNew?(): void; size?: "sm" | "md" }) {
  const { t } = useTranslation();
  const k = "v2.transfers.req.";
  return (
    <EmptyState.Root size={size}>
      <EmptyState.Indicator>
        <InboxIcon />
      </EmptyState.Indicator>
      <EmptyState.Title>{filtered ? t(`${k}noMatch`) : quick === "approve" ? t(`${k}emptyApprove`) : t(`${k}empty`)}</EmptyState.Title>
      <EmptyState.Description>{t(`${k}emptyHint`)}</EmptyState.Description>
      {onNew && !filtered && (
        <EmptyState.Actions>
          <Button colorPalette="brand" onClick={onNew}>
            <ArrowLeftRightIcon />
            {t(`${k}new`)}
          </Button>
        </EmptyState.Actions>
      )}
    </EmptyState.Root>
  );
}
