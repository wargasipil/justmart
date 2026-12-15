import { Button } from "@chakra-ui/react";
import { EmptyState, icons } from "@wargasipil/san-ui-kit";
import { Package, Pill } from "lucide-react";
import { useTranslation } from "react-i18next";

// NoProducts shows when the list has nothing to show: what is missing and,
// for a manager, the action that fills it.
export function NoProducts({ pharmacy, onAdd }: { pharmacy: boolean; onAdd?: () => void }) {
  const { t } = useTranslation();
  const Icon = pharmacy ? Pill : Package;
  return (
    <EmptyState.Root size="md">
      <EmptyState.Indicator>
        <Icon />
      </EmptyState.Indicator>
      <EmptyState.Title>{t("v2.products.list.empty")}</EmptyState.Title>
      <EmptyState.Description>
        {t(onAdd ? "v2.products.list.emptyHint" : "v2.products.list.emptyHintReadOnly")}
      </EmptyState.Description>
      {onAdd && (
        <EmptyState.Actions>
          <Button colorPalette="brand" onClick={onAdd}>
            <icons.add />
            {t("inventory.products.addTitle")}
          </Button>
        </EmptyState.Actions>
      )}
    </EmptyState.Root>
  );
}
