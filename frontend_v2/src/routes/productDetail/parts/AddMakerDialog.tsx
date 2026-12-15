import { chakra, Stack, Text } from "@chakra-ui/react";
import { FormDialog, SearchInput } from "@wargasipil/san-ui-kit";
import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";

import { useManufacturerSearch } from "../queries";

interface AddMakerDialogProps {
  open: boolean;
  // already listed: not offered again.
  exclude: readonly string[];
  onClose(): void;
  onPick(id: string): Promise<unknown>;
}

// AddMakerDialog picks one more approved pabrik: a server search
// (SearchManufacturers, 20 hits) and a pick list; Save adds the picked one.
export function AddMakerDialog(props: AddMakerDialogProps) {
  return props.open ? <AddMakerForm {...props} /> : null;
}

function AddMakerForm({ open, exclude, onClose, onPick }: AddMakerDialogProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState("");
  const [error, setError] = useState("");
  const deferred = useDeferredValue(query.trim());
  const hits = (useManufacturerSearch(deferred, open).data ?? []).filter((m) => !exclude.includes(m.id));

  return (
    <FormDialog
      open={open}
      onOpenChange={({ open }) => !open && onClose()}
      title={t("inventory.products.addManufacturer")}
      saveLabel={t("common.add")}
      cancelLabel={t("common.cancel")}
      onSubmit={async () => {
        if (!picked) {
          setError(t("validation.required"));
          return false;
        }
        try {
          await onPick(picked);
        } catch {
          return false; // the refusal is already the global failed-save toast
        }
        onClose();
      }}
    >
      <Stack gap="3">
        <SearchInput
          value={query}
          onValueChange={({ value }) => setQuery(value)}
          placeholder={t("v2.productDetail.makers.searchPlaceholder")}
        />
        {error && !picked && (
          <Text textStyle="sm" color="fg.error">
            {error}
          </Text>
        )}
        <Stack gap="0" role="radiogroup" aria-label={t("inventory.products.manufacturers")} maxH="64" overflowY="auto">
          {hits.length === 0 && (
            <Text textStyle="sm" color="ink.muted" py="2">
              {t("common.noResults")}
            </Text>
          )}
          {hits.map((m) => (
            <chakra.button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={picked === m.id}
              textAlign="start"
              px="3"
              py="2"
              borderRadius="md"
              bg={picked === m.id ? "brand.subtle" : undefined}
              _hover={{ bg: picked === m.id ? "brand.subtle" : "bg.muted" }}
              onClick={() => setPicked(m.id)}
            >
              <Text fontWeight={picked === m.id ? "semibold" : "normal"}>{m.name}</Text>
              <Text textStyle="xs" color="ink.muted" fontFamily="mono">
                {m.code}
              </Text>
            </chakra.button>
          ))}
        </Stack>
      </Stack>
    </FormDialog>
  );
}
