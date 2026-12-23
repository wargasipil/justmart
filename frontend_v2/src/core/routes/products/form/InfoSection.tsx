import { Flex, Input, SimpleGrid } from "@chakra-ui/react";
import { FormPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { categoryTree } from "../categories";
import { errorsIn } from "./checks";
import { FormField } from "./FormField";
import { type PhotoState, withCategory } from "./form";
import { PhotoBox } from "./PhotoBox";
import type { SectionProps } from "./props";
import { ChoiceSelect } from "../../../components/ChoiceSelect";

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
            <ChoiceSelect
              name="categoryId"
              value={form.categoryId}
              onChange={(v) => onChange(withCategory(form, v, categories, pharmacy))}
              items={[
                { value: "", label: t("v2.products.form.noCategory") },
                ...tree.flatMap(({ group, subs }) => [
                  {
                    value: group.id,
                    label: group.archived ? t("v2.products.form.archivedOption", { name: group.label }) : group.label,
                    disabled: group.archived && group.id !== form.categoryId,
                    group: group.label,
                  },
                  ...subs.map((s) => ({
                    value: s.id,
                    label: s.archived ? t("v2.products.form.archivedOption", { name: s.label }) : s.label,
                    group: group.label,
                  })),
                ]),
              ]}
            />
          </FormField>
        </SimpleGrid>
      </Flex>
    </FormPage.Section>
  );
}
