import { HStack, IconButton } from "@chakra-ui/react";
import { confirm, icons } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useTranslation } from "react-i18next";

interface RowActionsProps {
  // names the row in the buttons' labels, e.g. "Ubah diskon Persen (%)".
  editLabel: string;
  deleteLabel: string;
  onEdit(): void;
  // the delete, asked first; resolves when done.
  confirmTitle: string;
  confirmBody: string;
  onDelete(): Promise<unknown>;
  deletedText: string;
}

// RowActions are a managed row's edit and delete buttons (managers only; the
// caller leaves the column out for other roles). Delete asks first, in red.
export function RowActions(p: RowActionsProps) {
  const { t } = useTranslation();
  return (
    <HStack gap="1" justify="flex-end" onClick={(e) => e.stopPropagation()}>
      <IconButton size="xs" variant="ghost" aria-label={p.editLabel} onClick={p.onEdit}>
        <icons.edit />
      </IconButton>
      <IconButton
        size="xs"
        variant="ghost"
        colorPalette="red"
        aria-label={p.deleteLabel}
        onClick={async () => {
          const ok = await confirm({
            title: p.confirmTitle,
            description: p.confirmBody,
            confirmLabel: t("common.delete"),
            destructive: true,
            onConfirm: async () => {
              await p.onDelete();
            },
          });
          if (ok) notify(p.deletedText, "success");
        }}
      >
        <icons.delete />
      </IconButton>
    </HStack>
  );
}
