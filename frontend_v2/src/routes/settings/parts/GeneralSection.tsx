import { Group, Input, InputAddon } from "@chakra-ui/react";
import { SettingsPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import type { ShopKind } from "../model";
import type { SettingsForm } from "../useSettingsForm";
import { Choice, errorText, K, Toggle } from "./Controls";

// GeneralSection is Pengaturan ▸ Umum: the app's name and the type of
// business, then the stock and sales limits with "Wajib scan resep" (the POS
// prescription gate; it only means something in pharmacy mode).
export function GeneralSection({ form }: { form: SettingsForm }) {
  const { t } = useTranslation();
  const { values, errors, set } = form;
  if (!values) return null;
  const k = `${K}gen.`;
  return (
    <>
      <SettingsPage.Card title={t(`${k}shop`)} description={t(`${k}shopText`)}>
        <SettingsPage.Row label={t(`${k}appName`)} help={t(`${k}appNameHelp`)} htmlFor="set-name" error={errorText(t, errors.appTitle)}>
          <Input
            id="set-name"
            maxW={{ md: "22rem" }}
            value={values.appTitle}
            aria-invalid={errors.appTitle ? true : undefined}
            onChange={(e) => set("appTitle", e.currentTarget.value)}
          />
        </SettingsPage.Row>
        <SettingsPage.Row label={t(`${k}kind`)} help={t(`${k}kindHelp`)} labelId="set-kind">
          <Choice<ShopKind>
            value={values.kind}
            labelledBy="set-kind"
            items={[
              { value: "pharmacy", label: t(`${k}pharmacy`) },
              { value: "retail", label: t(`${k}retail`) },
            ]}
            onChange={(v) => set("kind", v)}
          />
        </SettingsPage.Row>
      </SettingsPage.Card>

      <SettingsPage.Card title={t(`${k}stock`)} description={t(`${k}stockText`)}>
        <SettingsPage.Row label={t(`${k}lowStock`)} help={t(`${k}lowStockHelp`)} htmlFor="set-low" error={errorText(t, errors.lowStock)}>
          <Input
            id="set-low"
            inputMode="numeric"
            maxW={{ md: "9rem" }}
            value={values.lowStock}
            aria-invalid={errors.lowStock ? true : undefined}
            onChange={(e) => set("lowStock", e.currentTarget.value)}
          />
        </SettingsPage.Row>
        <SettingsPage.Row label={t(`${k}refund`)} help={t(`${k}refundHelp`)} htmlFor="set-refund" error={errorText(t, errors.refundDays)}>
          <Group attached maxW={{ md: "9rem" }} w="full">
            <Input
              id="set-refund"
              inputMode="numeric"
              value={values.refundDays}
              aria-invalid={errors.refundDays ? true : undefined}
              onChange={(e) => set("refundDays", e.currentTarget.value)}
            />
            <InputAddon>{t(`${k}days`)}</InputAddon>
          </Group>
        </SettingsPage.Row>
        <SettingsPage.Row
          label={t(`${k}scan`)}
          help={values.kind === "pharmacy" ? t(`${k}scanHelp`) : t(`${k}scanRetail`)}
          labelId="set-scan"
          inline
        >
          <Toggle checked={values.requireRx} onChange={(v) => set("requireRx", v)} labelledBy="set-scan" />
        </SettingsPage.Row>
      </SettingsPage.Card>
    </>
  );
}
