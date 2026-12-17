import { Group, Input, InputAddon } from "@chakra-ui/react";
import { SettingsPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { usePack } from "../../../pack/active";
import type { SettingsForm } from "../useSettingsForm";
import { errorText, K, Toggle } from "./Controls";

// GeneralSection is Pengaturan ▸ Umum: the app's name, then the stock and
// sales limits, with "Wajib scan resep" (the POS prescription gate) only when
// the shop's pack sells on prescription. The business type is not here: it is
// set in config.yaml (business.type), never in Pengaturan.
export function GeneralSection({ form }: { form: SettingsForm }) {
  const { t } = useTranslation();
  const { features } = usePack();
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
        {features.prescriptions && (
          <SettingsPage.Row label={t(`${k}scan`)} help={t(`${k}scanHelp`)} labelId="set-scan" inline>
            <Toggle checked={values.requireRx} onChange={(v) => set("requireRx", v)} labelledBy="set-scan" />
          </SettingsPage.Row>
        )}
      </SettingsPage.Card>
    </>
  );
}
