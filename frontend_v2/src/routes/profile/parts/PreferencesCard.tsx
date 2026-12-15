import { NativeSelect } from "@chakra-ui/react";
import { useQueryClient } from "@tanstack/react-query";
import { type ColorModeSetting, notify, SettingsPage, useColorMode, useT } from "@wargasipil/san-ui-kit";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { WAREHOUSE_KEY } from "../../../lib/transport";
import { Choice } from "../../settings/parts/Controls";
import { useMyWarehouses } from "../../stock/queries";
import { startWarehouse } from "../model";

const K = "v2.profile.";

// PreferencesCard holds what THIS device remembers: the warehouse it works in
// (the active warehouse every stock read and sale uses; shown only to users
// with more than one), the language and the appearance. Each one applies and
// saves on change, with a toast and no Save button.
export function PreferencesCard() {
  const { t } = useTranslation();
  const { lang, setLang } = useT();
  const { setting, setColorMode } = useColorMode();
  const qc = useQueryClient();
  const mine = useMyWarehouses();
  const list = mine.data ?? [];
  const [warehouse, setWarehouse] = useState<string | null>(() => localStorage.getItem(WAREHOUSE_KEY));
  const saved = () => notify(t(`${K}savedDevice`), "success");

  return (
    <SettingsPage.Card title={t(`${K}prefs`)} description={t(`${K}prefsText`)}>
      {list.length > 1 && (
        <SettingsPage.Row label={t(`${K}warehouse`)} help={t(`${K}warehouseHelp`)} htmlFor="prof-warehouse">
          <NativeSelect.Root maxW={{ md: "22rem" }}>
            <NativeSelect.Field
              id="prof-warehouse"
              value={startWarehouse(list, warehouse)}
              onChange={(e) => {
                const id = e.currentTarget.value;
                localStorage.setItem(WAREHOUSE_KEY, id);
                setWarehouse(id);
                // Everything read for the old warehouse is stale now.
                void qc.invalidateQueries();
                saved();
              }}
            >
              {list.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </NativeSelect.Field>
            <NativeSelect.Indicator />
          </NativeSelect.Root>
        </SettingsPage.Row>
      )}
      <SettingsPage.Row label={t(`${K}language`)} labelId="prof-language">
        <Choice
          value={lang}
          labelledBy="prof-language"
          items={[
            { value: "id", label: "Indonesia" },
            { value: "en", label: "English" },
          ]}
          onChange={(v) => {
            setLang(v);
            saved();
          }}
        />
      </SettingsPage.Row>
      <SettingsPage.Row label={t(`${K}theme`)} labelId="prof-theme">
        <Choice<ColorModeSetting>
          value={setting}
          labelledBy="prof-theme"
          items={[
            { value: "light", label: t(`${K}themeLight`) },
            { value: "dark", label: t(`${K}themeDark`) },
            { value: "system", label: t(`${K}themeSystem`) },
          ]}
          onChange={(v) => {
            setColorMode(v);
            saved();
          }}
        />
      </SettingsPage.Row>
    </SettingsPage.Card>
  );
}
