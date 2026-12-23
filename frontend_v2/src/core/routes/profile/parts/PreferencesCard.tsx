import { type ColorModeSetting, SettingsPage, useColorMode, useT } from "@wargasipil/san-ui-kit";
import { notify } from "../../../lib/notify";
import { useTranslation } from "react-i18next";

import { Choice } from "../../settings/parts/Controls";

const K = "v2.profile.";

// PreferencesCard holds what THIS device remembers: the language and the
// appearance. Each one applies and saves on change, with a toast and no Save
// button. (The default warehouse is the account's, see WarehouseCard.)
export function PreferencesCard() {
  const { t } = useTranslation();
  const { lang, setLang } = useT();
  const { setting, setColorMode } = useColorMode();
  const saved = () => notify(t(`${K}savedDevice`), "success");

  return (
    <SettingsPage.Card title={t(`${K}prefs`)} description={t(`${K}prefsText`)}>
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
