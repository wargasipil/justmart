import { countChanges } from "@wargasipil/san-ui-kit";
import { useEffect, useState } from "react";

import { checkSettings, hasErrors, pendingWrites, type SettingErrors, type SettingKey, type ShopSettings } from "./model";
import { useSaveSettings } from "./queries";

// useSettingsForm is the page form over the saved settings: the values as
// edited, Simpan's errors, the change count for the dark bar, Batalkan, and
// Simpan (only the parts that changed are written).
export function useSettingsForm(saved: ShopSettings | undefined) {
  const [values, setValues] = useState<ShopSettings | undefined>(saved);
  const [errors, setErrors] = useState<SettingErrors>({});
  const save = useSaveSettings();

  // A fresh read (after a save, or the first load) resets the form.
  useEffect(() => {
    setValues(saved);
    setErrors({});
  }, [saved]);

  const set = <K extends SettingKey>(key: K, value: ShopSettings[K]) => {
    setValues((v) => (v ? { ...v, [key]: value } : v));
    setErrors((e) => (e[key] ? { ...e, [key]: undefined } : e));
  };

  return {
    saved,
    values,
    errors,
    changes: values && saved ? countChanges(values, saved) : 0,
    set,
    discard: () => {
      setValues(saved);
      setErrors({});
    },
    // submit: false when a check failed (errors show by their fields); a
    // server refusal throws.
    submit: async (): Promise<boolean> => {
      if (!values || !saved) return false;
      const found = checkSettings(values, saved);
      setErrors(found);
      if (hasErrors(found)) return false;
      await save.mutateAsync({ values, parts: pendingWrites(values, saved) });
      return true;
    },
  };
}

export type SettingsForm = ReturnType<typeof useSettingsForm>;
