import { chakra, Group, HStack, Input, InputAddon, Stack } from "@chakra-ui/react";
import { SettingsPage } from "@wargasipil/san-ui-kit";
import { useTranslation } from "react-i18next";

import { useBackupInfo } from "../queries";
import type { SettingsForm } from "../useSettingsForm";
import { backupWhen } from "./backupText";
import { errorText, K, Toggle } from "./Controls";

// BackupScheduleCard is Cadangan ▸ Jadwal: the daily automatic backup (on/off
// + time, kept N days), edited on the page form so the dark unsaved bar
// saves it, and the last run (or its error) with the next one.
export function BackupScheduleCard({ form }: { form: SettingsForm }) {
  const { t, i18n } = useTranslation();
  const k = `${K}bk.`;
  const info = useBackupInfo();
  const values = form.values;
  const last = info.data?.lastRun;
  const when = (sec: bigint | number) => backupWhen(sec, i18n.language);
  return (
    <>
      {values && (
        <SettingsPage.Card title={t(`${k}schedule`)}>
          <SettingsPage.Row label={t(`${k}auto`)} help={t(`${k}autoHelp`)} labelId="set-bk-auto" error={errorText(t, form.errors.backupTime)}>
            <HStack gap="3">
              <Toggle checked={values.backupAuto} onChange={(v) => form.set("backupAuto", v)} labelledBy="set-bk-auto" />
              <Input
                id="set-bk-time"
                type="time"
                maxW="9rem"
                aria-label={t(`${k}autoTime`)}
                disabled={!values.backupAuto}
                value={values.backupTime}
                aria-invalid={form.errors.backupTime ? true : undefined}
                onChange={(e) => form.set("backupTime", e.currentTarget.value)}
              />
            </HStack>
          </SettingsPage.Row>
          <SettingsPage.Row label={t(`${k}keep`)} help={t(`${k}keepHelp`)} htmlFor="set-bk-keep" error={errorText(t, form.errors.backupKeep)}>
            <Group attached maxW={{ md: "9rem" }} w="full">
              <Input
                id="set-bk-keep"
                inputMode="numeric"
                disabled={!values.backupAuto}
                value={values.backupKeep}
                aria-invalid={form.errors.backupKeep ? true : undefined}
                onChange={(e) => form.set("backupKeep", e.currentTarget.value)}
              />
              <InputAddon>{t(`${k}days`)}</InputAddon>
            </Group>
          </SettingsPage.Row>
          <SettingsPage.Row label={t(`${k}lastRun`)} labelId="set-bk-last">
            <Stack gap="0.5" textStyle="sm" aria-labelledby="set-bk-last" data-testid="set-backup-last">
              <chakra.span color={last && last.at > 0n && !last.ok ? "red.fg" : "ink"}>
                {!last || last.at === 0n
                  ? t(`${k}lastNever`)
                  : last.ok
                    ? t(`${k}lastOk`, { at: when(last.at) })
                    : t(`${k}lastFailed`, { at: when(last.at), message: last.message })}
              </chakra.span>
              {info.data && info.data.nextRunAt > 0n && <chakra.span color="ink.muted">{t(`${k}nextRun`, { at: when(info.data.nextRunAt) })}</chakra.span>}
            </Stack>
          </SettingsPage.Row>
        </SettingsPage.Card>
      )}

    </>
  );
}
