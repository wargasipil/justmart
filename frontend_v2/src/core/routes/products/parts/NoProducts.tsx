import { Button } from "@chakra-ui/react";
import { EmptyState, icons } from "@wargasipil/san-ui-kit";
import { Package, Pill } from "lucide-react";
import { useTranslation } from "react-i18next";

// NoProducts shows when the list has nothing to show. With a search or a
// filter on, what to change; on a shop with no products yet (the first day),
// how to fill it: Impor (outline) and Tambah (solid) for a manager.
export function NoProducts({
  pharmacy,
  filtered,
  onAdd,
  onImport,
}: {
  pharmacy: boolean;
  filtered: boolean;
  onAdd?: () => void;
  onImport?: () => void;
}) {
  const { t } = useTranslation();
  const Icon = pharmacy ? Pill : Package;
  const first = !filtered;
  return (
    <EmptyState.Root size="md" data-testid={first ? "products-first-empty" : "products-empty"}>
      <EmptyState.Indicator>
        <Icon />
      </EmptyState.Indicator>
      <EmptyState.Title>{t(first ? "v2.products.list.firstEmpty" : "v2.products.list.empty")}</EmptyState.Title>
      <EmptyState.Description>
        {first
          ? t(onAdd ? "v2.products.list.firstEmptyHint" : "v2.products.list.firstEmptyReadOnly")
          : t(onAdd ? "v2.products.list.emptyHint" : "v2.products.list.emptyHintReadOnly")}
      </EmptyState.Description>
      {onAdd && (
        <EmptyState.Actions>
          {first && onImport && (
            <Button variant="outline" onClick={onImport}>
              <icons.upload />
              {t("v2.products.list.import")}
            </Button>
          )}
          <Button colorPalette="brand" onClick={onAdd}>
            <icons.add />
            {t("inventory.products.addTitle")}
          </Button>
        </EmptyState.Actions>
      )}
    </EmptyState.Root>
  );
}
