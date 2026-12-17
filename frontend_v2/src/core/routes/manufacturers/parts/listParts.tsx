import { Button } from "@chakra-ui/react";
import { EmptyState, icons, useDataTable } from "@wargasipil/san-ui-kit";
import { ArchiveIcon, FactoryIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

// ArchiveSelected archives the selected manufacturers (the list's bulk action:
// manufacturers are archived, not deleted). It asks first, through onArchive,
// and clears the selection when that went through.
export function ArchiveSelected({ onArchive }: { onArchive(ids: string[]): Promise<boolean> }) {
  const { t } = useTranslation();
  const { selected, setSelected, view } = useDataTable();
  if (selected.size === 0 || view === "cards") return null;
  return (
    <Button
      size="sm"
      variant="outline"
      colorPalette="red"
      onClick={async () => {
        if (await onArchive([...selected].map(String))) setSelected(new Set());
      }}
    >
      <ArchiveIcon />
      {t("v2.manufacturers.archiveSelected", { n: selected.size })}
    </Button>
  );
}

// NoManufacturers shows when the search / filter leaves no manufacturer (kit
// guidelines section 6, rule 4): what is missing and, for managers, the action
// that fills it.
export function NoManufacturers({ onAdd }: { onAdd?(): void }) {
  const { t } = useTranslation();
  return (
    <EmptyState.Root size="md">
      <EmptyState.Indicator>
        <FactoryIcon />
      </EmptyState.Indicator>
      <EmptyState.Title>{t("v2.manufacturers.list.empty")}</EmptyState.Title>
      <EmptyState.Description>{t("v2.manufacturers.list.emptyHint")}</EmptyState.Description>
      {onAdd && (
        <EmptyState.Actions>
          <Button colorPalette="brand" onClick={onAdd}>
            <icons.add />
            {t("inventory.manufacturers.addTitle")}
          </Button>
        </EmptyState.Actions>
      )}
    </EmptyState.Root>
  );
}
