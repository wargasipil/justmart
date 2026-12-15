import { Badge, HStack, IconButton, Stack, Text } from "@chakra-ui/react";
import { FormPage, icons } from "@wargasipil/san-ui-kit";
import { StarIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { useManufacturerRefs } from "../queries";
import { errorsIn } from "./checks";
import { ManufacturerPicker } from "./ManufacturerPicker";
import type { SectionProps } from "./props";

// MakersSection is "Pabrik" (the kit's "Manufacturer & supplier", without the
// supplier and purchase price, which Justmart keeps on batches): every pabrik
// the product may be sourced from, the usual (primary) one marked, and a
// search to add one. Saved with CreateProduct/UpdateProduct (the primary) and
// SetProductManufacturers (the whole list).
export function MakersSection({ form, onChange, errors }: SectionProps) {
  const { t } = useTranslation();
  const refs = useManufacturerRefs(form.makers);
  const error = errors.makers;

  const add = (id: string) => {
    if (form.makers.includes(id)) return;
    // A first source becomes the usual one; later ones never displace it.
    onChange({ ...form, makers: [...form.makers, id], primaryMaker: form.primaryMaker || id });
  };
  const remove = (id: string) => {
    const makers = form.makers.filter((m) => m !== id);
    onChange({ ...form, makers, primaryMaker: form.primaryMaker === id ? (makers[0] ?? "") : form.primaryMaker });
  };

  return (
    <FormPage.Section id="makers" title={t("inventory.products.manufacturers")} optional errors={errorsIn(errors, "makers")}>
      <Stack gap="3">
        <Text textStyle="sm" color="ink.muted">
          {t("inventory.products.manufacturersDescription")}
        </Text>
        {form.makers.length === 0 && (
          <Text textStyle="sm" color="ink.muted">
            {t("inventory.products.noManufacturers")}
          </Text>
        )}
        {form.makers.map((id) => {
          const name = refs.get(id)?.name ?? "…";
          return (
            <HStack key={id} justify="space-between" gap="2" borderBottomWidth="1px" borderColor="border" pb="2">
              <HStack gap="2" minW="0">
                <Text textStyle="sm" truncate>
                  {name}
                </Text>
                {id === form.primaryMaker && (
                  <Badge size="sm" colorPalette="brand">
                    {t("inventory.products.primaryManufacturer")}
                  </Badge>
                )}
              </HStack>
              <HStack gap="1">
                {id !== form.primaryMaker && (
                  <IconButton
                    size="xs"
                    variant="ghost"
                    aria-label={`${t("inventory.products.makePrimaryManufacturer")}: ${name}`}
                    onClick={() => onChange({ ...form, primaryMaker: id })}
                  >
                    <StarIcon />
                  </IconButton>
                )}
                <IconButton
                  size="xs"
                  variant="ghost"
                  color="ink.muted"
                  aria-label={t("v2.products.form.makerRemove", { name })}
                  onClick={() => remove(id)}
                >
                  <icons.delete />
                </IconButton>
              </HStack>
            </HStack>
          );
        })}
        <ManufacturerPicker exclude={form.makers} onPick={add} />
        {error && (
          <Text textStyle="sm" color="red.fg" role="alert">
            {"text" in error ? error.text : t(error.key)}
          </Text>
        )}
      </Stack>
    </FormPage.Section>
  );
}
