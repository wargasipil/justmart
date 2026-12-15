import { Flex, Input, NativeSelect, SimpleGrid } from "@chakra-ui/react";
import { FormPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { categoryTree } from "../categories";
import { errorsIn } from "./checks";
import { FormField } from "./FormField";
import { type PhotoState, withCategory } from "./form";
import { PhotoBox } from "./PhotoBox";
import type { SectionProps } from "./props";

interface InfoSectionProps extends SectionProps {
  photo: PhotoState;
  onPhoto(next: PhotoState): void;
  productId?: string;
  imageVersion: number;
}

// InfoSection is the first card, "Informasi": the photo box on the left, then
// the name, the SKU (required: it is also the barcode printed on labels) and
// the category (optional: a group or a sub-category, shown with its group as
// "Obat keras › Antibiotik").
export function InfoSection(props: InfoSectionProps) {
  const { form, onChange, errors, categories, pharmacy, photo, onPhoto, productId, imageVersion } = props;
  const { t } = useTranslation();
  const set = (change: Partial<typeof form>) => onChange({ ...form, ...change });
  const tree = categoryTree(categories, form.categoryId);
  return (
    <FormPage.Section id="info" title={t("inventory.products.infoSection")} errors={errorsIn(errors, "info")}>
      <Flex gap="5" direction={{ base: "column", sm: "row" }} align="flex-start">
        <PhotoBox value={photo} onChange={onPhoto} productId={productId} version={imageVersion} pharmacy={pharmacy} />
        <SimpleGrid columns={{ base: 1, md: 2 }} gap="4" flex="1" w="full">
          <FormField label={t("inventory.products.name")} required error={errors.name}>
            <Input
              name="name"
              value={form.name}
              onChange={(e) => set({ name: e.target.value })}
              placeholder={t("v2.products.form.namePlaceholder")}
            />
          </FormField>
          <FormField label={t("inventory.products.sku")} required error={errors.sku} hint={t("v2.products.form.skuHint")}>
            <Input
              name="sku"
              value={form.sku}
              onChange={(e) => set({ sku: e.target.value })}
              placeholder={t("v2.products.form.skuPlaceholder")}
              fontFamily={form.sku ? "mono" : undefined}
            />
          </FormField>
          <FormField label={t("v2.products.col.category")} optional error={errors.category}>
            <NativeSelect.Root>
              <NativeSelect.Field
                name="categoryId"
                value={form.categoryId}
                onChange={(e) => onChange(withCategory(form, e.target.value, categories, pharmacy))}
              >
                <option value="">{t("v2.products.form.noCategory")}</option>
                {tree.map(({ group, subs }) => (
                  <optgroup key={group.id} label={group.label}>
                    <option value={group.id} disabled={group.archived && group.id !== form.categoryId}>
                      {group.archived ? t("v2.products.form.archivedOption", { name: group.label }) : group.label}
                    </option>
                    {subs.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.archived ? t("v2.products.form.archivedOption", { name: s.label }) : s.label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </NativeSelect.Field>
              <NativeSelect.Indicator />
            </NativeSelect.Root>
          </FormField>
        </SimpleGrid>
      </Flex>
    </FormPage.Section>
  );
}
